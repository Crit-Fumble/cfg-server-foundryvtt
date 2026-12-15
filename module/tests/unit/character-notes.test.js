/**
 * views/character-notes.js: each player sees only their own notes, and only in the session the platform launched.
 */

import { jest } from '@jest/globals'
import { aboutThisSession, linesFor, noteText, registerCharacterNotes, showCharacterNotes } from '../../scripts/views/character-notes.js'

const LAUNCHED = Date.UTC(2026, 11, 7, 20, 0, 0)
/** Foundry's `lastPlayed`: `new Date().toString()` when the world launched, to the second. */
const played = (msAfter) => new Date(LAUNCHED + msAfter).toString()

const value = {
  launchedAt: LAUNCHED,
  players: {
    fu1: [
      { character: 'Brannoc', note: 'left-out', count: 2 },
      { character: 'Brannoc', note: 'elsewhere' },
    ],
    fu2: [{ character: 'Tamsin', note: 'not-written' }],
  },
}

describe('noteText', () => {
  it('says each note plainly, counts one or many, and knows no other note', () => {
    expect(noteText({ character: 'Brannoc', note: 'elsewhere' })).toBe('Brannoc is open in another world, so changes here are not saved to their sheet.')
    expect(noteText({ character: 'Brannoc', note: 'left-out', count: 1 })).toBe(
      'Brannoc came in without 1 item or effect that needs a module this world does not have.',
    )
    expect(noteText({ character: 'Brannoc', note: 'left-out', count: 3 })).toBe(
      'Brannoc came in without 3 items or effects that need modules this world does not have.',
    )
    expect(noteText({ character: 'Tamsin', note: 'not-written' })).toBe('Tamsin could not be brought in from their sheet this time.')
    expect(noteText({ character: 'Tamsin', note: 'left-out', count: 0 })).toBeNull()
    expect(noteText({ character: 'Tamsin', note: 'promoted' })).toBeNull()
    expect(noteText(null)).toBeNull()
  })

  it("tells a party's player that a party with no lead GM is not saved, naming the party plainly", () => {
    expect(noteText({ party: 'Wanderers', note: 'no-party-gm' })).toBe(
      'Wanderers has no lead GM, so nothing of the party is saved from this world until one is assigned.',
    )
    expect(noteText({ party: '', note: 'no-party-gm' })).toMatch(/^Your party /)
    expect(noteText({ party: '<b>x</b>', note: 'no-party-gm' })).not.toContain('<')
  })

  it("tells a party's player its party is open elsewhere, and its GM each reason its documents were not brought in", () => {
    expect(noteText({ party: 'Skyfarers', note: 'party-elsewhere' })).toContain('Skyfarers')
    const reasons = ['kept', 'no-lease', 'no-store', 'other-system', 'not-written']
    const lines = reasons.map((why) => noteText({ party: 'Skyfarers', note: 'party-not-written', why }))
    for (const line of lines) expect(line).toContain('Skyfarers')
    expect(new Set(lines).size).toBeGreaterThanOrEqual(4)
    expect(noteText({ party: 'Skyfarers', note: 'party-not-written', why: 'promoted' })).toBeNull()
    expect(noteText({ party: 'Skyfarers', note: 'party-not-written', why: 'constructor' })).toBeNull()
    expect(noteText({ party: 'Skyfarers', note: 'party-not-written' })).toBeNull()
    expect(noteText({ party: '', note: 'party-elsewhere' })).toMatch(/^Your party /)
    expect(noteText({ party: '<b>x</b>', note: 'party-not-written', why: 'no-store' })).not.toContain('<')
  })

  it('names an unnamed character plainly, and never lets a name carry markup', () => {
    expect(noteText({ character: '', note: 'not-written' })).toMatch(/^Your character /)
    expect(noteText({ character: '<img src=x onerror=alert(1)>', note: 'not-written' })).not.toContain('<')
  })
})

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

describe('linesFor', () => {
  it("gives a user only their own notes, and none to one with none, or from another session's notes", () => {
    expect(linesFor(value, 'fu1', played(5_000))).toHaveLength(2)
    expect(linesFor(value, 'fu2', played(5_000))).toEqual(['Tamsin could not be brought in from their sheet this time.'])
    expect(linesFor(value, 'gm', played(5_000))).toEqual([])
    expect(linesFor(value, '__proto__', played(5_000))).toEqual([])
    expect(linesFor(value, 'fu1', played(60 * 60_000))).toEqual([])
    expect(linesFor({}, 'fu1', played(0))).toEqual([])
    expect(linesFor(null, 'fu1', played(0))).toEqual([])
  })
})

describe('the module', () => {
  afterEach(() => {
    delete globalThis.game
    delete globalThis.ui
  })

  it('registers a hidden world setting, and shows its user their notes until dismissed', () => {
    const register = jest.fn()
    const warn = jest.fn()
    globalThis.game = {
      settings: { register, get: jest.fn(() => value) },
      user: { id: 'fu2' },
      world: { lastPlayed: played(3_000) },
    }
    globalThis.ui = { notifications: { warn } }
    registerCharacterNotes('crit-fumble-core')
    expect(register).toHaveBeenCalledWith('crit-fumble-core', 'characterNotes', { scope: 'world', config: false, type: Object, default: {} })
    showCharacterNotes('crit-fumble-core')
    expect(game.settings.get).toHaveBeenCalledWith('crit-fumble-core', 'characterNotes')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Tamsin could not be brought in from their sheet this time.', { permanent: true })
  })

  it('never breaks a world load', () => {
    globalThis.game = { settings: { get: () => { throw new Error('not registered') } } }
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => showCharacterNotes('crit-fumble-core')).not.toThrow()
    spy.mockRestore()
  })
})
