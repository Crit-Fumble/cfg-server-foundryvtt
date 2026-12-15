/**
 * The turn of a combatant a GM handed the persona (persona-tools/combat.mjs). When the fight reaches it, the page tells
 * the driver (`forwardCombatTurnsInPage`); the driver reads the fight (persona-combat/state.mjs), relays it to core's
 * courier as a combat turn, runs the calls core hands back with the tools of the world's game system (dnd5e's own, or a
 * generic set), and whispers the GMs what the persona did, with the AI label and what undoing it takes (`/undo`).
 *
 * A GM's `/hold` pauses the persona's combatants mid-fight and `/resume` lets them go on; the driver holds by itself when
 * core says the persona's next turn would be refused too (no model it can use, no CT, or its combat turn budget spent),
 * and whispers the GMs why, once (`combatRunner`). A held or skipped turn is the GM's to play. `io` is persona-turn.mjs's:
 * the courier and the page.
 *
 * Outside dnd5e a combatant moves as far as its system's own speed field says (persona-combat/movement.mjs). With none,
 * the persona whispers the GMs how far it can move and holds that turn until a GM whispers a distance back, which it keeps
 * in memory for the rest of the fight, never stored.
 */
import { MODULE_ID, paragraphsHtml, personaMessageHtml, postPersonaMessage } from './persona-chat.mjs'
import { postTurnReply, relayTurn } from './persona-turn.mjs'
import { COMMON_TOOLS } from './persona-combat/common.mjs'
import { DND5E_TOOLS } from './persona-combat/dnd5e.mjs'
import { GENERIC_TOOLS } from './persona-combat/generic.mjs'
import { SPEED_KEY, distanceAnswer, speedAnswerText, speedQuestion, systemSpeed } from './persona-combat/movement.mjs'
import { MAX_ACTIONS, MAX_NEARBY, MAX_SPEED_FIELDS, MAX_SPEED_VISITS, combatStateInPage } from './persona-combat/state.mjs'
import { TABLE_CAPS, playerTableInPage } from './persona-tools/read.mjs'

/** Each game system with tools of its own, by its Foundry id; any other plays with the generic ones. */
const SYSTEM_TOOLS = { dnd5e: DND5E_TOOLS }

export function toolsFor(systemId) {
  return { ...COMMON_TOOLS, ...(Object.hasOwn(SYSTEM_TOOLS, systemId) ? SYSTEM_TOOLS[systemId] : GENERIC_TOOLS) }
}

/** In the page, once per document: tell the driver each time a fight reaches a combatant the persona runs. */
export function forwardCombatTurnsInPage({ scope }) {
  if (globalThis.cfgPersonaCombatHooked) return
  globalThis.cfgPersonaCombatHooked = true
  globalThis.Hooks.on('updateCombat', (combat, change) => {
    if (!change || (!('turn' in change) && !('round' in change))) return
    const current = combat.combatant
    if (!combat.started || !current || current.flags?.[scope]?.assignedTo !== globalThis.game.user.id) return
    globalThis.cfgPersonaCombat({ combatId: combat.id, combatantId: current.id, round: combat.round, turn: combat.turn })
  })
}

/** One key per turn of a fight: a cue seen twice is one turn. */
export const cueKey = (cue) => `${cue.combatId}:${cue.round}:${cue.turn}:${cue.combatantId}`

/** What the persona says to `/hold` and `/resume`, and when it holds by itself. */
export function holdText(held) {
  return held
    ? 'I am holding: the GM plays the combatants I run until a GM whispers /resume to me.'
    : 'I am back: I play the combatants I run on their turns.'
}

/** A line of the driver's own, whispered to `speakerUserId` (if any) and the world's other human GMs, with the AI label. */
function postLine(text, speakerUserId, io) {
  return postPersonaMessage(io, {
    content: personaMessageHtml({ text }),
    speakerUserId,
    flags: { [MODULE_ID]: { persona: { ai: true }, undo: [], undone: false } },
  })
}

/**
 * Takes the turn the cue names, if it is still that combatant's and the persona still runs it. In a system with no speed
 * field, `speedOf(cue)` is what a GM answered for the combatant; with neither, the persona asks the GMs (`question`).
 * @param {{ combatId: string, combatantId: string }} cue
 * @returns {Promise<{ verdict: string, status?: number|null, skipped?: string, hold?: boolean, question?: object, posted: boolean }>}
 */
