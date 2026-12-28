/**
 * Tests for what the service-GM driver does with one queue item (drain.mjs). The in-page
 * functions run here against a stand-in for Foundry's `game.users` and `User`, the way
 * `page.evaluate` runs them in the world; core's confirm is a recorder.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { drainItem } from './drain.mjs'

const EXISTING_ID = 'SeatExisting0001'
const MISSING_ID = 'SeatMissing00002'
const NEW_ID = 'SeatQueuedNew003'

/** A stand-in for one of Foundry's User documents, recording what it was asked to change. */
function fakeUser(id, name) {
  const updates = []
  return {
    id,
    name,
    updates,
    update: async (data, operation) => {
      updates.push({ data, operation })
      return { id }
    },
  }
}

let users
let created
let confirmed
let io

beforeEach(() => {
  users = new Map([[EXISTING_ID, fakeUser(EXISTING_ID, 'Seat Player')]])
  created = []
  confirmed = []
  globalThis.game = {
    users: { get: (id) => users.get(id), some: (fn) => [...users.values()].some(fn) },
  }
  globalThis.User = {
    create: async (data, options) => {
      created.push({ data, options })
      return { id: data._id }
    },
  }
  io = {
    inPage: async (fn, arg) => fn(arg),
    confirm: async (body) => {
      confirmed.push(body)
    },
  }
})

afterEach(() => {
  delete globalThis.game
  delete globalThis.User
})

const reassert = (nativeUserId) => ({ action: 'reassert-password', nativeUserId, password: 'derived-password' })

test("a re-assert sets the existing user's password, and nothing else, then confirms it as a re-assert", async () => {
  const out = await drainItem(reassert(EXISTING_ID), io)

  assert.equal(out.changed, true)
  assert.deepEqual(users.get(EXISTING_ID).updates, [{ data: { password: 'derived-password' }, operation: { diff: false } }])
  assert.deepEqual(confirmed, [{ nativeUserId: EXISTING_ID, action: 'reassert-password' }])
  assert.deepEqual(created, [], 'a re-assert never creates a user')
})

test('a re-assert of a user the world does not hold sets nothing and confirms nothing', async () => {
  const out = await drainItem(reassert(MISSING_ID), io)

  assert.equal(out.changed, false)
  assert.deepEqual(confirmed, [])
  assert.deepEqual(created, [], 'a missing user is not made by a re-assert')
  assert.deepEqual(users.get(EXISTING_ID).updates, [], 'no other user is touched')
})

test('a re-assert Foundry turns away is not confirmed, so the next pass tries it again', async () => {
  users.get(EXISTING_ID).update = async () => undefined

  await assert.rejects(drainItem(reassert(EXISTING_ID), io), /User#update returned nothing/)
  assert.deepEqual(confirmed, [])
})

test('a create makes the reserved user with its id and password, then confirms it as a create', async () => {
  const p = { action: 'create', nativeUserId: NEW_ID, foundryUsername: 'New Player', role: 1, password: 'pw' }

  const out = await drainItem(p, io)

  assert.equal(out.changed, true)
  assert.equal(created.length, 1)
  assert.deepEqual(
    { _id: created[0].data._id, name: created[0].data.name, role: created[0].data.role, password: created[0].data.password },
    { _id: NEW_ID, name: 'New Player', role: 1, password: 'pw' },
  )
  assert.deepEqual(created[0].options, { keepId: true })
  assert.deepEqual(confirmed, [{ nativeUserId: NEW_ID, action: 'create' }])
})

test('a user made for a member names their account and has their picture, marked as given', async () => {
  const p = { action: 'create', nativeUserId: NEW_ID, foundryUsername: 'New Player', role: 1, password: 'pw' }
  const made = async (member) => {
    await drainItem({ ...p, member }, io)
    const { avatar, flags } = created.at(-1).data
    const { provisionedAt: _at, cfgRuntimeProvisioned: _made, ...ours } = flags['crit-fumble-core']
    return { avatar, ours }
  }

  assert.deepEqual(await made({ id: 'm-1', avatar: 'cfg-avatars/m-1.webp' }), {
    avatar: 'cfg-avatars/m-1.webp',
    ours: { coreUserId: 'm-1', avatarGiven: true },
  })
  assert.deepEqual(await made({ id: 'm-1', avatar: null }), { avatar: undefined, ours: { coreUserId: 'm-1' } })
  assert.deepEqual(await made(undefined), { avatar: undefined, ours: {} }, 'a persona, or a core that names no member')
})

test('an item naming no action is a create, as the queue sent before it carried re-asserts', async () => {
  const p = { nativeUserId: EXISTING_ID, foundryUsername: 'Seat Player', role: 1, password: 'pw' }

  const out = await drainItem(p, io)

  assert.equal(out.changed, false, 'the user is already there')
  assert.deepEqual(created, [])
  assert.deepEqual(users.get(EXISTING_ID).updates, [], 'a create never rewrites an existing user')
  assert.deepEqual(confirmed, [{ nativeUserId: EXISTING_ID, action: 'create' }])
})

test('a malformed item, or an action the driver does not know, changes and confirms nothing', async () => {
  for (const p of [
    { action: 'reassert-password', password: 'pw' },
    { action: 'reassert-password', nativeUserId: EXISTING_ID },
    { action: 'create', nativeUserId: NEW_ID, password: 'pw' },
    { action: 'delete', nativeUserId: EXISTING_ID, password: 'pw' },
    null,
  ]) {
    await assert.rejects(drainItem(p, io), /malformed provision/, JSON.stringify(p))
  }
  assert.deepEqual(confirmed, [])
  assert.deepEqual(created, [])
  assert.deepEqual(users.get(EXISTING_ID).updates, [])
})
