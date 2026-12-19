/**
 * services/launch-stamp.js and views/launch-notice.js: a world launched some other way than from Crit-Fumble is told
 * apart by the stamp core left, and only its GM is told, only when a party plays in it and the world no longer holds
 * the party's lease.
 */

import { jest } from '@jest/globals'
import { aboutThisSession, launchStamp, missedPartyContent, registerLaunchStamp } from '../../scripts/services/launch-stamp.js'
import { NOT_UPDATED, showLaunchNotice } from '../../scripts/views/launch-notice.js'

const LAUNCHED = Date.UTC(2026, 11, 7, 20, 0, 0)
/** Foundry's `lastPlayed`: `new Date().toString()` when the world launched, to the second. */
const played = (msAfter) => new Date(LAUNCHED + msAfter).toString()
const FROM_PLATFORM = played(5_000)
const FROM_SETUP = played(60 * 60_000)

describe('aboutThisSession', () => {
  it('holds for a launch just after the notes were written, to the second', () => {
    expect(aboutThisSession(LAUNCHED + 900, played(0))).toBe(true)
    expect(aboutThisSession(LAUNCHED, played(10 * 60_000))).toBe(true)
  })

  it('fails for a later launch, as from Foundry setup, and for values it cannot read', () => {
    expect(aboutThisSession(LAUNCHED, played(16 * 60_000))).toBe(false)
    expect(aboutThisSession(LAUNCHED, played(-5 * 60_000))).toBe(false)
    expect(aboutThisSession(undefined, played(0))).toBe(false)
    expect(aboutThisSession(LAUNCHED, undefined)).toBe(false)
  })
})

describe('missedPartyContent', () => {
  it('holds only for a world with a party, launched some other way than the stamp', () => {
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: true }, FROM_SETUP)).toBe(true)
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: true }, FROM_PLATFORM)).toBe(false)
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: false }, FROM_SETUP)).toBe(false)
  })

  it('fails for a launch from setup while the world still holds its lease, and holds once its stop ended it', () => {
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: true, leased: true }, FROM_SETUP)).toBe(false)
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: true, leased: false }, FROM_SETUP)).toBe(true)
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: true, leased: false }, FROM_PLATFORM)).toBe(false)
  })

  it('fails with no stamp, or with no launch time to compare', () => {
    expect(missedPartyContent({}, FROM_SETUP)).toBe(false)
    expect(missedPartyContent(null, FROM_SETUP)).toBe(false)
    expect(missedPartyContent({ launchedAt: LAUNCHED, parties: true }, undefined)).toBe(false)
  })
})

describe('the module', () => {
  const world = ({ isGM = true, stamp = { launchedAt: LAUNCHED, parties: true }, lastPlayed = FROM_SETUP } = {}) => {
    globalThis.game = { user: { isGM }, world: { lastPlayed }, settings: { register: jest.fn(), get: jest.fn(() => stamp) } }
    globalThis.ui = { notifications: { warn: jest.fn() } }
  }

  it('registers a hidden world setting, and reads one it cannot get as empty', () => {
    world()
    registerLaunchStamp('crit-fumble-core')
    expect(game.settings.register).toHaveBeenCalledWith('crit-fumble-core', 'launch', { scope: 'world', config: false, type: Object, default: {} })
    expect(launchStamp('crit-fumble-core').parties).toBe(true)
    game.settings.get.mockImplementation(() => {
      throw new Error('not registered')
    })
    expect(launchStamp('crit-fumble-core')).toEqual({})
  })

  it('tells a GM, until dismissed, that party content was not updated', () => {
    world()
    showLaunchNotice('crit-fumble-core')
    expect(ui.notifications.warn).toHaveBeenCalledWith(NOT_UPDATED, { permanent: true })
  })

  it('tells a player nothing, nor a GM whose world came from Crit-Fumble, has no party or was relaunched from setup', () => {
    const relaunched = { stamp: { launchedAt: LAUNCHED, parties: true, leased: true } }
    for (const quiet of [{ isGM: false }, { lastPlayed: FROM_PLATFORM }, { stamp: { launchedAt: LAUNCHED, parties: false } }, relaunched]) {
      world(quiet)
      showLaunchNotice('crit-fumble-core')
      expect(ui.notifications.warn).not.toHaveBeenCalled()
    }
  })
})