export async function runCombatTurn(cue, io, { selfId, speedOf = () => undefined }) {
  const read = await io.inPage(combatStateInPage, {
    combatId: cue.combatId,
    combatantId: cue.combatantId,
    scope: MODULE_ID,
    selfId,
    maxTokens: MAX_NEARBY,
    maxActions: MAX_ACTIONS,
    speedKey: SPEED_KEY.source,
    limits: { fields: MAX_SPEED_FIELDS, visits: MAX_SPEED_VISITS },
  })
  if (read.skip) return { verdict: 'skipped', skipped: read.skip, posted: false }
  if (read.speedFields) {
    const speed = systemSpeed(read.speedFields)?.value ?? speedOf(cue)
    if (speed === undefined) {
      const question = { name: read.context.names[read.context.tokenId], units: read.state.units, squareDistance: read.state.squareDistance }
      await postLine(speedQuestion(question), null, io)
      return { verdict: 'asked', question, posted: true }
    }
    read.state.self.speed = speed
    read.context.speed = speed
  }

  const combat = { ...read.context, moved: 0, targets: [], rolls: {} }
  const body = { systemId: read.systemId, combatantId: cue.combatantId, state: read.state, table: await io.inPage(playerTableInPage, TABLE_CAPS) }
  const relayed = await relayTurn({ path: 'combat-turns', body }, { speakerUserId: null, stamp: null, combat }, toolsFor(read.systemId), io)
  const { verdict, status, hold } = relayed
  if (verdict === 'leave' || (verdict === 'hold' && relayed.changes.length === 0)) return { verdict, status, posted: false }

  const name = combat.names[combat.tokenId]
  let { replyHtml } = relayed
  let text
  if (hold) replyHtml = `${replyHtml ?? ''}${paragraphsHtml(holdText(true))}`
  else if (replyHtml === null && relayed.changes.length === 0) text = `I could not take ${name}’s turn, so it is yours.`
  const posted = await postTurnReply({ ...relayed, replyHtml, text }, null, io)
  return { verdict, status, hold, posted }
}

/**
 * The persona's combatants across the driver's life: each turn the page reports, taken once, and none while it holds.
 * `gmPresent()` answers whether a human GM is in the world.
 */
export function combatRunner(io, { selfId, gmPresent }) {
  let held = false
  let lastCue = null
  /** The latest movement question the GMs have not answered, with its turn's cue. */
  let asked = null
  /** How far each combatant of one fight moves, as GMs answered: kept for that fight alone. */
  const speeds = { combatId: null, byCombatant: new Map() }
  const speedOf = (cue) => (speeds.combatId === cue.combatId ? speeds.byCombatant.get(cue.combatantId) : undefined)

  async function play(cue) {
    if (held) return { verdict: 'held' }
    if (!(await gmPresent())) return { verdict: 'no-gm' }
    const turn = await runCombatTurn(cue, io, { selfId, speedOf })
    if (turn.hold) held = true
    if (turn.question) asked = { cue, ...turn.question }
    return turn
  }

  return {
    /** A GM's `/hold` or `/resume`: the persona says where it stands, to them and the world's GMs. */
    async setHeld(on, speakerUserId) {
      held = on
      await postLine(holdText(on), speakerUserId, io)
    },
    /**
     * The fight reached a combatant the persona runs (a cue from `forwardCombatTurnsInPage`).
     * @returns {Promise<{ verdict: string }>} `seen` for a turn already taken, `held`, `no-gm`, or `runCombatTurn`'s answer
     */
    async take(cue) {
      const key = cueKey(cue)
      if (key === lastCue) return { verdict: 'seen' }
      lastCue = key
      return play(cue)
    },
    /**
     * A GM's whisper (`{ authorId, content }`) that answers the waiting movement question: the persona keeps the distance
     * for that combatant, says so, and takes the turn it held. Null for any other whisper, which goes to core as ever.
     */
    async answer(message) {
      const said = asked && distanceAnswer(message.content, asked)
      if (!said) return null
      const { cue, name, units } = asked
      asked = null
      if (speeds.combatId !== cue.combatId) Object.assign(speeds, { combatId: cue.combatId, byCombatant: new Map() })
      speeds.byCombatant.set(cue.combatantId, said.distance)
      await postLine(speedAnswerText(name, said, units), message.authorId, io)
      return { verdict: 'answered', turn: await play(cue) }
    },
  }
}
