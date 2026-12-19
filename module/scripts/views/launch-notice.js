/**
 * Tells a GM, when the world is ready, that a world a party is linked to was not launched from Crit-Fumble (from
 * Foundry's own setup screen, say) since its server last stopped, so nothing of its parties was brought in for this
 * session. A launch from setup while the server still runs from a Crit-Fumble launch of the world says nothing.
 */

'use strict'

import { launchStamp, missedPartyContent } from '../services/launch-stamp.js'

export const NOT_UPDATED =
  'This world was not launched from Crit-Fumble, so its party content was not updated for this session. Stop it and launch it from Crit-Fumble to update it.'

/** Stays until dismissed. Never breaks a world load. */
export function showLaunchNotice(moduleId) {
  try {
    if (game.user?.isGM !== true) return
    if (missedPartyContent(launchStamp(moduleId), game.world?.lastPlayed)) ui.notifications?.warn(NOT_UPDATED, { permanent: true })
  } catch (err) {
    console.warn('CFG Core | launch notice not shown:', err?.message || err)
  }
}
