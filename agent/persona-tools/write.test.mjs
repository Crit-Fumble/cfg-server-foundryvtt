/**
 * Tests for a persona's write tools (write.mjs) and `/undo` (undo.mjs), run as a turn runs them (persona-turn.mjs) against
 * a stand-in for a Foundry world (foundry-stand-in.test-helper.mjs): each change carries the turn's stamp, the reply names
 * each change and holds what undoing the turn takes, and `/undo` reverts it, leaving what was removed or changed since as it
 * is, and answers with the same sentences.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { MODULE_ID } from '../persona-chat.mjs'
import { runPersonaTurn, undoLastTurn } from '../persona-turn.mjs'
import { inPage, standInWorld } from '../foundry-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const STAMP = { personaId: 'persona-1', turnId: '6f1c2a54-3a8e-4c1b-9d2e-0b7a5c4d3e21' }
const LATER = { personaId: 'persona-1', turnId: '0b7a5c4d-3e21-4c1b-9d2e-6f1c2a543a8e' }
const WHISPER = { messageId: 'AbCdEfGh12345678', authorId: GM, authorRole: 4, content: 'Create a goblin from the compendium.' }
const UNDO = { ...WHISPER, messageId: 'UndoMessage00001', content: '/undo' }

let stand
let goblin
let cave
let sent

/** A turn in which core hands the driver `calls` once, then gives `last` as its answer; answers what the driver sent back. */
async function turnWith(calls, { stamp = STAMP, last = { status: 200, data: { ...stamp, replyHtml: '<p>Done.</p>' } } } = {}) {
  sent = []
  const answers = [{ status: 200, data: { ...stamp, calls: calls.map((c, i) => ({ id: `toolu_${i}`, ...c })) } }, last]
  const courier = async (path, body) => {
    sent.push({ path, body })
    return answers.shift()
  }
  const turn = await runPersonaTurn(WHISPER, { courier, inPage })
  return { turn, outcomes: sent[1]?.body.outcomes ?? [] }
}

const replies = () => stand.world.messages.contents
const stampOf = (doc) => doc.flags[MODULE_ID]?.persona

beforeEach(() => {
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  const monsters = stand.addPack({
    packageName: 'dnd5e',
    name: 'monsters',
    documentName: 'Actor',
    title: 'Monsters',
    entries: [{ name: 'Goblin', type: 'npc', system: { attributes: { ac: { flat: 15 } } } }],
  })
  goblin = monsters.docs.contents[0]
  cave = stand.addScene({ name: 'Goblin Cave', origin: { x: 200, y: 100 }, squares: { columns: 20, rows: 10 } })
  stand.world.users.get(GM).viewedScene = cave.id
  stand.install({ selfId: SELF })
})
afterEach(() => stand.uninstall())

test('“create a goblin from the compendium”: the goblin is made with the turn’s stamp, and /undo removes it', async () => {
  const { turn, outcomes } = await turnWith([{ name: 'create_from_compendium', input: { uuid: goblin.uuid } }])
  assert.equal(turn.posted, true)
  const [made] = stand.world.actors.contents
  assert.equal(made.name, 'Goblin')
  assert.deepEqual(stampOf(made), STAMP)
  assert.equal(made.system.attributes.ac.flat, 15)
  assert.deepEqual(outcomes, [{ id: 'toolu_0', ok: true, content: `Made: Actor "Goblin" ${made.uuid}` }])

  const [reply] = replies()
  assert.deepEqual(reply.flags[MODULE_ID].changes, ['Copied Goblin from Monsters into Actors'])
  assert.deepEqual(reply.flags[MODULE_ID].undo, [{ op: 'delete', uuid: made.uuid, change: 0 }])
  assert.ok(reply.content.includes('<li>Copied Goblin from Monsters into Actors</li>'))
  assert.ok(reply.content.includes('/undo'))

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual(undone, { found: true, turnId: STAMP.turnId, undone: ['Copied Goblin from Monsters into Actors'], left: [] })
  assert.equal(stand.world.actors.size, 0)
  assert.equal(reply.flags[MODULE_ID].undone, true)
  assert.match(replies().at(-1).content, /^<p>Undone: Copied Goblin from Monsters into Actors<\/p>/)

  assert.deepEqual(await undoLastTurn(UNDO, { inPage }), { found: false })
})

