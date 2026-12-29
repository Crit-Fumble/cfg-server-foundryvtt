/**
 * services/voice-page.js: what a game open inside /channels and the page around it say to each other. The page has the call;
 * this side draws it in Foundry's dock and passes on what the player does with Foundry's own controls.
 */

import { jest } from '@jest/globals'
import { PageVoice } from '../../scripts/services/voice-page.js'

const PAGE = 'https://channels.example'

let listeners
/** Who hears the game's page go away. */
let leaving
let user
let settings
let master
let voice

/** A Foundry user; `member` is the platform's account, as the seat's flag names it. */
const seat = (id, member, extra = {}) => ({ id, active: true, isSelf: false, permissions: {}, flags: { 'crit-fumble-core': { coreUserId: member } }, ...extra })

/** Foundry's settings, where a plain player may not speak and a player's own mute counts beside the client's word. */
class AVSettings {
  world = { mode: 1 }
  client = { muteAll: false, users: {}, voice: { mode: 'ptt' } }
  activity = {}
  getUser(id) {
    const { muted = false } = this.client.users[id] ?? {}
    return { muted: muted || !voice.isAudioEnabled(), canBroadcastAudio: false }
  }
}

beforeEach(async () => {
  listeners = []
  user = seat('me', 'm-me', { isSelf: true, broadcastActivity: jest.fn() })
  const users = [user, seat('bo', 'm-bo'), seat('cy', 'm-cy', { active: false })]
  users.get = (id) => users.find((u) => u.id === id)
  leaving = new Set()
  globalThis.window = {
    parent: { postMessage: jest.fn() },
    addEventListener: (name, listener) => (name === 'pagehide' ? leaving.add(listener) : listeners.push(listener)),
    removeEventListener: (name, listener) => {
      if (name === 'pagehide') leaving.delete(listener)
      else listeners = listeners.filter((l) => l !== listener)
    },
  }
  globalThis.document = { getElementById: () => null }
  foundry.utils.flattenObject = (object) => object
  Object.assign(game, { user, users })
  game.settings.set = jest.fn()
  ui.webrtc = { setUserIsSpeaking: jest.fn(), hidden: false }
  settings = new AVSettings()
  master = { render: jest.fn() }
  voice = new PageVoice(master, settings, PAGE)
  await voice.initialize()
  await expect(voice.connect()).resolves.toBe(true)
})

const told = (type) => window.parent.postMessage.mock.calls.filter(([m]) => m.type === type).map(([{ cfgVoice, type: _type, ...data }]) => data)
const post = (data, from = {}) => listeners.forEach((l) => l({ source: window.parent, origin: PAGE, data: { cfgVoice: 1, type: 'call', ...data }, ...from }))
const leave = () => leaving.forEach((heard) => heard())
const person = (id, speaking = false) => ({ id, name: id, speaking })
const inCall = (me = {}, people = [person('m-me'), person('m-bo')]) => post({ me: { muted: false, deafened: false, canSpeak: true, ...me }, people })

it('says the dock shows the call, to /channels alone, and says so when it stops', async () => {
  expect(told('dock')).toEqual([{ shown: true }])
  await voice.disconnect()
  expect(told('dock').at(-1)).toEqual({ shown: false })
  expect(window.parent.postMessage.mock.calls.every(([, to]) => to === PAGE)).toBe(true)
  expect(listeners).toEqual([])
})

it('says the dock is gone when the game’s own page goes, so a key held there is let go, and not once the voice has stopped', async () => {
  leave()
  expect(told('dock').at(-1)).toEqual({ shown: false })
  await voice.disconnect()
  const said = told('dock').length
  leave()
  expect(told('dock')).toHaveLength(said)
})

it('lists one device, under the id Foundry has saved, so saving Configure Audio/Video keeps the player’s own', async () => {
  const lists = async () => [await voice.getAudioSources(), await voice.getAudioSinks()].map((list) => Object.keys(list))
  expect(await lists()).toEqual([['default'], ['default']])
  Object.assign(settings.client, { audioSrc: 'mic-2', audioSink: 'speaker-3' })
  expect(await lists()).toEqual([['mic-2'], ['speaker-3']])
  settings.client.audioSrc = 'disabled'
  expect(await lists()).toEqual([['default'], ['speaker-3']])
})

it('hears the page around it alone', () => {
  inCall()
  expect(voice.getConnectedUsers()).toEqual(['me', 'bo'])
  const nobody = { me: null, people: [] }
  post(nobody, { origin: 'https://other.example' })
  post(nobody, { source: {} })
  post({ ...nobody, cfgVoice: 2 })
  post({ ...nobody, type: 'other' })
  expect(voice.getConnectedUsers()).toEqual(['me', 'bo'])
  post(nobody)
  expect(voice.getConnectedUsers()).toEqual([])
})

