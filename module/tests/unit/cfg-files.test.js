/**
 * services/cfg-files.js — the file picker's Personal and Party sources, read from this server's own cfg-files.json.
 */

import { jest } from '@jest/globals'
import {
  forgetFileList,
  installFileSources,
  loadFileList,
  PARTY_SOURCE,
  PERSONAL_SOURCE,
  sourcesFor,
} from '../../scripts/services/cfg-files.js'

const LIST_URL = '/game/cfg-files.json'
const link = (path) => `https://usercdn.example/f/user/${path}?s=sig`
const partyLink = (party, path) => `https://usercdn.example/p/${party}/${path}?s=sig`
const file = (path, at = link(path)) => ({ path, name: path.split('/').pop(), sizeBytes: 10, link: at })

const fixture = {
  version: 2,
  personal: {
    folder: 'Servers/table',
    files: [
      file('Servers/table/maps/day.webp'),
      file('Servers/table/maps/night.webp'),
      file('Servers/table/maps/dungeon/level1.png'),
      file('Servers/table/theme.mp3'),
    ],
    truncated: false,
  },
  parties: [
    { id: 'p1', name: 'The Crew', files: [file('handouts/letter.png', partyLink('p1', 'handouts/letter.png'))], truncated: false },
    { id: 'p2', name: 'Riders', files: [file('map.webp', partyLink('p2', 'map.webp'))], truncated: false },
  ],
}

const respond = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

/**
 * A stand-in for Foundry's picker class: stock Data browsing, upload and render, and tabs drawn from the static
 * `TABS.sources.tabs` then dropped when `sources` has no entry for them.
 */
function makePicker() {
  class FakePicker {
    static TABS = {
      sources: {
        tabs: [
          { id: 'data', group: 'sources', icon: 'fa-solid fa-file', label: 'FILES.TABS.data' },
          { id: 'public', group: 'sources', icon: 'fa-solid fa-file', label: 'FILES.TABS.public' },
        ],
        initial: 'data',
      },
    }
    static browse = jest.fn(async () => ({ target: 'data', dirs: [], files: ['stock.png'] }))
    static upload = jest.fn(async () => ({ path: 'uploaded' }))
    static createDirectory = jest.fn(async () => true)
    sources = { data: { target: '', label: 'Data' } }
    activeSource = 'data'

    _prepareTabs(group) {
      const tabs = {}
      for (const tab of this.constructor.TABS[group].tabs) {
        if (tab.id in this.sources) tabs[tab.id] = { ...tab }
      }
      return tabs
    }

    /** As Foundry names a file: the last segment of its path, query string and all. */
    async _prepareContext() {
      const result = await this.constructor.browse(PERSONAL_SOURCE, 'maps', {})
      return { canUpload: true, files: result.files.map((url) => ({ name: url.split('/').pop(), url, img: url })) }
    }
  }
  FakePicker.prototype.render = jest.fn(async function () {
    return this
  })
  return FakePicker
}