test('a turn that changed the world still posts its changes when core stops answering, in the driver’s own words', async () => {
  const { turn } = await turnWith([{ name: 'create_from_compendium', input: { uuid: goblin.uuid } }], { last: { status: null, data: null } })
  assert.equal(turn.posted, true)
  const [reply] = replies()
  assert.match(reply.content, /^<p>I stopped before I could answer\.<\/p><ul><li>Copied Goblin from Monsters into Actors<\/li>/)
  assert.equal(reply.flags[MODULE_ID].undo.length, 1)
})

test('a journal draft is the GM’s words as text, never markup', async () => {
  await turnWith([{ name: 'draft_journal_entry', input: { name: 'The Keep', text: 'A ruined keep.\n\n<script>alert(1)</script>' } }])
  const [entry] = stand.world.journal.contents
  assert.deepEqual(stampOf(entry), STAMP)
  assert.deepEqual(replies()[0].flags[MODULE_ID].changes, ['Drafted the journal entry The Keep'])
  const [page] = entry.pages.contents
  assert.equal(page.text.content, '<p>A ruined keep.</p><p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
})

test('tokens are placed in a row on the scene the GM views, from the grid square asked, each stamped', async () => {
  const orc = stand.addWorldDoc('Actor', { name: 'Orc', type: 'npc' })
  const { outcomes } = await turnWith([{ name: 'place_tokens', input: { actorUuid: orc.uuid, count: 3, column: 4, row: 2 } }])
  assert.equal(outcomes[0].ok, true)
  const tokens = cave.tokens.contents
  assert.deepEqual(
    tokens.map((t) => [t.x, t.y]),
    [
      [600, 300],
      [700, 300],
      [800, 300],
    ],
  )
  assert.ok(tokens.every((t) => t.actorId === orc.id && stampOf(t).turnId === STAMP.turnId))
  assert.deepEqual(replies()[0].flags[MODULE_ID].changes, ['Placed 3 Orc tokens on Goblin Cave'])
  assert.deepEqual(replies()[0].flags[MODULE_ID].undo, tokens.map((t) => ({ op: 'delete', uuid: t.uuid, change: 0 })))
})

test('a placement past the scene’s edge, or of an actor not in the world, changes nothing and says why', async () => {
  const orc = stand.addWorldDoc('Actor', { name: 'Orc', type: 'npc' })
  const { outcomes } = await turnWith([
    { name: 'place_tokens', input: { actorUuid: orc.uuid, count: 3, column: 18, row: 0 } },
    { name: 'place_tokens', input: { actorUuid: goblin.uuid, count: 1, column: 0, row: 0 } },
  ])
  assert.deepEqual(outcomes.map((o) => o.ok), [false, false])
  assert.match(outcomes[0].content, /past the scene's edge: it is 20 columns by 10 rows/)
  assert.match(outcomes[1].content, /^No actor in the world/)
  assert.equal(cave.tokens.size, 0)
  assert.equal(replies()[0].flags[MODULE_ID].undo.length, 0)
  assert.ok(!replies()[0].content.includes('/undo'))
})

test('the grid, a light and a note go on the GM’s scene, and /undo puts the scene back as it was', async () => {
  const notes = stand.addWorldDoc('JournalEntry', { name: 'Camp notes' })
  const { outcomes } = await turnWith([
    { name: 'set_scene_grid', input: { type: 'hex-columns', size: 140, distance: 10, units: 'm' } },
    { name: 'add_scene_light', input: { column: 2, row: 3, bright: 20, dim: 40, color: '#ffaa33' } },
    { name: 'add_scene_note', input: { column: 1, row: 1, label: 'Camp', journalUuid: notes.uuid } },
  ])
  assert.ok(outcomes.every((o) => o.ok))
  assert.deepEqual(cave.grid, { type: 4, size: 140, distance: 10, units: 'm' })
  assert.deepEqual(stampOf(cave), STAMP)
  const [light] = cave.lights.contents
  assert.deepEqual([light.x, light.y, light.config], [200 + 2.5 * 140, 100 + 3.5 * 140, { bright: 20, dim: 40, color: '#ffaa33' }])
  const [note] = cave.notes.contents
  assert.deepEqual([note.text, note.entryId], ['Camp', notes.id])
  const said = ["Set Goblin Cave's grid to hex columns, 10 m, 140 px", 'Added a light to Goblin Cave', 'Pinned the note Camp to Goblin Cave']
  assert.deepEqual(replies()[0].flags[MODULE_ID].changes, said)

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [said, []])
  assert.equal(replies().at(-1).content.split('</p>')[0], `<p>${said.map((s) => `Undone: ${s.replace("'", '&#39;')}`).join('<br>')}`)
  assert.deepEqual(cave.grid, { type: 1, size: 100, distance: 5, units: 'ft' })
  assert.equal(stampOf(cave), null)
  assert.equal(cave.lights.size + cave.notes.size, 0)
})

test('/undo leaves what a later turn changed, or someone removed, as it is', async () => {
  const orc = stand.addWorldDoc('Actor', { name: 'Orc', type: 'npc' })
  await turnWith([
    { name: 'set_scene_grid', input: { size: 140 } },
    { name: 'place_tokens', input: { actorUuid: orc.uuid, count: 2, column: 0, row: 0 } },
  ])
  await turnWith([{ name: 'set_scene_grid', input: { size: 200 } }], { stamp: LATER })
  await undoLastTurn(UNDO, { inPage })
  assert.equal(cave.grid.size, 140, 'the later turn is undone first')

  await cave.update({ [`flags.${MODULE_ID}.persona`]: LATER })
  await cave.tokens.contents[0].delete()
  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [['Placed 2 Orc tokens on Goblin Cave'], ["Set Goblin Cave's grid to 140 px"]])
  assert.match(replies().at(-1).content, /^<p>Undone: Placed 2 Orc tokens on Goblin Cave<br>Left as it is: Set Goblin Cave&#39;s grid to 140 px<\/p>/)
  assert.equal(cave.grid.size, 140)
  assert.equal(cave.tokens.size, 0)

  const second = await turnWith([{ name: 'place_tokens', input: { actorUuid: orc.uuid, count: 1, column: 0, row: 0 } }])
  assert.equal(second.outcomes[0].ok, true)
  await cave.tokens.contents[0].delete()
  assert.deepEqual(await undoLastTurn(UNDO, { inPage }), { found: true, turnId: STAMP.turnId, undone: [], left: ['Placed 1 Orc token on Goblin Cave'] })
})

test('/undo reads only the persona’s own replies, and puts back only the grid and stamp', async () => {
  await turnWith([{ name: 'set_scene_grid', input: { size: 140 } }])
  const reply = replies()[0]
  reply.flags[MODULE_ID].undo[0].before['name'] = 'Renamed by a forged step'
  const forged = { flags: { [MODULE_ID]: { persona: STAMP, undo: [{ op: 'delete', uuid: cave.uuid }], undone: false } }, author: stand.world.users.get(GM) }
  stand.world.messages.set('ForgedByAnother0', { ...forged, id: 'ForgedByAnother0', timestamp: Date.now() + 1e6, update: async () => {} })

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual(undone.undone, ["Set Goblin Cave's grid to 140 px"])
  assert.ok(stand.world.scenes.get(cave.id), 'the forged step deleted nothing')
  assert.equal(cave.name, 'Goblin Cave')
  assert.equal(cave.grid.size, 100)
})

test('a name holding markup reads as text in the reply and in the undo answer', async () => {
  await turnWith([{ name: 'add_scene_note', input: { column: 1, row: 1, label: '<img src=x onerror=alert(1)>' } }])
  const line = 'Pinned the note &lt;img src=x onerror=alert(1)&gt; to Goblin Cave'
  assert.ok(replies()[0].content.includes(`<li>${line}</li>`))
  await undoLastTurn(UNDO, { inPage })
  assert.ok(replies().at(-1).content.startsWith(`<p>Undone: ${line}</p>`))
  assert.ok(replies().every((m) => !m.content.includes('<img')))
})
