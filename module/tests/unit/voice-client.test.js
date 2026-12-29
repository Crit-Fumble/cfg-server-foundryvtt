/**
 * services/voice-client.js with services/voice-call.js: when Foundry's own voice stays as it is, and what the call's
 * frame and this page say to each other when the world has a call on the platform. The frame itself is the platform's.
 */

import { jest } from '@jest/globals'
import { installVoiceClient } from '../../scripts/services/voice-client.js'

const FRAME = 'https://cfg-voice.fvtt.example'
const OFF = 0
const AUDIO = 1
const AUDIO_VIDEO = 3
const settle = () => new Promise((resolve) => setImmediate(resolve))
const answer = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })
const inCall = (call) => answer({ version: 1, call, frame: FRAME })
const NO_CALL = answer({ version: 1, call: null, frame: null })

/** Foundry's own client, as this world's CONFIG had it. */
class StockClient {
  constructor(master, settings) {
    Object.assign(this, { master, settings })
  }
  initialize = jest.fn(async () => undefined)
  connect = jest.fn(async () => true)
  disconnect = jest.fn(async () => true)
  getConnectedUsers = jest.fn(() => ['stock'])
}

class Element {
  constructor(tag) {
    Object.assign(this, { tag, dataset: {}, children: [], listeners: {}, attributes: {}, classes: new Set() })
    this.style = { setProperty: (name, value) => (this.style[name] = value) }
    this.classList = {
      toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)),
    }
    if (tag === 'iframe') this.contentWindow = { postMessage: jest.fn() }
  }
  setAttribute(name, value) {
    this.attributes[name] = value
  }
  addEventListener(name, listener) {
    this.listeners[name] = listener
  }
  append(...children) {
    for (const child of children) child.parent = this
    this.children.push(...children)
  }
  after(element) {
    page.join = element
  }
  remove() {
    if (page.join === this) page.join = null
    if (page.frame === this) page.frame = null
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this)
  }
}

/** Foundry's dock: it is drawn afresh with its own users alone, and hidden with none of them in it. */
class Dock extends Element {
  constructor() {
    super('div')
    this.hidden = false
    this.container = new Element('div')
  }
  querySelector(selector) {
    return selector === '.camera-container' ? this.container : null
  }
  querySelectorAll(selector) {
    return selector === '.camera-view[data-member]' ? this.container.children.filter((c) => c.dataset.member) : []
  }
}

let page
let user
let client
let listeners

/** A Foundry user; `member` is the platform's account, as the seat's flag names it. */
const seat = (id, member, extra = {}) => ({ id, active: true, isSelf: false, flags: member ? { 'crit-fumble-core': { coreUserId: member } } : {}, ...extra })

beforeEach(() => {
  page = { frame: null, join: null, players: new Element('aside'), dock: new Dock() }
  listeners = []
  user = seat('me', 'm-me', { isSelf: true, broadcastActivity: jest.fn() })
  const users = [user, seat('bo', 'm-bo'), seat('cy', 'm-cy', { active: false })]
  users.get = (id) => users.find((u) => u.id === id)
  globalThis.fetch = jest.fn(async () => inCall('table'))
  globalThis.window = {
    addEventListener: (_name, listener) => listeners.push(listener),
    removeEventListener: (_name, listener) => (listeners = listeners.filter((l) => l !== listener)),
  }
  window.self = window.top = window
  globalThis.document = {
    createElement: (tag) => new Element(tag),
    getElementById: (id) => ({ 'cfg-voice-join': page.join, players: page.players, 'camera-views': page.dock })[id] ?? null,
    body: { append: (element) => (page.frame = element) },
  }
  foundry.utils.getRoute = (path) => `/${path}`
  foundry.utils.flattenObject = (object) => object
  foundry.av = {
    AVClient: class {
      constructor(master, settings) {
        Object.assign(this, { master, settings })
      }
      get isVoiceAlways() {
        return this.settings.client.voice.mode === 'always'
      }
      get isVoicePTT() {
        return this.settings.client.voice.mode === 'ptt'
      }
      get isVoiceActivated() {
        return this.settings.client.voice.mode === 'activity'
      }
    },
  }
  Object.assign(game, { user, users, audio: { unlock: Promise.resolve() }, webrtc: null })
  ui.webrtc = { setUserIsSpeaking: jest.fn(), hidden: false }
  globalThis.CONST = { ...globalThis.CONST, DEFAULT_TOKEN: 'icons/svg/mystery-man.svg' }
  ui.notifications.warn.mockClear()
  globalThis.CONFIG = { WebRTC: { clientClass: StockClient } }
  installVoiceClient()
})