describe('cfg-files — the picker sources', () => {
  beforeEach(() => {
    forgetFileList()
    foundry.utils.getRoute = jest.fn((path) => `/game/${path}`)
    globalThis.fetch = jest.fn(async () => respond(fixture))
    globalThis.ui.notifications.info.mockClear()
    globalThis.ui.notifications.warn.mockClear()
  })

  it('Personal browses the shared folder by its folders, and a picked file is its link', async () => {
    const FP = makePicker()
    installFileSources(FP)

    const root = await FP.browse(PERSONAL_SOURCE, '', {})
    expect(root.dirs).toEqual(['maps'])
    expect(root.files).toEqual([link('Servers/table/theme.mp3')])

    const maps = await FP.browse(PERSONAL_SOURCE, 'maps', {})
    expect(maps.dirs).toEqual(['maps/dungeon'])
    expect(maps.files).toEqual([link('Servers/table/maps/day.webp'), link('Servers/table/maps/night.webp')])
    expect((await FP.browse(PERSONAL_SOURCE, 'maps/dungeon', {})).files).toEqual([link('Servers/table/maps/dungeon/level1.png')])
  })

  it('Party has a folder per party, and shows no Personal file', async () => {
    const FP = makePicker()
    installFileSources(FP)

    const root = await FP.browse(PARTY_SOURCE, '', {})
    expect(root.dirs).toEqual(['Riders', 'The Crew'])
    expect(root.files).toEqual([])
    expect((await FP.browse(PARTY_SOURCE, 'The Crew/handouts', {})).files).toEqual([partyLink('p1', 'handouts/letter.png')])
    expect((await FP.browse(PARTY_SOURCE, 'Riders', {})).files).toEqual([partyLink('p2', 'map.webp')])
  })

  it('two parties of one name get a folder each, told apart by id', async () => {
    globalThis.fetch = jest.fn(async () =>
      respond({ ...fixture, parties: [{ ...fixture.parties[0] }, { ...fixture.parties[1], name: 'The Crew' }] }),
    )
    const FP = makePicker()
    installFileSources(FP)
    expect((await FP.browse(PARTY_SOURCE, '', {})).dirs).toEqual(['The Crew (p1)', 'The Crew (p2)'])
  })

  it('a party name with a slash is still one folder', async () => {
    globalThis.fetch = jest.fn(async () => respond({ ...fixture, parties: [{ ...fixture.parties[1], name: 'Hunters/Gatherers' }] }))
    const FP = makePicker()
    installFileSources(FP)
    expect((await FP.browse(PARTY_SOURCE, '', {})).dirs).toEqual(['Hunters-Gatherers'])
  })

  it("filters by the picker's extensions", async () => {
    const FP = makePicker()
    installFileSources(FP)
    expect((await FP.browse(PERSONAL_SOURCE, '', { extensions: ['.mp3', '.ogg'] })).files).toEqual([link('Servers/table/theme.mp3')])
    expect((await FP.browse(PERSONAL_SOURCE, 'maps', { extensions: ['.PNG'] })).files).toEqual([])
  })

  it('Party is a source only while a party of the member has files here', async () => {
    const FP = makePicker()
    installFileSources(FP)
    const shown = await new FP().render(true)
    expect(Object.keys(shown.sources)).toEqual(['data', PERSONAL_SOURCE, PARTY_SOURCE])
    expect(shown._prepareTabs('sources')[PARTY_SOURCE]).toMatchObject({ id: PARTY_SOURCE, group: 'sources', label: 'Party' })

    forgetFileList()
    globalThis.fetch = jest.fn(async () => respond({ ...fixture, parties: [] }))
    const hidden = await new FP().render(true)
    expect(Object.keys(hidden.sources)).toEqual(['data', PERSONAL_SOURCE])
    expect(Object.keys(sourcesFor({ personal: [], party: [] }))).toEqual([PERSONAL_SOURCE])

    // Installing again adds no second tab.
    installFileSources(FP)
    expect(FP.TABS.sources.tabs.filter((tab) => tab.id === PARTY_SOURCE)).toHaveLength(1)
  })

  it('the picker shows a clean file name while a pick stays the signed link', async () => {
    const FP = makePicker()
    installFileSources(FP)
    const { files } = await new FP()._prepareContext()
    expect(files.map((f) => f.name)).toEqual(['day.webp', 'night.webp'])
    expect(files.map((f) => f.url)).toEqual([link('Servers/table/maps/day.webp'), link('Servers/table/maps/night.webp')])
  })

  it('the Upload row is offered for Data and not while Personal or Party is open', async () => {
    const FP = makePicker()
    installFileSources(FP)
    const picker = new FP()
    expect((await picker._prepareContext()).canUpload).toBe(true)
    for (const source of [PERSONAL_SOURCE, PARTY_SOURCE]) {
      picker.activeSource = source
      expect((await picker._prepareContext()).canUpload).toBe(false)
    }
    picker.activeSource = 'data'
    expect((await picker._prepareContext()).canUpload).toBe(true)
  })

  it('a member who shares no folder is told once, and Personal is empty', async () => {
    globalThis.fetch = jest.fn(async () => respond({ ...fixture, personal: { folder: null, files: [], truncated: false } }))
    const FP = makePicker()
    installFileSources(FP)
    for (let i = 0; i < 3; i++) expect((await FP.browse(PERSONAL_SOURCE, '', {})).files).toEqual([])
    expect(ui.notifications.info).toHaveBeenCalledTimes(1)
    expect(ui.notifications.info).toHaveBeenCalledWith(expect.stringMatching(/share none/))
    expect((await FP.browse(PARTY_SOURCE, '', {})).dirs).toHaveLength(2)
  })

  it('a refused list shows empty sources with one short line, and is asked for again next time', async () => {
    globalThis.fetch = jest.fn(async () => respond({ error: 'Sign in again' }, 401))
    const FP = makePicker()
    installFileSources(FP)
    for (const source of [PERSONAL_SOURCE, PARTY_SOURCE, PERSONAL_SOURCE]) {
      const result = await FP.browse(source, '', {})
      expect(result.dirs).toEqual([])
      expect(result.files).toEqual([])
    }
    expect(ui.notifications.info).toHaveBeenCalledTimes(1)
    expect(ui.notifications.info).toHaveBeenCalledWith(expect.stringMatching(/not available/))
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('an unknown version or a fetch error is the same empty list', async () => {
    const empty = { available: false, sharesFolder: false, personal: [], party: [] }
    globalThis.fetch = jest.fn(async () => respond({ ...fixture, version: 1 }))
    expect(await loadFileList()).toEqual(empty)
    globalThis.fetch = jest.fn(async () => {
      throw new Error('network down')
    })
    expect(await loadFileList()).toEqual(empty)
  })

  it('one list serves the renders and browses of a few seconds, and a later one asks again', async () => {
    const t0 = 1_000_000
    await loadFileList(t0)
    await loadFileList(t0 + 5_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    await loadFileList(t0 + 16_000)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('the only request is the same-origin list, with nothing added to it', async () => {
    const FP = makePicker()
    installFileSources(FP)
    await new FP().render(true)
    await FP.browse(PERSONAL_SOURCE, 'maps', {})
    await FP.browse('data', 'worlds', {})
    expect(fetch).toHaveBeenCalled()
    for (const [url, init] of fetch.mock.calls) {
      expect(url).toBe(LIST_URL)
      expect(init.credentials).toBe('same-origin')
      expect(init.headers).toBeUndefined()
    }
  })

  it('stock sources browse, upload and render as before', async () => {
    const FP = makePicker()
    const stock = { browse: FP.browse, upload: FP.upload, createDirectory: FP.createDirectory }
    installFileSources(FP)
    expect(await FP.browse('data', 'worlds', { extensions: ['.png'] })).toEqual({ target: 'data', dirs: [], files: ['stock.png'] })
    expect(stock.browse).toHaveBeenCalledWith('data', 'worlds', { extensions: ['.png'] })
    await FP.upload('data', 'worlds/w', 'file', {}, {})
    expect(stock.upload).toHaveBeenCalledWith('data', 'worlds/w', 'file', {}, {})
    await FP.createDirectory('data', 'worlds/w/new', {})
    expect(stock.createDirectory).toHaveBeenCalledWith('data', 'worlds/w/new', {})
    expect(fetch).not.toHaveBeenCalled()
  })

  it("a picker opened on a member's platform picture starts in the folder it was installed with", async () => {
    const FP = makePicker()
    FP.LAST_BROWSED_DIRECTORY = 'worlds/w/assets'
    const stock = FP.browse
    installFileSources(FP)
    for (const target of ['cfg-avatars', 'cfg-avatars/m-1.webp', 'cfg-avatars-of-mine']) await FP.browse('data', target)
    expect(stock.mock.calls.map(([, target]) => target)).toEqual(['worlds/w/assets', 'worlds/w/assets', 'cfg-avatars-of-mine'])
  })

  it('neither source takes an upload or a new folder', async () => {
    const FP = makePicker()
    const stock = { upload: FP.upload, createDirectory: FP.createDirectory }
    installFileSources(FP)
    for (const source of [PERSONAL_SOURCE, PARTY_SOURCE]) {
      expect(await FP.upload(source, 'maps', 'file', {}, {})).toBeNull()
      expect(await FP.createDirectory(source, 'maps/new', {})).toBeNull()
    }
    expect(stock.upload).not.toHaveBeenCalled()
    expect(stock.createDirectory).not.toHaveBeenCalled()
    expect(ui.notifications.warn).toHaveBeenCalledTimes(4)
  })
})
