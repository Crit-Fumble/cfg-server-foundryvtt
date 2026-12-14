/**
 * Tests for the generic tools (generic.mjs), on a combatant in a world whose game system has no adapter of its own, run
 * as a combat turn runs them (persona-combat.mjs) against the Foundry stand-in: the model reads the sheet's dice formulas
 * and the speed its system defines; a roll's total, and only a roll of the turn, comes off a token's hit points; `/undo`
 * puts them back and deletes the roll. A system that defines no speed has the persona ask the GMs, and hold the turn.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { MODULE_ID } from '../persona-chat.mjs'
import { combatRunner, runCombatTurn } from '../persona-combat.mjs'
import { undoLastTurn } from '../persona-turn.mjs'
import { inPage, standInWorld } from '../foundry-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const STAMP = { personaId: 'persona-1', turnId: '6f1c2a54-3a8e-4c1b-9d2e-0b7a5c4d3e21' }
const SYSTEM = { id: 'homebrew', primaryTokenAttribute: 'attributes.hp' }

let stand
let sent
let combat
let hero
let ogre
let field

const ok = (data) => ({ status: 200, data: { ...STAMP, ...data } })
const call = (name, input, id = `toolu_${name}`) => ({ id, name, input })
async function take(...answers) {
  const courier = async (path, body) => {
    sent.push({ path, body })
    return answers.shift() ?? { status: null, data: null }
  }
  const cue = { combatId: combat.id, combatantId: combat.combatant.id, round: 1, turn: 0 }
  return runCombatTurn(cue, { courier, inPage }, { selfId: SELF })
}

beforeEach(async () => {
  sent = []
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  ogre = stand.addWorldDoc('Actor', {
    name: 'Ogre',
    type: 'npc',
    system: { attributes: { hp: { value: 30, max: 30 }, speed: { value: 40, fly: { value: 60 } } } },
    items: [{ name: 'Club', type: 'weapon', system: { damage: '2d6+4', notes: 'A tree trunk', attack: '1d20+6' } }],
  })
  const knight = stand.addWorldDoc('Actor', {
    name: 'Dame Ilse',
    type: 'character',
    hasPlayerOwner: true,
    system: { attributes: { hp: { value: 12, max: 12 } } },
  })
  field = stand.addScene({ name: 'Field', active: true })
  const [ogreToken, knightToken] = await field.createEmbeddedDocuments('Token', [
    { name: 'Ogre', actorId: ogre.id, disposition: -1, x: 600, y: 300 },
    { name: 'Dame Ilse', actorId: knight.id, disposition: 1, x: 700, y: 300 },
  ])
  hero = knightToken
  combat = stand.addCombat({
    scene: field,
    entries: [
      { tokenId: ogreToken.id, initiative: 9, flags: { [MODULE_ID]: { assignedTo: SELF } } },
      { tokenId: knightToken.id, initiative: 3 },
    ],
  })
  stand.install({ selfId: SELF, system: SYSTEM })
  stand.drawCanvas(field)
})
afterEach(() => stand.uninstall())

test('reads the sheet’s dice formulas and the speed its system defines, rolls them, and applies no roll of another turn', async () => {
  stand.world.dice.push(18, 11)
  const rolls = [call('roll', { formula: '1d20+6', label: 'Club attack' }), call('roll', { formula: '2d6+4', label: 'Club damage' }, 'toolu_damage')]
  await take(ok({ calls: rolls }), ok({ replyHtml: '<p>Two rolls.</p>' }))
  const { state, systemId } = sent[0].body
  assert.equal(systemId, 'homebrew')
  assert.equal(state.self.speed, 40, 'its walking speed, not its flying one')
  const club = { itemId: state.self.actions[0].itemId, name: 'Club', kind: 'weapon', activation: null, summary: 'damage 2d6+4, attack 1d20+6' }
  assert.deepEqual(state.self.actions, [club])
  assert.equal(state.self.ac, null)
  assert.deepEqual(state.tokens.map((x) => [x.pc, x.name, x.player, x.hp]), [[true, 'Dame Ilse', null, 'unhurt']], 'no player owns her here')

  const [attack, damage] = sent[1].body.outcomes
  assert.match(attack.content, /^Club attack: 18 \(1d20\+6\)\. Roll id \w{16}\.$/)
  const rollId = damage.content.match(/Roll id (\w{16})/)[1]

  sent = []
  const applies = [call('apply_damage', { tokenId: hero.id, rollId: 'NotARollOfMine01' }), call('apply_damage', { tokenId: hero.id, rollId }, 'toolu_earlier')]
  await take(ok({ calls: applies }), ok({ replyHtml: '<p>The ogre missed.</p>' }))
  for (const refused of sent[1].body.outcomes) assert.deepEqual([refused.ok, refused.content], [false, 'That is not the id of a roll made this turn.'])
  assert.equal(hero.actor.system.attributes.hp.value, 12)
})

test('takes a roll of the turn off a token’s hit points, down to 0, and /undo puts them back and deletes the roll', async () => {
  stand.world.dice.push(15)
  const apply = (rollId) => call('apply_damage', { tokenId: hero.id, rollId }, 'toolu_apply')
  let rollId = null
  const courier = async (path, body) => {
    sent.push({ path, body })
    if (path === 'combat-turns') return ok({ calls: [call('roll', { formula: '2d6+4', label: 'Club damage' })] })
    if (!rollId) {
      rollId = body.outcomes[0].content.match(/Roll id (\w{16})/)[1]
      return ok({ calls: [apply(rollId), { ...apply(rollId), id: 'toolu_twice' }] })
    }
    return ok({ replyHtml: '<p>Crushed.</p>' })
  }
  await runCombatTurn({ combatId: combat.id, combatantId: combat.combatant.id }, { courier, inPage }, { selfId: SELF })
  const [applied, twice] = sent[2].body.outcomes
  assert.deepEqual([applied.ok, applied.content], [true, 'Dame Ilse took 15 damage.'])
  assert.equal(twice.ok, false, 'a roll comes off once')
  assert.equal(hero.actor.system.attributes.hp.value, 0)

  const undone = await undoLastTurn({ messageId: 'UndoMessage00001', authorId: GM, authorRole: 4, content: '/undo' }, { inPage })
  const said = ['Ogre rolled Club damage: 15 (2d6+4)', 'Ogre dealt 15 damage to Dame Ilse, leaving 0 hit points']
  assert.deepEqual([undone.undone, undone.left], [said, []])
  assert.equal(hero.actor.system.attributes.hp.value, 12)
  assert.equal(stand.world.messages.contents.filter((m) => m.flavor === 'Club damage').length, 0)
})

test('with no speed in its system, asks the GMs how far it moves, holds the turn for an answer, and keeps it for the fight', async () => {
  await ogre.update({ 'system.attributes.speed': null })
  const answers = [
    ok({ calls: [call('move', { column: 13, row: 2 }), call('move', { column: 12, row: 2 }, 'toolu_within')] }),
    ok({ replyHtml: '<p>The ogre lumbers on.</p>' }),
    ok({ replyHtml: '<p>The ogre waits.</p>' }),
  ]
  const courier = async (path, body) => {
    sent.push({ path, body })
    return answers.shift() ?? { status: null, data: null }
  }
  const runner = combatRunner({ courier, inPage }, { selfId: SELF, gmPresent: async () => true })
  const cue = { combatId: combat.id, combatantId: combat.combatant.id, round: 1, turn: 0 }
  const messages = () => stand.world.messages.contents

  assert.equal((await runner.take(cue)).verdict, 'asked')
  assert.equal(sent.length, 0, 'the turn waits for a GM')
  assert.ok(messages().at(-1).content.startsWith('<p>How far can Ogre move this turn? Whisper me a number of squares, such as 6, or of ft'))
  assert.deepEqual(messages().at(-1).whisper, [GM])
  assert.equal(await runner.answer({ authorId: GM, content: 'Take the goblins.' }), null, 'an ordinary whisper goes to core')

  const answered = await runner.answer({ authorId: GM, content: '8 squares' })
  assert.equal(answered.turn.posted, true)
  assert.ok(messages().some((m) => m.content.startsWith('<p>Ogre moves up to 8 squares (40 ft) a turn for the rest of this fight.</p>')))
  assert.equal(sent[0].body.state.self.speed, 40)
  assert.deepEqual(
    sent[1].body.outcomes.map((o) => o.content),
    ['That is 45 ft away, and it has 40 ft of movement left this turn.', 'Moved 40 ft; 0 ft of movement left this turn.'],
  )
  assert.ok(messages().at(-1).content.includes('<li>Ogre moved 8 squares to column 12, row 2</li>'), 'nothing named lies near where it ended')
  assert.equal(await runner.answer({ authorId: GM, content: '6' }), null, 'no question is waiting')

  combat.round = 2
  assert.equal((await runner.take({ ...cue, round: 2 })).posted, true)
  assert.equal(sent.at(-1).body.state.self.speed, 40, 'the answer holds for the rest of the fight')

  const ogreEntry = { tokenId: combat.combatant.tokenId, initiative: 9, flags: { [MODULE_ID]: { assignedTo: SELF } } }
  const rematch = stand.addCombat({ scene: field, entries: [ogreEntry, { tokenId: hero.id, initiative: 3 }] })
  const asked = await runner.take({ combatId: rematch.id, combatantId: rematch.combatant.id, round: 1, turn: 0 })
  assert.equal(asked.verdict, 'asked', 'another fight asks again')
  assert.equal(sent.length, 3)
})
