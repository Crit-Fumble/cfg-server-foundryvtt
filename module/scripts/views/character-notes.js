/**
 * What each player should know about their platform character when the world is ready (cs#1167): it is open in
 * another world, so changes here are not saved to its sheet; it came in without items or effects that need modules
 * this world does not have; or it could not be brought in from its sheet this time. And about their party: it has no
 * lead GM, so the platform saves nothing of it from the world until one is assigned; it is open in another world, so
 * changes to its documents here are not saved; or, told to its GMs, its saved documents were not brought in, and why
 * (cs#873).
 *
 * core-server writes the notes into the world setting `characterNotes` while the world is offline, keyed by Foundry
 * user, with the time of that launch. Every client gets world settings, so the notes hold names and counts only, and
 * each player is shown only their own. A world opened from Foundry's own setup keeps the last launch's notes, which are
 * not about this session: they show only when the world launched just after they were written. Foundry records that
 * launch as the world's `lastPlayed`.
 */

'use strict'

const SETTING = 'characterNotes'
/** How long a launch may take after core wrote its notes, and how far apart the two clocks may read. */
const LAUNCH_WINDOW_MS = 15 * 60_000
const CLOCK_SKEW_MS = 60_000

export function registerCharacterNotes(moduleId) {
  game.settings.register(moduleId, SETTING, { scope: 'world', config: false, type: Object, default: {} })
}

const escape = (text) => (globalThis.foundry?.utils?.escapeHTML ? foundry.utils.escapeHTML(text) : String(text).replace(/[&<>"']/g, ''))

/** The line a player reads for one note, or null for a note this version does not know. */
export function noteText(note) {
  const name = typeof note?.character === 'string' && note.character ? escape(note.character) : 'Your character'
  switch (note?.note) {
    case 'elsewhere':
      return `${name} is open in another world, so changes here are not saved to their sheet.`
    case 'left-out': {
      const count = note.count
      if (!Number.isInteger(count) || count < 1) return null
      const what = count === 1 ? 'item or effect that needs a module' : 'items or effects that need modules'
      return `${name} came in without ${count} ${what} this world does not have.`
    }
    case 'not-written':
      return `${name} could not be brought in from their sheet this time.`
    case 'no-party-gm':
      return `${partyName(note)} has no lead GM, so nothing of the party is saved from this world until one is assigned.`
    case 'party-elsewhere':
      return `${partyName(note)} is open in another world, so changes to its documents here are not saved.`
    case 'party-not-written': {
      const why = typeof note.why === 'string' && Object.hasOwn(NOT_WRITTEN, note.why) ? NOT_WRITTEN[note.why] : null
      return why ? why(partyName(note)) : null
    }
    default:
      return null
  }
}

const partyName = (note) => (typeof note.party === 'string' && note.party ? escape(note.party) : 'Your party')

/** Why a party's saved documents were not brought into this world, by the reason core-server gives. */
const NOT_WRITTEN = Object.freeze({
  kept: (party) => `${party}'s documents here are newer than its saved copy, so they were kept, and are saved when this world stops.`,
  'no-lease': (party) => `${party}'s saved documents could not be brought in this time.`,
  'no-store': (party) => `Nothing of ${party} is saved yet, so nothing was brought in.`,
  'other-system': (party) => `${party} has saved documents only for another game system, so none were brought in.`,
  'not-written': (party) => `${party}'s saved documents could not be brought in this time.`,
})

/** Whether notes written at `launchedAt` (ms) are about the session Foundry launched at `lastPlayed`. */
export function aboutThisSession(launchedAt, lastPlayed) {
  const written = Number(launchedAt)
  const launched = Date.parse(lastPlayed ?? '')
  if (!Number.isFinite(written) || !Number.isFinite(launched)) return false
  return launched >= written - CLOCK_SKEW_MS && launched - written <= LAUNCH_WINDOW_MS
}

/** The lines one user is shown, from the setting's value. */
export function linesFor(value, userId, lastPlayed) {
  if (!value || typeof value !== 'object' || !aboutThisSession(value.launchedAt, lastPlayed)) return []
  const players = value.players
  const mine = players && typeof players === 'object' && Object.hasOwn(players, userId) ? players[userId] : null
  return Array.isArray(mine) ? mine.map(noteText).filter(Boolean) : []
}

/** Shows this user their notes; they stay until dismissed. Never breaks a world load. */
export function showCharacterNotes(moduleId) {
  try {
    const lines = linesFor(game.settings.get(moduleId, SETTING), game.user?.id, game.world?.lastPlayed)
    for (const line of lines) ui.notifications?.warn(line, { permanent: true })
  } catch (err) {
    console.warn('CFG Core | character notes not shown:', err?.message || err)
  }
}
