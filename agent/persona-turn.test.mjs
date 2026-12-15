/**
 * Tests for one turn of a persona in its world (persona-turn.mjs), with core's courier a script of answers and the world's
 * page a stand-in for Foundry (foundry-stand-in.test-helper.mjs): the driver relays a GM's whisper, runs each round of
 * calls core hands back and sends their outcomes, and posts the persona's reply, labeled as an AI's.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { AI_LABEL, MODULE_ID, escapeHtml } from './persona-chat.mjs'
import { MAX_ROUNDS, MAX_TURN_CONTENT, runPersonaTurn } from './persona-turn.mjs'
import { inPage, standInWorld } from './foundry-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const TURN_ID = '6f1c2a54-3a8e-4c1b-9d2e-0b7a5c4d3e21'
const STAMP = { personaId: 'persona-1', turnId: TURN_ID }
const WHISPER = { messageId: 'AbCdEfGh12345678', authorId: GM, authorRole: 4, content: 'What is on this map?' }

let stand
let sent
/** A courier that answers each POST with the next of `answers`, and records what it was sent. */
function scriptedCourier(...answers) {
  return async (path, body) => {
    sent.push({ path, body })
    return answers.shift() ?? { status: null, data: null }
  }
}
const ok = (data) => ({ status: 200, data })

beforeEach(() => {
  sent = []
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  stand.install({ selfId: SELF })
})
afterEach(() => stand.uninstall())

const posted = () => stand.world.messages.contents

test('relays the GM’s whisper with their role, and posts the persona’s reply with the AI label and the turn’s stamp', async () => {
  const courier = scriptedCourier(ok({ ...STAMP, replyHtml: '<p>An <strong>empty</strong> cave.</p>' }))
  const turn = await runPersonaTurn(WHISPER, { courier, inPage })
  const table = { players: [], users: [] }
  assert.deepEqual(sent, [{ path: 'turns', body: { messageId: WHISPER.messageId, speakerUserId: GM, speakerRole: 4, content: WHISPER.content, table } }])
  assert.deepEqual(turn, { verdict: 'ok', status: 200, rounds: 0, posted: true })
  const [reply] = posted()
  assert.ok(reply.content.startsWith('<p>An <strong>empty</strong> cave.</p>'), 'the body is core’s HTML, posted as it came')
  assert.ok(reply.content.includes(escapeHtml(AI_LABEL)))
  assert.deepEqual(reply.flags[MODULE_ID], { persona: { ...STAMP, ai: true }, changes: [], undo: [], undone: false })
  assert.ok(reply.whisper.includes(GM))
})

test('runs each round of calls in the world and sends back one outcome per call, in order', async () => {
  const calls = [
    { id: 'toolu_1', name: 'no_such_tool', input: {} },
    { id: 'toolu_2', name: 'another_missing_tool', input: {} },
  ]
  const courier = scriptedCourier(ok({ ...STAMP, calls }), ok({ ...STAMP, replyHtml: '<p>I could not look.</p>' }))
  const turn = await runPersonaTurn(WHISPER, { courier, inPage })
  assert.equal(turn.rounds, 1)
  assert.equal(sent[1].path, `turns/${TURN_ID}/outcomes`)
  assert.deepEqual(
    sent[1].body.outcomes.map((o) => [o.id, o.ok]),
    [
      ['toolu_1', false],
      ['toolu_2', false],
    ],
  )
  assert.match(sent[1].body.outcomes[0].content, /no tool named "no_such_tool"/)
  assert.equal(posted().length, 1)
})

test('cuts a long whisper to the courier’s bound', async () => {
  const courier = scriptedCourier(ok({ ...STAMP, replyHtml: '<p>Hm.</p>' }))
  await runPersonaTurn({ ...WHISPER, content: 'x'.repeat(MAX_TURN_CONTENT + 10) }, { courier, inPage })
  assert.equal(sent[0].body.content.length, MAX_TURN_CONTENT)
})

test('posts nothing when core refuses or does not answer a turn that changed nothing, and says why', async () => {
  for (const [status, verdict] of [
    [410, 'leave'],
    [409, 'hold'],
    [null, 'fault'],
    [404, 'fault'],
  ]) {
    sent = []
    const turn = await runPersonaTurn(WHISPER, { courier: scriptedCourier({ status, data: null }), inPage })
    assert.deepEqual(turn, { verdict, status, rounds: 0, posted: false })
  }
  assert.equal(posted().length, 0)
  const answered = await runPersonaTurn(WHISPER, { courier: scriptedCourier(ok({ ...STAMP, replyHtml: '<p>Hi.</p>' })), inPage })
  assert.equal(answered.posted, true)
})

test('reads an answer with no turn id as a fault, and stops after its own bound on rounds', async () => {
  const noId = await runPersonaTurn(WHISPER, { courier: scriptedCourier(ok({ replyHtml: '<p>Hi.</p>' })), inPage })
  assert.deepEqual(noId, { verdict: 'fault', status: 200, rounds: 0, posted: false })

  sent = []
  const forever = ok({ ...STAMP, calls: [{ id: 'toolu_x', name: 'no_such_tool', input: {} }] })
  const turn = await runPersonaTurn(WHISPER, { courier: scriptedCourier(...Array.from({ length: MAX_ROUNDS + 3 }, () => forever)), inPage })
  assert.equal(turn.rounds, MAX_ROUNDS)
  assert.equal(sent.length, MAX_ROUNDS + 1)
  assert.equal(posted().length, 0, 'nothing was changed and nothing was answered')
})

test('posts no reply from an answer whose reply is not core’s HTML', async () => {
  for (const data of [{ ...STAMP, reply: 'Plain words.' }, { ...STAMP, replyHtml: { html: '<p>x</p>' } }, { ...STAMP, replyHtml: null }]) {
    const turn = await runPersonaTurn(WHISPER, { courier: scriptedCourier(ok(data)), inPage })
    assert.deepEqual(turn, { verdict: 'ok', status: 200, rounds: 0, posted: false })
  }
  assert.equal(posted().length, 0)
  assert.equal((await runPersonaTurn(WHISPER, { courier: scriptedCourier(ok({ ...STAMP, replyHtml: '<p>Hi.</p>' })), inPage })).posted, true)
})
