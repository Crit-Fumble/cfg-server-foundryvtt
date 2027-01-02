/** Unit tests for services/played-character.js: who sends, what is sent, and when. */

import { gunzipSync } from 'node:zlib'
import { jest } from '@jest/globals'
import { EVERY_MS, SETTLE_MS, TRIES, sendPlayedCharacter } from '../../scripts/services/played-character.js'

const MEMBER = { 'crit-fumble-core': { coreUserId: 'u1' } }
const oda = { id: 'a1', name: 'Oda', type: 'character', labels: {}, system: { hp: { value: 9 } }, items: [] }
const sword = { id: 'i1', parent: oda }
const hooks = {}
let sent
let zipping = 0
let tabs = 0

const was = { game: globalThis.game, fetch: globalThis.fetch, on: Hooks.on, CompressionStream: globalThis.CompressionStream }
/** Counted, because a zip runs outside the fake clock and takes as long as the machine needs. */
class CountedZip extends was.CompressionStream {
  constructor(format) {
    super(format)
    zipping++
  }
}
/** Turns of the event loop with nothing being zipped, after which what followed the zip has run too. */
const QUIET_TURNS = 40

/** A tab of its own: the lock of the one before is never given back. */
const play = (user) => {
  globalThis.game = {
    world: { id: 'marsh' },
    scenes: { viewed: { name: 'The Lair of the Vampire', navName: 'The Mill' } },
    socket: { connected: true, on: (name, handler) => (hooks[`socket ${name}`] = handler) },
    user: { id: `fu${++tabs}`, isGM: false, flags: MEMBER, character: oda, ...user },
  }
  sendPlayedCharacter()
}
/** Lets `ms` pass, and the reading, zipping and sending after it end. */
const wait = async (ms) => {
  await jest.advanceTimersByTimeAsync(ms)
  for (let quiet = 0; quiet < QUIET_TURNS; ) {
    await new Promise((done) => setImmediate(done))
    if (zipping > 0) quiet = 0
    else {
      quiet++
      await jest.advanceTimersByTimeAsync(5)
    }
  }
}
const answer = (status) =>
  jest.fn(async (url, init) => {
    sent.push({ url, init, body: JSON.parse(gunzipSync(Buffer.from(await init.body.arrayBuffer())).toString()) })
    zipping--
    return { ok: status < 400, status }
  })

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
  sent = []
  globalThis.CompressionStream = CountedZip
  for (const name of Object.keys(hooks)) delete hooks[name]
  Hooks.on = (name, handler) => (hooks[name] = handler)
  foundry.abstract = { Document: class {} }
  foundry.utils.getRoute = (path) => `/${path}`
  oda.system = { hp: { value: 9 } }
  globalThis.fetch = answer(204)
})
afterEach(() => {
  jest.useRealTimers()
  globalThis.game = was.game
  globalThis.fetch = was.fetch
  globalThis.CompressionStream = was.CompressionStream
  Hooks.on = was.on
})

it('sends the character its player plays, once, to this server', async () => {
  play()
  await wait(SETTLE_MS)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    url: '/cfg-character.json',
    init: { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/gzip' } },
    body: { version: 1, world: 'marsh', scene: 'The Mill', actor: { _id: 'a1', name: 'Oda', system: { hp: { value: 9 } }, items: [] } },
  })
  await wait(EVERY_MS * 4)
  expect(sent).toHaveLength(1)
})

it.each([
  ['a GM', { isGM: true }],
  ['a guest with no account', { flags: {} }],
  ['a player with no character', { character: null }],
])('sends nothing for %s', async (_who, user) => {
  play(user)
  await wait(EVERY_MS)
  expect(sent).toEqual([])
})

it('sends a change to the character or to a thing on it, and no other', async () => {
  play()
  await wait(SETTLE_MS)
  hooks.updateActor({ id: 'other' })
  hooks.updateItem({ id: 'i9', parent: { id: 'other' } })
  await wait(EVERY_MS)
  expect(sent).toHaveLength(1)
  oda.system = { hp: { value: 4 } }
  hooks.updateActiveEffect({ parent: sword })
  await wait(SETTLE_MS)
  expect(sent[1].body.actor.system.hp.value).toBe(4)
})

