/**
 * What the platform wrote about this world's last launch from Crit-Fumble, in the world setting `launch`:
 * `{ launchedAt, parties, campaignSource, leased }`. `parties` is whether a party is linked to the world, `campaignSource`
 * whether a campaign names it its source world, and `leased` whether the world still holds a party's lease: what that
 * launch wrote of its parties stays the live copy until the server's stop reads it back, so a GM who returns to setup and
 * launches the world again before then plays the same party content.
 *
 * core-server writes it while the world is offline, and only when there is something to say, so a world with neither
 * may have none. Every client gets world settings: it holds a time and three booleans, nothing secret. A world launched
 * another way keeps the last stamp, which is how the module knows.
 */

'use strict'

const SETTING = 'launch'
/** How long a launch may take after core wrote its settings, and how far apart the two clocks may read. */
const LAUNCH_WINDOW_MS = 15 * 60_000
const CLOCK_SKEW_MS = 60_000

export function registerLaunchStamp(moduleId) {
  game.settings.register(moduleId, SETTING, { scope: 'world', config: false, type: Object, default: {} })
}

/** The stamp, or an empty one when there is none to read. */
export function launchStamp(moduleId) {
  try {
    return game.settings.get(moduleId, SETTING) ?? {}
  } catch {
    return {}
  }
}

/** Whether a setting core wrote at `launchedAt` (ms) is about the session Foundry launched at `lastPlayed`. */
export function aboutThisSession(launchedAt, lastPlayed) {
  const written = Number(launchedAt)
  const launched = Date.parse(lastPlayed ?? '')
  if (!Number.isFinite(written) || !Number.isFinite(launched)) return false
  return launched >= written - CLOCK_SKEW_MS && launched - written <= LAUNCH_WINDOW_MS
}

/**
 * Whether a world with a party linked was launched some other way than from Crit-Fumble since its server last stopped, so
 * its party content is not the live copy.
 */
export function missedPartyContent(stamp, lastPlayed) {
  return (
    stamp?.parties === true &&
    stamp.leased !== true &&
    Number.isFinite(Date.parse(lastPlayed ?? '')) &&
    !aboutThisSession(stamp.launchedAt, lastPlayed)
  )
}