function make({ mode = AUDIO, voice = 'ptt' } = {}) {
  const settings = { world: { mode }, client: { audioSrc: 'default', audioSink: 'default', muteAll: false, users: {}, voice: { mode: voice, activityThreshold: -45 } }, activity: {} }
  const master = {
    render: jest.fn(),
    broadcast: jest.fn((on) => client.toggleBroadcast(on)),
    canUserBroadcastAudio: jest.fn(() => true),
    canUserShareAudio: jest.fn(() => true),
    disconnect: jest.fn(async () => client.disconnect()),
    connect: jest.fn(async () => client.initialize()),
  }
  client = new CONFIG.WebRTC.clientClass(master, settings)
  return client
}

const drew = (hook) => Hooks.on.mock.calls.filter(([name]) => name === hook).at(-1)[1]()
const drawPlayers = () => drew('renderPlayers')
function drawDock({ hidden = false } = {}) {
  page.dock = new Dock()
  page.dock.hidden = ui.webrtc.hidden = hidden
  drew('renderCameraViews')
}
/** The people drawn in the dock beside Foundry's users: who, their name, their picture, and whether they speak. */
const others = () =>
  page.dock.container.children.map((view) => {
    const [video, , bottom] = view.children
    return [view.dataset.member, bottom.children[0].children[0].textContent, video.children[0].src, view.classes.has('speaking')]
  })
const say = (data, from = {}) => listeners.forEach((l) => l({ source: page.frame?.contentWindow, origin: FRAME, data: { cfgVoice: 1, ...data }, ...from }))
const orders = (type) => page.frame.contentWindow.postMessage.mock.calls.filter(([m]) => m.type === type).map(([{ cfgVoice, type: _type, ...data }]) => data)
const warned = () => ui.notifications.warn.mock.calls.map(([line]) => line)

async function joined(options) {
  make(options)
  await client.initialize()
  const connecting = client.connect()
  say({ type: 'joined' })
  await expect(connecting).resolves.toBe(true)
}

describe('Foundry’s own voice stays', () => {
  it.each([
    ['the world has no call', async () => NO_CALL],
    ['no platform is around the server', async () => answer('', 404)],
    ['the platform speaks a version this module does not know', async () => answer({ version: 2, call: 'table', frame: FRAME })],
  ])('when %s', async (_why, ask) => {
    fetch.mockImplementation(ask)
    make()
    await client.initialize()
    await expect(client.connect()).resolves.toBe(true)
    expect(client.stock.initialize).toHaveBeenCalled()
    expect(client.stock.connect).toHaveBeenCalled()
    expect(client.getConnectedUsers()).toEqual(['stock'])
    expect(page.frame).toBeNull()
  })

  it('on a world set to video, which is not even asked about', async () => {
    make({ mode: AUDIO_VIDEO })
    await client.initialize()
    expect(fetch).not.toHaveBeenCalled()
    expect(client.stock).toBeInstanceOf(StockClient)
  })
})

