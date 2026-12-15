/**
 * Tests for a GM's tools for a fight (combat.mjs), run as a whispered turn runs them (persona-turn.mjs) against the
 * Foundry stand-in: "take the goblins" hands the persona those combatants by their flag, never a player's character; the
 * fight is described with each player's character by its name and its player's screen name; `/undo` hands them back.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { MODULE_ID } from '../persona-chat.mjs'
import { runPersonaTurn, undoLastTurn } from '../persona-turn.mjs'
import { inPage, standInWorld } from '../foundry-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const STAMP = { personaId: 'persona-1', turnId: '6f1c2a54-3a8e-4c1b-9d2e-0b7a5c4d3e21' }
const WHISPER = { messageId: 'AbCdEfGh12345678', authorId: GM, authorRole: 4, content: 'Take the goblins.' }
const UNDO = { ...WHISPER, messageId: 'UndoMessage00001', content: '/undo' }

let stand
let sent
let combat
let goblins
let paladin

async function turnWith(calls) {
  sent = []
  const answers = [
    { status: 200, data: { ...STAMP, calls: calls.map((c, i) => ({ id: `toolu_${i}`, ...c })) } },
    { status: 200, data: { ...STAMP, replyHtml: '<p>Done.</p>' } },
  ]
  const courier = async (path, body) => {
    sent.push({ path, body })
    return answers.shift()
  }
  await runPersonaTurn(WHISPER, { courier, inPage })
  return sent[1].body.outcomes
}
const runBy = (c) => c.flags[MODULE_ID]?.assignedTo ?? null

beforeEach(async () => {
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  stand.addUser({ id: 'PlayerUser000001', name: 'Pat', role: 1 })
  const goblin = stand.addWorldDoc('Actor', { name: 'Goblin', type: 'npc' })
  const ownership = { default: 0, PlayerUser000001: 3 }
  const hero = stand.addWorldDoc('Actor', { name: 'Sir Reginald', type: 'character', hasPlayerOwner: true, ownership })
  const cave = stand.addScene({ name: 'Goblin Cave', active: true })
  const tokens = await cave.createEmbeddedDocuments('Token', [
    { name: 'Goblin', actorId: goblin.id, x: 600, y: 300 },
    { name: 'Goblin', actorId: goblin.id, x: 700, y: 300 },
    { name: 'Sir Reginald', actorId: hero.id, x: 800, y: 300 },
  ])
  combat = stand.addCombat({ scene: cave, entries: tokens.map((t, i) => ({ tokenId: t.id, initiative: 10 - i })) })
  ;[goblins, paladin] = [combat.turns.slice(0, 2), combat.turns[2]]
  stand.world.users.get(GM).viewedScene = cave.id
  stand.install({ selfId: SELF })
})
afterEach(() => stand.uninstall())

test('describes the fight, each player’s character with its player, and who runs each combatant', async () => {
  await goblins[0].update({ [`flags.${MODULE_ID}.assignedTo`]: SELF })
  const [described] = await turnWith([{ name: 'describe_combat', input: {} }])
  assert.equal(described.ok, true)
  const lines = described.content.split('\n')
  assert.equal(lines[0], 'Fight on "Goblin Cave": round 1, Goblin’s turn.')
  assert.equal(lines[1], `- Goblin [combatant ${goblins[0].id}]: at column 4, row 2, initiative 10, you run it`)
  assert.equal(lines[3], `- Sir Reginald [combatant ${paladin.id}]: Pat’s character, at column 6, row 2, initiative 8`)
})

test('“take the goblins” hands the persona those combatants, never a player’s character, and /undo hands them back', async () => {
  const ids = [...goblins.map((g) => g.id), paladin.id, 'NoSuchCombatant1']
  const [taken] = await turnWith([{ name: 'assign_combatants', input: { combatantIds: ids, take: true } }])
  assert.equal(taken.ok, true)
  const said = ['You now run: Goblin, Goblin.', 'Not taken: 1 player’s character(s), which their players run.', 'No combatant has the id NoSuchCombatant1.']
  assert.equal(taken.content, said.join(' '))
  assert.deepEqual(goblins.map(runBy), [SELF, SELF])
  assert.equal(runBy(paladin), null)
  const card = stand.world.messages.contents.at(-1)
  assert.ok(card.content.includes('<li>I now run Goblin, Goblin on their turns</li>'))

  const [again] = await turnWith([{ name: 'assign_combatants', input: { combatantIds: [goblins[0].id], take: true } }])
  assert.deepEqual([again.ok, again.content], [false, 'Already so: Goblin.'])

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [['I now run Goblin, Goblin on their turns'], []])
  assert.deepEqual(goblins.map(runBy), [null, null])
  assert.ok(stand.world.messages.contents.at(-1).content.startsWith('<p>Undone: I now run Goblin, Goblin on their turns</p>'))
})

test('gives combatants back to the GM, and /undo leaves one a GM handed on since', async () => {
  for (const g of goblins) await g.update({ [`flags.${MODULE_ID}.assignedTo`]: SELF })
  const [given] = await turnWith([{ name: 'assign_combatants', input: { combatantIds: goblins.map((g) => g.id), take: false } }])
  assert.equal(given.content, 'The GM runs again: Goblin, Goblin.')
  assert.deepEqual(goblins.map(runBy), [null, null])

  await goblins[1].update({ [`flags.${MODULE_ID}.assignedTo`]: 'zzzzfedcba987654' })
  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [['The GM runs Goblin, Goblin again'], []])
  assert.deepEqual(goblins.map(runBy), [SELF, 'zzzzfedcba987654'])
})

test('a hand-over the world refuses for one combatant keeps the others, and /undo hands those back', async () => {
  goblins[0].update = async () => {
    throw new Error('A module broke the update')
  }
  const ids = goblins.map((g) => g.id)
  const [taken] = await turnWith([{ name: 'assign_combatants', input: { combatantIds: ids, take: true } }])
  assert.deepEqual([taken.ok, taken.content], [true, 'You now run: Goblin. The world refused it for: Goblin.'])
  assert.deepEqual(goblins.map(runBy), [null, SELF])

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [['I now run Goblin on their turns'], []])
  assert.deepEqual(goblins.map(runBy), [null, null])
})