it('sends many changes together, at most every 30 seconds', async () => {
  play()
  await wait(SETTLE_MS)
  for (let hp = 8; hp > 0; hp--) {
    oda.system = { hp: { value: hp } }
    hooks.updateActor(oda)
    await wait(1_000)
  }
  expect(sent).toHaveLength(1)
  await wait(EVERY_MS)
  expect(sent.map((s) => s.body.actor.system.hp.value)).toEqual([9, 1])
})

it('sends the scene the player goes to, and its new name, and nothing for another scene or the same one drawn again', async () => {
  play()
  await wait(SETTLE_MS)
  hooks.canvasReady()
  hooks.updateScene({ name: 'Elsewhere' }, { name: 'Elsewhere' })
  await wait(EVERY_MS)
  expect(sent).toHaveLength(1)
  game.scenes.viewed = { name: 'The Gate', navName: '' }
  hooks.canvasReady()
  await wait(EVERY_MS)
  game.scenes.viewed.name = 'The Old Gate'
  hooks.updateScene(game.scenes.viewed, { name: 'The Old Gate' })
  await wait(EVERY_MS)
  // A scene alone never has the character read again.
  oda.system = { hp: { value: 2 } }
  game.scenes.viewed = null
  hooks.canvasReady()
  await wait(EVERY_MS)
  expect(sent.map((s) => s.body.scene)).toEqual(['The Mill', 'The Gate', 'The Old Gate', null])
  expect(sent.map((s) => s.body.actor.system.hp.value)).toEqual([9, 9, 9, 9])
  hooks.updateActor(oda)
  await wait(EVERY_MS)
  expect(sent[4].body).toMatchObject({ scene: null, actor: { system: { hp: { value: 2 } } } })
})

it('sends nothing for a change that leaves the character the same', async () => {
  play()
  await wait(SETTLE_MS)
  hooks.updateActor(oda)
  await wait(EVERY_MS * 2)
  expect(sent).toHaveLength(1)
})

it('sends the character a GM gives the player while the world is open', async () => {
  play({ character: null })
  await wait(SETTLE_MS)
  game.user.character = oda
  hooks.updateUser(game.user, { character: 'a1' })
  await wait(EVERY_MS)
  expect(sent).toHaveLength(1)
})

it('sends once a page that was cut off is back', async () => {
  play()
  game.socket.connected = false
  await wait(EVERY_MS)
  expect(sent).toEqual([])
  game.socket.connected = true
  hooks['socket connect']()
  await wait(SETTLE_MS)
  expect(sent).toHaveLength(1)
})

it('asks no more once the platform refuses', async () => {
  globalThis.fetch = answer(404)
  play()
  await wait(SETTLE_MS)
  oda.system = { hp: { value: 1 } }
  hooks.updateActor(oda)
  await wait(EVERY_MS * 2)
  expect(sent).toHaveLength(1)
})

it('tries again a few times when the platform is away, then waits for a change', async () => {
  globalThis.fetch = answer(503)
  play()
  await wait(SETTLE_MS)
  for (let i = 0; i < TRIES + 2; i++) await wait(EVERY_MS)
  expect(sent).toHaveLength(TRIES)
  hooks.updateActor(oda)
  for (let i = 0; i < TRIES + 2; i++) await wait(EVERY_MS)
  expect(sent).toHaveLength(TRIES * 2)
})

it('reads the character again at its next change when it could not be read', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  play({ character: { ...oda, items: null } })
  await wait(SETTLE_MS)
  expect([sent.length, warn.mock.calls.length]).toEqual([0, 1])
  warn.mockRestore()
  game.user.character = oda
  hooks.updateActor(oda)
  await wait(EVERY_MS)
  expect(sent).toHaveLength(1)
})