describe('no call, and no other voice in its place', () => {
  it.each([
    ['the platform fails', async () => answer('', 502)],
    ['the platform cannot be reached', async () => Promise.reject(new TypeError('failed'))],
  ])('when %s: the player is told', async (_why, ask) => {
    fetch.mockImplementation(ask)
    make()
    await client.initialize()
    await expect(client.connect()).resolves.toBe(false)
    expect(client.stock).toBeNull()
    expect(page.frame).toBeNull()
    expect(warned()).toHaveLength(1)
  })

  it.each([
    ['the platform fails', async () => answer('', 502)],
    ['the platform names no page of its own', async () => inCall('table')],
  ])('inside /channels when %s: the player is told nothing, and it is asked again when someone comes', async (_why, ask) => {
    Object.assign(window, { top: {}, parent: { postMessage: jest.fn() } })
    fetch.mockImplementation(ask)
    make()
    await client.initialize()
    await expect(client.connect()).resolves.toBe(false)
    expect([client.stock, page.frame, warned()]).toEqual([null, null, []])
    fetch.mockClear()
    await client.userConnected(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['guest', 'no-access', 'off', 'no-call', 'something new'])('when the frame says %s, which the player is told in a line of its own', async (reason) => {
    make()
    await client.initialize()
    const connecting = client.connect()
    say({ type: 'refused', reason })
    await expect(connecting).resolves.toBe(false)
    expect(page.frame).toBeNull()
    expect(warned()).toEqual([expect.stringMatching(/\.$/)])
  })
})

describe('inside /channels', () => {
  const PAGE = 'https://channels.example'
  const told = () => window.parent.postMessage.mock.calls.map(([{ type, shown }, to]) => [type, shown, to]).filter(([type]) => type === 'dock')
  /** Foundry is ready, its voice set to `mode`. */
  const ready = (mode) => {
    game.webrtc = { client, mode }
    Hooks.once.mock.calls.filter(([name]) => name === 'ready').at(-1)[1]()
  }

  beforeEach(() => {
    Object.assign(window, { top: {}, parent: { postMessage: jest.fn() } })
  })

  it('the page around the game has the call, and Foundry’s dock shows it', async () => {
    fetch.mockImplementation(async () => answer({ version: 1, call: 'table', frame: FRAME, page: PAGE }))
    make()
    await client.initialize()
    await expect(client.connect()).resolves.toBe(true)
    expect([client.stock, page.frame, client.getConnectedUsers()]).toEqual([null, null, []])
    ready(AUDIO)
    expect(told()).toEqual([['dock', true, PAGE]])
  })

  it.each([
    ['the world has no call', AUDIO, async () => answer({ version: 1, call: null, frame: null, page: PAGE })],
    ['the world is set to video', AUDIO_VIDEO, async () => answer({ version: 1, call: 'table', frame: FRAME, page: PAGE })],
    ['the platform cannot say', AUDIO, async () => answer('', 502)],
  ])('the page is told that the dock does not show its call when %s', async (_why, mode, ask) => {
    fetch.mockImplementation(ask)
    make({ mode })
    await client.initialize()
    ready(mode)
    expect(told()).toEqual([['dock', false, '*']])
  })

  it('and when voice is off in the world, where Foundry never starts its client', () => {
    make({ mode: OFF })
    ready(OFF)
    expect(told()).toEqual([['dock', false, '*']])
  })

  it('nobody is told anything by a game in a tab of its own', async () => {
    window.top = window
    make()
    await client.initialize()
    ready(OFF)
    expect(told()).toEqual([])
  })
})

describe('a call in the frame', () => {
  it('is loaded from this server, may use the microphone, and is sent orders only at its own origin', async () => {
    await joined()
    expect(page.frame.src).toBe('/cfg-voice')
    // Both the address it starts at and the one it is sent on to.
    expect(page.frame.allow).toContain(`microphone 'self' ${FRAME}`)
    expect(page.frame.contentWindow.postMessage.mock.calls.every(([, to]) => to === FRAME)).toBe(true)
  })

  it('hears its own frame alone', async () => {
    make()
    await client.initialize()
    const connecting = client.connect()
    let done = false
    void connecting.then(() => (done = true))
    say({ type: 'joined' }, { origin: 'https://other.example' })
    say({ type: 'joined' }, { source: {} })
    say({ type: 'joined', cfgVoice: 2 })
    await settle()
    expect(done).toBe(false)
    say({ type: 'joined' })
    await expect(connecting).resolves.toBe(true)
  })

  it('is joined when its own frame says it is ready, and for no other frame', async () => {
    make()
    await client.initialize()
    const connecting = client.connect()
    say({ type: 'ready' }, { source: {} })
    say({ type: 'ready' }, { origin: 'https://other.example' })
    expect(orders('join')).toEqual([])
    say({ type: 'ready' })
    expect(orders('join')).toEqual([{}])
    say({ type: 'joined' })
    await expect(connecting).resolves.toBe(true)
  })

  it('opens the microphone with the key, and never while the GM lets the player not speak', async () => {
    await joined()
    expect(orders('microphone').at(-1)).toEqual({ allowed: true, open: false })
    client.toggleBroadcast(true)
    expect(orders('microphone').at(-1)).toEqual({ allowed: true, open: true })
    client.master.canUserBroadcastAudio.mockReturnValue(false)
    await client.updateLocalStream()
    client.toggleBroadcast(true)
    expect(orders('microphone').at(-1)).toEqual({ allowed: false, open: false })
  })

  it('listens afresh for the voice after the GM or the player changes whether they speak', async () => {
    await joined({ voice: 'activity' })
    const asked = () => orders('activity').length
    const before = asked()
    await client.updateLocalStream()
    client.onSettingsChanged({ 'client.users.me.muted': false })
    expect(asked()).toBe(before + 2)
    expect(orders('activity').at(-1)).toEqual({ threshold: -45 })
  })

  it('takes no microphone from a player who chose none', async () => {
    await joined({ voice: 'always' })
    client.settings.client.audioSrc = 'disabled'
    client.onSettingsChanged({ 'client.audioSrc': 'disabled' })
    expect(orders('microphone').at(-1)).toEqual({ allowed: false, open: false })
  })

  it('shows the player muted to the table while the frame has no microphone', async () => {
    await joined()
    const muted = () => user.broadcastActivity.mock.calls.at(-1)[0].av.muted
    say({ type: 'microphone', state: 'off' })
    expect([muted(), client.isAudioEnabled()]).toEqual([true, false])
    say({ type: 'microphone', state: 'ready' })
    expect([muted(), client.isAudioEnabled()]).toEqual([false, true])
  })

  it('draws the seats here that are in the call, and puts the others who are in it after them', async () => {
    game.users.get('cy').avatar = 'worlds/keep/cy.webp'
    await joined()
    const people = ['m-me', 'm-bo', 'm-cy', 'm-out'].map((id) => ({ id, name: `<b>${id}</b>` }))
    say({ type: 'people', people })
    expect(client.getConnectedUsers()).toEqual(['me', 'bo'])
    const drawn = [
      ['m-cy', '<b>m-cy</b>', 'worlds/keep/cy.webp', false],
      ['m-out', '<b>m-out</b>', 'cfg-avatars/m-out.webp', false],
    ]
    expect(others()).toEqual(drawn)
    drawDock()
    expect(others()).toEqual(drawn)
    drew('renderCameraViews')
    expect(others()).toEqual(drawn)
  })

  it('shows the platform’s picture of someone with none in Foundry, and Foundry’s own when it does not load', async () => {
    game.users.get('cy').avatar = CONST.DEFAULT_TOKEN
    await joined()
    say({ type: 'people', people: [{ id: 'm-cy', name: 'Cy' }] })
    const [video] = page.dock.container.children[0].children
    const [picture] = video.children
    expect(picture.src).toBe('cfg-avatars/m-cy.webp')
    picture.listeners.error()
    expect(picture.src).toBe(CONST.DEFAULT_TOKEN)
  })

  it('draws a member once, who has two seats and is here on one of them', async () => {
    game.users.push(seat('bo-gm', 'm-bo', { active: false }))
    await joined()
    say({ type: 'people', people: ['m-bo', 'm-out'].map((id) => ({ id, name: id })) })
    expect(others().map(([id]) => id)).toEqual(['m-out'])
  })

  it('keeps the dock while others are in the call, and leaves it as Foundry has it once they are gone', async () => {
    await joined()
    say({ type: 'people', people: [{ id: 'm-out', name: 'm-out' }] })
    drawDock({ hidden: true })
    expect(page.dock.hidden).toBe(false)
    say({ type: 'people', people: [] })
    expect([others(), page.dock.hidden]).toEqual([[], true])
  })

  it('outlines who speaks, and leaves the player’s own outline to Foundry', async () => {
    await joined()
    say({ type: 'people', people: ['m-me', 'm-bo'].map((id) => ({ id, name: id })) })
    say({ type: 'speaking', ids: ['m-me', 'm-bo'] })
    expect(ui.webrtc.setUserIsSpeaking.mock.calls).toEqual([['bo', true]])
  })

  it('outlines the others who speak, also in a dock drawn while they do', async () => {
    await joined()
    const speaking = () => others().filter(([, , , speaks]) => speaks).map(([id]) => id)
    say({ type: 'people', people: ['m-cy', 'm-out'].map((id) => ({ id, name: id })) })
    say({ type: 'speaking', ids: ['m-out'] })
    expect(speaking()).toEqual(['m-out'])
    drawDock()
    expect(speaking()).toEqual(['m-out'])
    say({ type: 'speaking', ids: [] })
    expect([speaking(), others().length]).toEqual([[], 2])
  })

  it('outlines nobody in a new call until it says who speaks', async () => {
    await joined()
    const people = [{ id: 'm-out', name: 'm-out' }]
    say({ type: 'people', people })
    say({ type: 'speaking', ids: ['m-out'] })
    expect(others()[0][3]).toBe(true)
    say({ type: 'left', reason: 'moved' })
    await settle()
    await joined()
    say({ type: 'people', people })
    expect(others().map(([id, , , speaks]) => [id, speaks])).toEqual([['m-out', false]])
  })

  it('sends each seat’s volume by its member, and silence for one the player blocked', async () => {
    await joined()
    Object.assign(client.settings.client.users, { bo: { volume: 0.25 }, cy: { volume: 1, blocked: true } })
    client.onSettingsChanged({ 'client.users.bo.volume': 0.25 })
    expect(orders('sound').at(-1)).toEqual({ deafened: false, volumes: { 'm-bo': 0.25, 'm-cy': 0 } })
  })

  it('ends when the member joins it elsewhere, and offers the way back', async () => {
    await joined()
    say({ type: 'left', reason: 'moved' })
    await settle()
    expect(page.frame).toBeNull()
    expect(client.getConnectedUsers()).toEqual([])
    const button = page.join
    expect(button.tag).toBe('button')
    await client.userConnected(true)
    await client.userConnected(false)
    expect(page.join).toBe(button)
    expect(client.master.connect).not.toHaveBeenCalled()
    button.listeners.click()
    expect(client.master.connect).toHaveBeenCalled()
  })
})

describe('what /channels is told as it brings the game back from its window', () => {
  const PAGE = 'https://channels.example'
  /** What the page hears back, and where it is sent. */
  const asked = (from = {}) => {
    const source = { postMessage: jest.fn() }
    game.webrtc = client ? { client } : null
    say({ type: 'ask' }, { source, origin: PAGE, ...from })
    return source.postMessage.mock.calls
  }
  const answers = (me, to = PAGE) => [[{ cfgVoice: 1, type: 'held', me }, to]]

  beforeEach(() => {
    client = null
    fetch.mockImplementation(async () => answer({ version: 1, call: 'table', frame: FRAME, page: PAGE }))
  })

  it('is the call held here, with the player’s Mute and Deafen, and whether they talk with a key', async () => {
    await joined()
    say({ type: 'microphone', state: 'ready' })
    expect(asked()).toEqual(answers({ muted: false, deafened: false, pushToTalk: true }))
    client.master.canUserShareAudio.mockReturnValue(false)
    client.settings.client.muteAll = true
    client.settings.client.voice.mode = 'always'
    expect(asked()).toEqual(answers({ muted: true, deafened: true, pushToTalk: false }))
  })

  it('has a player muted whose microphone the call never got', async () => {
    await joined()
    expect(asked()).toEqual(answers({ muted: true, deafened: false, pushToTalk: true }))
  })

  it('is no call before one is joined, once it has ended, or where Foundry has no voice', async () => {
    expect(asked()).toEqual(answers(null))
    make()
    await client.initialize()
    const connecting = client.connect()
    expect(asked()).toEqual(answers(null))
    say({ type: 'joined' })
    await connecting
    expect(asked()).not.toEqual(answers(null))
    say({ type: 'left', reason: 'moved' })
    await settle()
    expect(asked()).toEqual(answers(null))
  })

  it('is never told to another site', async () => {
    await joined()
    expect(asked({ origin: 'https://other.example' })).toEqual(answers(null, 'https://other.example'))
    expect(asked({ data: { type: 'ask' } })).toEqual([])
  })
})

describe('a player who is refused', () => {
  async function refused(reason) {
    make()
    await client.initialize()
    const connecting = client.connect()
    say({ type: 'refused', reason })
    await connecting
  }

  it('gets a button to try again, which stays while the world’s voice is where it was', async () => {
    await refused('no-access')
    await client.userConnected(true)
    expect(client.master.connect).not.toHaveBeenCalled()
    const button = page.join
    expect(button.tag).toBe('button')
    button.listeners.click()
    expect(client.master.connect).toHaveBeenCalledTimes(1)
  })

  it('gets none as a guest, who has no account to join as', async () => {
    await refused('guest')
    expect(page.join).toBeNull()
  })

  it('is tried again when someone comes and the world’s voice is somewhere else', async () => {
    await refused('no-access')
    fetch.mockImplementation(async () => inCall('other'))
    await client.userConnected(true)
    expect(client.master.connect).toHaveBeenCalledTimes(1)
  })

  it('gets the button once Foundry has drawn its players’ list, when it had not yet', async () => {
    const { players } = page
    page.players = null
    await refused('unavailable')
    expect(page.join).toBeNull()
    page.players = players
    drawPlayers()
    expect(page.join.tag).toBe('button')
  })

  it('loses the button when voice is started again', async () => {
    await refused('no-access')
    expect(page.join.tag).toBe('button')
    await client.initialize()
    expect(page.join).toBeNull()
  })

  it('because the world’s voice moved while they joined goes on to where it is, and is told of nothing', async () => {
    make()
    await client.initialize()
    const connecting = client.connect()
    fetch.mockImplementation(async () => inCall('other'))
    say({ type: 'left', reason: 'removed' })
    say({ type: 'refused', reason: 'unavailable' })
    await settle()
    say({ type: 'joined' })
    await expect(connecting).resolves.toBe(true)
    expect(client.master.connect).not.toHaveBeenCalled()
    expect(warned()).toEqual([])
  })

  it('by a call that cannot be reached is told once', async () => {
    make()
    await client.initialize()
    const connecting = client.connect()
    say({ type: 'left', reason: 'ended' })
    say({ type: 'refused', reason: 'unavailable' })
    await expect(connecting).resolves.toBe(false)
    expect(warned()).toHaveLength(1)
  })

  it.each([
    ['its call', async () => inCall('table')],
    ['that it has none, which leaves voice to Foundry', async () => NO_CALL],
  ])('because the platform could not say is tried again once it says %s', async (_what, ask) => {
    fetch.mockImplementation(async () => answer('', 502))
    make()
    await client.initialize()
    await client.connect()
    await client.userConnected(true)
    expect(client.master.connect).not.toHaveBeenCalled()
    fetch.mockImplementation(ask)
    await client.userConnected(true)
    expect(client.master.connect).toHaveBeenCalled()
  })
})

describe('when the platform takes the player out of the call', () => {
  it.each(['removed', 'closed'])('they follow the world’s voice to where it is now, and are told of nothing: %s', async (reason) => {
    await joined()
    fetch.mockImplementation(async () => inCall('other'))
    say({ type: 'left', reason })
    await settle()
    expect(client.master.connect).toHaveBeenCalledTimes(1)
    expect(warned()).toEqual([])
  })

  it('they are told, and offered the way back, while it is where it was', async () => {
    await joined()
    say({ type: 'left', reason: 'removed' })
    await settle()
    expect(client.master.connect).not.toHaveBeenCalled()
    expect(warned()).toHaveLength(1)
    expect(page.join.tag).toBe('button')
  })
})

describe('when someone opens the game', () => {
  const moves = () => client.master.connect.mock.calls.length

  it('a player whose world is in another call by then follows it, and one whose world is not stays', async () => {
    await joined()
    await client.userConnected(true)
    expect(moves()).toBe(0)
    fetch.mockImplementation(async () => inCall('other'))
    await client.userConnected(false)
    expect(moves()).toBe(0)
    await client.userConnected(true)
    expect(moves()).toBe(1)
  })

  it('a player on Foundry’s own voice moves to the call the world has been given', async () => {
    fetch.mockImplementation(async () => NO_CALL)
    make()
    await client.initialize()
    await client.connect()
    await client.userConnected(true)
    expect(moves()).toBe(0)
    fetch.mockImplementation(async () => inCall('table'))
    await client.userConnected(true)
    expect(moves()).toBe(1)
  })

  it('a player still joining the old call goes on to the new one, once, however many come', async () => {
    make()
    await client.initialize()
    const joining = client.connect()
    let connects = 0
    client.master.connect.mockImplementation(async () => {
      if (++connects === 1) return joining
      await client.initialize()
      const next = client.connect()
      say({ type: 'joined' })
      return next
    })
    fetch.mockImplementation(async () => inCall('other'))
    const came = [client.userConnected(true), client.userConnected(true)]
    await settle()
    say({ type: 'joined' })
    await Promise.all(came)
    expect(connects).toBe(2)
    expect(client.getConnectedUsers()).toEqual(['me'])
  })

  it('a player asks about the call once more, not once each, for people who come while it is being asked', async () => {
    await joined()
    fetch.mockClear()
    await Promise.all(Array.from({ length: 5 }, () => client.userConnected(true)))
    expect(fetch).toHaveBeenCalledTimes(1)
    const first = client.userConnected(true)
    await Promise.resolve()
    await Promise.all([first, ...Array.from({ length: 5 }, () => client.userConnected(true))])
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('nobody moves when the platform cannot say, or on a world set to video', async () => {
    await joined()
    fetch.mockImplementation(async () => answer('', 502))
    await client.userConnected(true)
    expect(moves()).toBe(0)
    make({ mode: AUDIO_VIDEO })
    await client.initialize()
    fetch.mockClear()
    await client.userConnected(true)
    expect([moves(), fetch.mock.calls.length]).toEqual([0, 0])
  })
})
