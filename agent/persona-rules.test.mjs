import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GM_ABSENT_GRACE_MS, courierVerdict, gmAbsentSince, gmGone, humanGmActive, idleExpired, isAddressedTo, isPlatformUser } from './persona-rules.mjs'

const SELF = 'CFGP0123456789ab'
const OTHER_PERSONA = 'CFGPfedcba987654'
const SERVICE_GM = 'CFGServiceGM0000'
const HUMAN = 'aB3dE5gH7jK9mN1p'

test('the platform’s own users are the service-GM and the personas, and a member’s user is none of them', () => {
  assert.equal(isPlatformUser(SERVICE_GM), true)
  assert.equal(isPlatformUser(OTHER_PERSONA), true)
  assert.equal(isPlatformUser(HUMAN), false)
  assert.equal(isPlatformUser('CFGP0123456789AB'), false, 'a persona id is lowercase hex')
})

test('a human Assistant or Gamemaster lets the persona act, and a player, a persona or the service-GM does not', () => {
  assert.equal(humanGmActive([{ id: HUMAN, role: 4 }], SELF), true)
  assert.equal(humanGmActive([{ id: HUMAN, role: 3 }], SELF), true)
  assert.equal(humanGmActive([{ id: HUMAN, role: 2 }, { id: 'zZ9yY8xX7wW6vV5u', role: 1 }], SELF), false)
  assert.equal(humanGmActive([{ id: SERVICE_GM, role: 4 }, { id: OTHER_PERSONA, role: 3 }], SELF), false)
  assert.equal(humanGmActive([{ id: SELF, role: 3 }], SELF), false)
  assert.equal(humanGmActive([], SELF), false)
})

test('the persona leaves once no human GM has been in its world for the grace, and a GM back in time keeps it', () => {
  const gm = { connected: true, activeUsers: [{ id: HUMAN, role: 3 }] }
  const none = { connected: true, activeUsers: [{ id: SERVICE_GM, role: 4 }] }
  const down = { connected: false, activeUsers: [] }
  assert.equal(gmAbsentSince(null, gm, SELF, 1000), null)
  const since = gmAbsentSince(null, none, SELF, 1000)
  assert.equal(since, 1000)
  assert.equal(gmAbsentSince(since, none, SELF, 5000), 1000, 'the first look without a GM counts')
  assert.equal(gmAbsentSince(since, down, SELF, 5000), 1000, 'its own page down says nothing of the GMs')
  assert.equal(gmAbsentSince(null, down, SELF, 5000), null)
  assert.equal(gmAbsentSince(since, gm, SELF, 5000), null, 'a GM back from a reload')
  assert.equal(gmGone(null, 1e9), false)
  assert.equal(gmGone(since, since + GM_ABSENT_GRACE_MS - 1), false)
  assert.equal(gmGone(since, since + GM_ABSENT_GRACE_MS), true)
})

test('a message is the persona’s when a person whispers it to the persona', () => {
  assert.equal(isAddressedTo({ authorId: HUMAN, whisper: [SELF] }, SELF), true)
  assert.equal(isAddressedTo({ authorId: HUMAN, whisper: [SELF, 'zZ9yY8xX7wW6vV5u'] }, SELF), true)
  assert.equal(isAddressedTo({ authorId: HUMAN, whisper: [] }, SELF), false, 'a public message')
  assert.equal(isAddressedTo({ authorId: HUMAN, whisper: ['zZ9yY8xX7wW6vV5u'] }, SELF), false)
  assert.equal(isAddressedTo({ authorId: SELF, whisper: [SELF] }, SELF), false, 'its own')
  assert.equal(isAddressedTo({ authorId: OTHER_PERSONA, whisper: [SELF] }, SELF), false, 'another persona')
  assert.equal(isAddressedTo({ authorId: null, whisper: [SELF] }, SELF), false)
})

test('idle runs out at the limit, not before', () => {
  assert.equal(idleExpired(0, 999, 1000), false)
  assert.equal(idleExpired(0, 1000, 1000), true)
})

test('core’s answer: carry on, leave, hold, or a fault', () => {
  assert.equal(courierVerdict(200), 'ok')
  for (const status of [401, 403, 410]) assert.equal(courierVerdict(status), 'leave')
  assert.equal(courierVerdict(409), 'hold')
  for (const status of [null, 400, 429, 500, 502]) assert.equal(courierVerdict(status), 'fault')
})