it('draws the dock again as someone joins or leaves, and not as someone speaks', () => {
  inCall()
  const drawn = master.render.mock.calls.length
  inCall({}, [person('m-me', true), person('m-bo', true)])
  expect(master.render).toHaveBeenCalledTimes(drawn)
  expect(ui.webrtc.setUserIsSpeaking.mock.calls.slice(-2)).toEqual([['me', true], ['bo', true]])
  inCall({}, [person('m-me')])
  expect(master.render).toHaveBeenCalledTimes(drawn + 1)
})

describe('Mute and Deafen', () => {
  it('are kept in Foundry’s own settings as the page has them, so its buttons say the same', () => {
    inCall({ muted: true, deafened: true })
    expect([settings.client.users.me.muted, settings.client.muteAll, voice.isAudioEnabled()]).toEqual([true, true, false])
    expect(game.settings.set).toHaveBeenLastCalledWith('core', 'rtcClientSettings', settings.client)
    expect(user.broadcastActivity).toHaveBeenLastCalledWith({ av: { muted: true } })
    inCall()
    expect([settings.client.users.me.muted, settings.client.muteAll, voice.isAudioEnabled()]).toEqual([false, false, true])
  })

  it('start as the page has them, whatever Foundry was left with', () => {
    settings.client.users.me = { muted: true }
    inCall()
    expect(settings.client.users.me.muted).toBe(false)
  })

  it('go to the page when they are pressed here, and are not sent back when the page changed them', () => {
    inCall()
    settings.client.users.me.muted = true
    voice.onSettingsChanged({ 'client.users.me.muted': true })
    expect(told('mute')).toEqual([{ on: true }])
    inCall({ muted: true })
    voice.onSettingsChanged({ 'client.users.me.muted': true })
    expect(told('mute')).toHaveLength(1)
    settings.client.muteAll = true
    voice.onSettingsChanged({ 'client.muteAll': true })
    expect(told('deafen')).toEqual([{ on: true }])
  })

  it('are not the page’s business while the player is in no call', () => {
    settings.client.muteAll = true
    settings.client.users.me = { muted: true }
    voice.onSettingsChanged({ 'client.muteAll': true, 'client.users.me.muted': true })
    expect([told('mute'), told('deafen')]).toEqual([[], []])
  })
})

describe('who may speak', () => {
  it('is whoever the page’s call lets, though Foundry lets no plain player', () => {
    inCall()
    expect(settings.getUser('me')).toEqual({ muted: false, canBroadcastAudio: true })
    expect(told('mute')).toEqual([])
  })

  it('is not a player a GM has blocked, who is muted, and again when they unmute in the page', async () => {
    inCall()
    user.permissions.BROADCAST_AUDIO = false
    await voice.updateLocalStream()
    expect(told('mute')).toEqual([{ on: true }])
    expect(settings.getUser('me').canBroadcastAudio).toBe(false)
    inCall({ muted: true })
    expect(told('mute')).toHaveLength(1)
    inCall()
    expect(told('mute')).toHaveLength(2)
  })

  it('is not a player who may only listen in the page’s call, whose own Mute is left as it is, and nobody else is held to it', () => {
    inCall({ muted: true, canSpeak: false })
    expect(settings.getUser('me')).toEqual({ muted: true, canBroadcastAudio: false })
    expect(settings.client.users.me).toBeUndefined()
    expect(settings.getUser('bo').canBroadcastAudio).toBe(true)
    const drawn = master.render.mock.calls.length
    inCall({ muted: true })
    expect(settings.getUser('me').canBroadcastAudio).toBe(true)
    expect(master.render).toHaveBeenCalledTimes(drawn + 1)
  })

  it('is Foundry’s to say again once the game has left the page’s call', async () => {
    await voice.disconnect()
    expect(settings.getUser('me').canBroadcastAudio).toBe(false)
  })
})

it('passes on Foundry’s push-to-talk key, and nothing of its other ways of talking', () => {
  voice.toggleBroadcast(true)
  voice.toggleBroadcast(false)
  settings.client.voice.mode = 'always'
  voice.toggleBroadcast(true)
  expect(told('talk')).toEqual([{ on: true }, { on: false }])
})

it('sends how loud the player has each person, at once and as they change it', () => {
  expect(told('volumes')).toEqual([{ volumes: {} }])
  Object.assign(settings.client.users, { bo: { volume: 0.25 }, cy: { volume: 1, blocked: true } })
  voice.onSettingsChanged({ 'client.users.bo.volume': 0.25 })
  expect(told('volumes').at(-1)).toEqual({ volumes: { 'm-bo': 0.25, 'm-cy': 0 } })
})

it('draws a player who comes to the game once they are here', () => {
  inCall({}, [person('m-me'), person('m-cy')])
  expect(voice.getConnectedUsers()).toEqual(['me'])
  game.users.get('cy').active = true
  const drawn = master.render.mock.calls.length
  voice.userConnected()
  expect(voice.getConnectedUsers()).toEqual(['me', 'cy'])
  expect(master.render).toHaveBeenCalledTimes(drawn + 1)
})
