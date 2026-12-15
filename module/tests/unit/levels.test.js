/**
 * services/levels.js and the folder menu of views/levels.js: a GM sets and clears a folder's or a journal category's
 * level, a player cannot, and Campaign is on offer only in a campaign's source world.
 */

import { jest } from '@jest/globals'
import { folderMark, levelChoices, levelOf, setLevel } from '../../scripts/services/levels.js'
import { folderMenuEntry } from '../../scripts/views/levels.js'

const SCOPE = 'crit-fumble-core'
const SOURCE = true
const NOT_SOURCE = false

/** A stand-in document whose flags change as Foundry changes them. */
const document = (fields, level) => {
  const doc = { flags: level ? { [SCOPE]: { level } } : {}, ...fields }
  doc.setFlag = jest.fn(async (scope, key, value) => void (doc.flags[scope] = { ...doc.flags[scope], [key]: value }))
  doc.unsetFlag = jest.fn(async (scope, key) => void delete doc.flags[scope]?.[key])
  return doc
}
const folder = (level, { parent = null, type = 'Actor' } = {}) => document({ documentName: 'Folder', type, folder: parent }, level)
const category = (level, journalFolder = null) =>
  document({ documentName: 'JournalEntryCategory', parent: { documentName: 'JournalEntry', folder: journalFolder } }, level)
const offered = (doc, campaignSource) =>
  levelChoices(doc, campaignSource)
    .filter((c) => !c.disabled)
    .map((c) => c.value)
const selected = (doc, campaignSource) => levelChoices(doc, campaignSource).find((c) => c.selected)

beforeEach(() => {
  globalThis.game = { user: { isGM: true } }
})

describe('levelOf', () => {
  it('is the nearest marked folder, and a category its own mark or its journal folder', () => {
    const party = folder('party')
    expect(levelOf(folder(null, { parent: folder(null, { parent: party }) }), NOT_SOURCE)).toBe('party')
    expect(levelOf(folder('campaign', { parent: party }), SOURCE)).toBe('campaign')
    expect(levelOf(category(null, party), NOT_SOURCE)).toBe('party')
    expect(levelOf(category('campaign', party), SOURCE)).toBe('campaign')
    expect(levelOf(folder(null), SOURCE)).toBeNull()
    expect(levelOf(category(null), SOURCE)).toBeNull()
  })

  it('is none for what does not travel: macros, a Campaign mark outside the source world, a mark nothing knows', () => {
    expect(levelOf(folder('party', { type: 'Macro' }), SOURCE)).toBeNull()
    expect(levelOf(folder('campaign'), NOT_SOURCE)).toBeNull()
    expect(levelOf(folder('campaign', { parent: folder('party') }), NOT_SOURCE)).toBeNull()
    expect(levelOf(folder('guild'), SOURCE)).toBeNull()
  })

  it('ends at a loop of parents', () => {
    const a = folder(null)
    a.folder = folder(null, { parent: a })
    expect(folderMark(a)).toBeNull()
  })
})

describe('levelChoices', () => {
  it('offers Campaign only in the source world, on folders and categories', () => {
    for (const doc of [folder(null), category(null)]) {
      expect(offered(doc, SOURCE)).toEqual(['', 'party', 'campaign'])
      expect(offered(doc, NOT_SOURCE)).toEqual(['', 'party'])
    }
  })

  it('shows a Campaign mark in another world as one it cannot choose', () => {
    expect(selected(folder('campaign'), NOT_SOURCE)).toMatchObject({ value: 'campaign', disabled: true })
    expect(offered(folder('campaign'), NOT_SOURCE)).toEqual(['', 'party'])
  })

  it('selects World by default, and names the level that comes from above', () => {
    expect(selected(folder(null), NOT_SOURCE)).toMatchObject({ value: '', label: 'World' })
    expect(selected(folder('party'), NOT_SOURCE)).toMatchObject({ value: 'party' })
    expect(selected(folder(null, { parent: folder('party') }), NOT_SOURCE)).toMatchObject({ value: '', label: 'Same as the folder it is in (Party)' })
    expect(selected(category(null, folder('party')), NOT_SOURCE)).toMatchObject({ value: '', label: "Same as the journal's folder (Party)" })
  })
})

describe('setLevel', () => {
  it('lets a GM set the level of a folder and a category, and World takes the flag off', async () => {
    for (const doc of [folder(null), category(null)]) {
      expect(await setLevel(doc, 'party', NOT_SOURCE)).toBe(true)
      expect(doc.flags[SCOPE]).toEqual({ level: 'party' })
      expect(await setLevel(doc, 'campaign', SOURCE)).toBe(true)
      expect(doc.flags[SCOPE]).toEqual({ level: 'campaign' })
      expect(await setLevel(doc, '', SOURCE)).toBe(true)
      expect(doc.flags[SCOPE]).toEqual({})
    }
  })

  it('refuses a player, with the same document a GM could mark', async () => {
    for (const doc of [folder(null), category(null)]) {
      game.user.isGM = false
      expect(await setLevel(doc, 'party', NOT_SOURCE)).toBe(false)
      expect(doc.setFlag).not.toHaveBeenCalled()
      game.user.isGM = true
      expect(await setLevel(doc, 'party', NOT_SOURCE)).toBe(true)
    }
  })

  it('refuses Campaign outside the source world, a level it does not know, and any level on macros', async () => {
    const doc = folder(null)
    expect(await setLevel(doc, 'campaign', NOT_SOURCE)).toBe(false)
    expect(await setLevel(doc, 'guild', SOURCE)).toBe(false)
    const macros = folder(null, { type: 'Macro' })
    expect(await setLevel(macros, 'party', SOURCE)).toBe(false)
    expect(doc.setFlag).not.toHaveBeenCalled()
    expect(macros.setFlag).not.toHaveBeenCalled()
  })
})

describe("a folder's context menu", () => {
  const row = (folderId, uuid = `Folder.${folderId}`) => {
    const li = { dataset: { folderId, uuid } }
    return { closest: () => li }
  }
  const entry = folderMenuEntry(() => NOT_SOURCE)

  beforeEach(() => {
    const folders = { actors: folder(null), macros: folder(null, { type: 'Macro' }), packs: folder(null, { type: 'Compendium' }) }
    game.folders = { get: (id) => folders[id] }
  })

  it("is there for a GM on the world's folders, macros included, in Foundry 13's terms and 14's", () => {
    for (const visible of [entry.visible, entry.condition]) {
      expect(visible(row('actors'))).toBe(true)
      expect(visible(row('macros'))).toBe(true)
    }
  })

  it("is not there for a player, on a folder of compendiums, or on a compendium's own folder", () => {
    expect(entry.visible(row('packs'))).toBe(false)
    expect(entry.visible(row('actors', 'Compendium.world.pack.Folder.actors'))).toBe(false)
    game.user.isGM = false
    expect(entry.visible(row('actors'))).toBe(false)
  })
})
