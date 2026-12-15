/**
 * Tests for the turn of a combatant a GM handed the persona (persona-combat.mjs), on a dnd5e goblin in a stand-in world
 * (foundry-stand-in.test-helper.mjs, persona-combat/dnd5e-stand-in.test-helper.mjs), with core's courier a script of
 * answers: what the model is sent of the fight, the turn played through the system's own rolls and damage, what the GMs
 * are told, `/undo` putting the world back, and when the persona holds or takes no turn.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { AI_LABEL, MODULE_ID, escapeHtml } from './persona-chat.mjs'
import { combatRunner, forwardCombatTurnsInPage, holdText, runCombatTurn, toolsFor } from './persona-combat.mjs'
import { undoLastTurn } from './persona-turn.mjs'
import { inPage, standInWorld } from './foundry-stand-in.test-helper.mjs'
import { giveActivities, giveApplyDamage } from './persona-combat/dnd5e-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const PLAYER = 'PlayerUser000001'
const OTHER_PLAYER = 'PlayerUser000002'
const STAMP = { personaId: 'persona-1', turnId: '6f1c2a54-3a8e-4c1b-9d2e-0b7a5c4d3e21' }
const UNDO = { messageId: 'UndoMessage00001', authorId: GM, authorRole: 4, content: '/undo' }
/** A wall that blocks two of the lines from the goblin to the wizard's square, not the one to its center. */
const WALL = [
  { x: 1000, y: 300 },
  { x: 1000, y: 345 },
]

let stand
let sent
let script
let cave
let combat
const t = {}

const at = (column, row) => ({ x: 200 + column * 100, y: 100 + row * 100 })
const ok = (data) => ({ status: 200, data: { ...STAMP, ...data } })
/** A courier that answers each POST with the next of `answers`, and records what it was sent. */
const courierOf = (...answers) => async (path, body) => {
  sent.push({ path, body })
  return answers.shift() ?? { status: null, data: null }
}
const call = (name, input, id = `toolu_${name}`) => ({ id, name, input })
const cue = () => ({ combatId: combat.id, combatantId: combat.combatant.id, round: combat.round, turn: combat.turn })
const take = (...answers) => runCombatTurn(cue(), { courier: courierOf(...answers), inPage }, { selfId: SELF })
const messages = () => stand.world.messages.contents

beforeEach(async () => {
  sent = []
  script = { attacks: [], damages: [] }
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  stand.addUser({ id: PLAYER, name: 'Pat', role: 1 })
  stand.addUser({ id: OTHER_PLAYER, name: 'Sam', role: 1 })
  const hp = (value, max) => ({ attributes: { hp: { value, max }, ac: { value: 15 }, movement: { walk: 30, units: 'ft' } } })
  const goblin = stand.addWorldDoc('Actor', {
    name: 'Goblin',
    type: 'npc',
    system: hp(7, 7),
    items: [
      { name: 'Scimitar', type: 'weapon', system: { range: { reach: 5, units: 'ft' } } },
      { name: 'Fire Bolt', type: 'spell', system: { level: 0, uses: { max: 1, spent: 0 } } },
      { name: 'Healing Word', type: 'spell', system: { level: 1 } },
      { name: 'Fire Breath', type: 'feat', system: {} },
    ],
  })
  const [scimitar, bolt, healing, breath] = goblin.items.contents
  const slash = [{ formula: '1d6 + 2', damageType: 'slashing' }]
  giveActivities(scimitar, [{ id: 'ScimitarAttack01', name: 'Attack', type: 'attack', toHit: '+4', damage: slash }], script)
  giveActivities(bolt, [{ id: 'FireBoltAttack01', type: 'attack', toHit: '+4', damage: [{ formula: '1d10', damageType: 'fire' }] }], script)
  giveActivities(healing, [{ id: 'HealingWordHeal1', type: 'heal', activation: 'bonus', damage: [{ formula: '1d4 + 2', damageType: 'healing' }] }], script)
  const save = { dc: { value: 11 }, ability: ['dex'] }
  giveActivities(breath, [{ id: 'FireBreathSave01', type: 'save', save, damage: [{ formula: '2d6', damageType: 'fire' }] }], script)
  const boss = stand.addWorldDoc('Actor', { name: 'Goblin Boss', type: 'npc', system: hp(21, 21) })
  const paladin = stand.addWorldDoc('Actor', {
    name: 'Sir Reginald',
    type: 'character',
    hasPlayerOwner: true,
    ownership: { default: 0, [GM]: 3, [PLAYER]: 3 },
    system: { attributes: { hp: { value: 10, max: 20 }, ac: { value: 18 } } },
  })
  const wizard = stand.addWorldDoc('Actor', {
    name: 'Mirabel',
    type: 'character',
    hasPlayerOwner: true,
    ownership: { default: 2, [OTHER_PLAYER]: 3 },
    statuses: ['prone'],
    system: { attributes: { hp: { value: 8, max: 9, temp: 2 }, ac: { value: 12 } } },
  })
  const lurker = stand.addWorldDoc('Actor', { name: 'Lurker', type: 'npc', system: hp(5, 5) })
  for (const actor of [goblin, boss, paladin, wizard, lurker]) giveApplyDamage(actor)

  cave = stand.addScene({ name: 'Goblin Cave', active: true })
  const tokens = await cave.createEmbeddedDocuments('Token', [
    { name: 'Goblin', actorId: goblin.id, disposition: -1, ...at(4, 2) },
    { name: 'Sir Reginald', actorId: paladin.id, disposition: 1, ...at(6, 2) },
    { name: 'Goblin Boss', actorId: boss.id, disposition: -1, ...at(4, 5) },
    { name: 'Mirabel', actorId: wizard.id, disposition: 1, ...at(10, 2) },
    { name: 'Lurker', actorId: lurker.id, disposition: -1, hidden: true, ...at(5, 5) },
  ])
  ;[t.goblin, t.paladin, t.boss, t.wizard, t.lurker] = tokens
  combat = stand.addCombat({
    scene: cave,
    entries: [
      { tokenId: t.goblin.id, initiative: 15, flags: { [MODULE_ID]: { assignedTo: SELF } } },
      { tokenId: t.paladin.id, initiative: 12 },
      { tokenId: t.wizard.id, initiative: 10 },
      { tokenId: t.boss.id, initiative: 8, flags: { [MODULE_ID]: { assignedTo: SELF } } },
    ],
  })
  stand.install({ selfId: SELF })
  stand.drawCanvas(cave, [[WALL[0], WALL[1]]])
})
afterEach(() => stand.uninstall())

test('sends core the goblin’s sheet and the fight around it, each player’s character by its name, player and owners alone', async () => {
  await take(ok({ replyHtml: '<p>It waits.</p>' }))
  const [{ path, body }] = sent
  assert.equal(path, 'combat-turns')
  assert.equal(body.systemId, 'dnd5e')
  assert.equal(body.combatantId, combat.combatant.id)
  const { self, tokens, ...fight } = body.state
  assert.deepEqual(fight, { round: 1, units: 'ft', squareDistance: 5, walls: true })
  assert.deepEqual(
    { ...self, actions: self.actions.map((a) => [a.name, a.kind, a.activation, a.summary]) },
    {
      tokenId: t.goblin.id,
      name: 'Goblin',
      square: { column: 4, row: 2 },
      hp: { value: 7, max: 7 },
      ac: 15,
      speed: 30,
      conditions: [],
      resources: [],
      actions: [
        ['Scimitar', 'weapon', 'action', '+4 to hit, reach 5 ft, 1d6 + 2 slashing'],
        ['Fire Bolt', 'spell', 'action', '+4 to hit, 1d10 fire, cantrip, 1 of 1 uses left'],
        ['Healing Word', 'spell', 'bonus', '1d4 + 2 healing, level 1 spell'],
        ['Fire Breath', 'feat', 'action', 'DC 11 DEX save, 2d6 fire'],
      ],
    },
  )
  assert.deepEqual(
    tokens.map((x) => [x.name, x.player, x.side, x.distance, x.cover, x.hp, x.ac, x.conditions]),
    [
      ['Sir Reginald', 'Pat', 'enemy', 10, 'none', 'bloodied', 18, []],
      ['Goblin Boss', undefined, 'ally', 15, 'none', 'unhurt', 15, []],
      ['Mirabel', 'Sam', 'enemy', 30, 'partial', 'hurt', 12, ['prone']],
    ],
  )
  const pcFields = ['ac', 'conditions', 'cover', 'defeated', 'distance', 'hp', 'name', 'owners', 'pc', 'player', 'side', 'square', 'tokenId']
  for (const pc of tokens.filter((x) => x.pc)) assert.deepEqual(Object.keys(pc).sort(), pcFields, 'nothing else of a player’s sheet')
  assert.deepEqual(
    tokens.filter((x) => x.pc).map((x) => [x.name, x.owners]),
    [
      ['Sir Reginald', [PLAYER]],
      ['Mirabel', [OTHER_PLAYER]],
    ],
  )
  const { players, users } = body.table
  assert.deepEqual(
    players.map((p) => [p.names, p.owners]),
    [
      [['Sir Reginald'], [PLAYER]],
      [['Mirabel'], [OTHER_PLAYER]],
    ],
    'the world’s player characters, so core can keep out what their players have not let personas read',
  )
  assert.deepEqual(users.map((u) => u.id).sort(), [OTHER_PLAYER, PLAYER].sort())
  assert.ok(!JSON.stringify(body).includes('Lurker'), 'a hidden token reached core')
})

test('plays the goblin’s turn through the system’s rolls, tells the GMs what it did, and /undo puts the world back', async () => {
  script.attacks.push({ total: 19 })
  script.damages.push({ total: 6, formula: '1d6 + 2' })
  const scimitar = t.goblin.actor.items.contents[0]
  const turn = await take(
    ok({ calls: [call('move', { column: 5, row: 2 }), call('target', { tokenIds: [t.paladin.id] }), call('use_item', { itemId: scimitar.id })] }),
    ok({ calls: [call('say', { text: 'Die, tin can!' }), call('end_turn', {})] }),
    ok({ replyHtml: '<p>The goblin closed in on Sir Reginald and cut it.</p>' }),
  )
  assert.deepEqual(turn, { verdict: 'ok', status: 200, hold: false, posted: true })

  const outcomes = [...sent[1].body.outcomes, ...sent[2].body.outcomes]
  assert.deepEqual(
    outcomes.map((o) => [o.id, o.ok, o.content]),
    [
      ['toolu_move', true, 'Moved 5 ft; 25 ft of movement left this turn.'],
      ['toolu_target', true, 'Marked Sir Reginald (Pat).'],
      ['toolu_use_item', true, 'Used Scimitar. Attack roll 19 against Sir Reginald (Pat) at AC 18: a hit. Damage 6 (1d6 + 2): Sir Reginald (Pat) took 6.'],
      ['toolu_say', true, 'Said.'],
      ['toolu_end_turn', true, 'Turn ended.'],
    ],
  )
  assert.deepEqual({ x: t.goblin.x, y: t.goblin.y }, at(5, 2))
  assert.deepEqual(stand.world.targets, [t.paladin.id])
  assert.equal(t.paladin.actor.system.attributes.hp.value, 4, 'the system applied the hit’s damage')
  assert.equal(combat.turn, 1)

  const said = messages().find((m) => m.speaker?.alias === 'Goblin' && m.content.includes('Die, tin can!'))
  assert.ok(said.content.includes(escapeHtml(AI_LABEL)))
  assert.equal(said.whisper, undefined, 'the line is said to the whole table')
  const rolled = messages().filter((m) => ['Scimitar card', 'attack roll', 'damage roll'].includes(m.content))
  assert.equal(rolled.length, 3)
  assert.ok(rolled.every((m) => m.flags[MODULE_ID].persona.turnId === STAMP.turnId), 'every card the use posted carries the turn’s stamp')

  const summary = messages().at(-1)
  assert.deepEqual(summary.whisper, [GM])
  assert.ok(summary.content.startsWith('<p>The goblin closed in on Sir Reginald and cut it.</p>'))
  const sentences = [
    'Goblin moved 1 square toward Sir Reginald (Pat)',
    'Goblin attacked Sir Reginald (Pat) with its Scimitar: hit, 6 slashing damage',
    'Goblin said “Die, tin can!”',
    'Goblin ended its turn',
  ]
  assert.ok(summary.content.includes(`<ul>${sentences.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>`), summary.content)
  assert.ok(!/StandIn\d|toolu_/.test(summary.content), 'no id reaches the GMs')
  assert.ok(summary.content.includes('/undo') && summary.content.includes(escapeHtml(AI_LABEL)))

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual(undone, { found: true, turnId: STAMP.turnId, undone: sentences, left: [] })
  assert.ok(messages().at(-1).content.startsWith(`<p>${sentences.map((s) => `Undone: ${escapeHtml(s)}`).join('<br>')}</p>`))
  assert.equal(t.paladin.actor.system.attributes.hp.value, 10, 'the player’s character has its hit points back')
  assert.deepEqual({ x: t.goblin.x, y: t.goblin.y }, at(4, 2))
  assert.equal(combat.turn, 0)
  assert.ok(!messages().includes(said) && rolled.every((m) => !messages().includes(m)))
  assert.equal(summary.flags[MODULE_ID].undone, true)
})

test('/undo gives back a use the item spent, and leaves what changed since as it is', async () => {
  script.attacks.push({ total: 3, isFumble: true }, { total: 12 })
  const bolt = t.goblin.actor.items.contents[1]
  const use = call('use_item', { itemId: bolt.id, activityId: 'FireBoltAttack01' })
  const calls = [call('move', { column: 3, row: 2 }), call('target', { tokenIds: [t.wizard.id] }), use, { ...use, id: 'toolu_again' }]
  await take(ok({ calls }), ok({ replyHtml: '<p>It missed.</p>' }))
  const [, , used, again] = sent[1].body.outcomes
  assert.equal(used.content, 'Used Fire Bolt. Attack roll 3 (a natural 1) against Mirabel (Sam) at AC 12: a miss.')
  assert.equal(again.ok, false)
  assert.match(again.content, /no uses, slots or ammunition left/)
  assert.equal(bolt.system.uses.spent, 1)

  await t.goblin.update({ x: at(0, 0).x })
  const undone = await undoLastTurn(UNDO, { inPage })
  const [shot, moved] = ['Goblin cast Fire Bolt at Mirabel (Sam): miss', 'Goblin moved 1 square toward Sir Reginald (Pat)']
  assert.deepEqual([undone.undone, undone.left], [[shot], [moved]])
  assert.ok(messages().at(-1).content.startsWith(`<p>Undone: ${shot}<br>Left as it is: ${moved}</p>`), messages().at(-1).content)
  assert.equal(bolt.system.uses.spent, 0)
  assert.equal(t.goblin.x, at(0, 0).x, 'the GM’s move since is left as it is')
})

test('applies an attack’s damage to each target hit and healing to each marked one, leaves a save’s to the GM; /undo restores', async () => {
  await t.boss.actor.update({ 'system.attributes.hp.value': 10 })
  script.attacks.push({ total: 15 })
  script.damages.push({ total: 6, formula: '1d6 + 2' }, { total: 5, formula: '1d4 + 2' }, { total: 7, formula: '2d6' })
  const [scimitar, , healing, breath] = t.goblin.actor.items.contents.map((i) => i.id)
  const calls = [
    call('target', { tokenIds: [t.paladin.id, t.wizard.id, t.wizard.id] }),
    call('use_item', { itemId: scimitar }, 'toolu_attack'),
    call('target', { tokenIds: [t.boss.id] }, 'toolu_target_boss'),
    call('use_item', { itemId: healing }, 'toolu_heal'),
    call('target', { tokenIds: [t.paladin.id] }, 'toolu_target_paladin'),
    call('use_item', { itemId: breath }, 'toolu_breath'),
  ]
  await take(ok({ calls }), ok({ replyHtml: '<p>Done.</p>' }))
  const said = Object.fromEntries(sent[1].body.outcomes.map((o) => [o.id, o.content]))
  const attack =
    'Used Scimitar. Attack roll 15 against Sir Reginald (Pat) at AC 18: a miss; Mirabel (Sam) at AC 12: a hit. Damage 6 (1d6 + 2): Mirabel (Sam) took 6.'
  assert.equal(said.toolu_attack, attack)
  assert.equal(said.toolu_heal, 'Used Healing Word. Healing 5 (1d4 + 2): Goblin Boss regained 5.')
  assert.equal(
    said.toolu_breath,
    'Used Fire Breath. A DC 11 DEX save for the targets, from the chat card. Damage 7 (2d6), on the chat card for the GM to apply once the targets have saved.',
  )
  const hp = (token) => ({ ...token.actor.system.attributes.hp })
  assert.deepEqual(hp(t.wizard), { value: 4, max: 9, temp: 0 }, 'temporary hit points went first')
  assert.equal(hp(t.boss).value, 15)
  assert.equal(hp(t.paladin).value, 10, 'a miss and a save’s damage take nothing')
  const told = [
    'Goblin attacked Sir Reginald (Pat) with its Scimitar: miss',
    'Goblin attacked Mirabel (Sam) with its Scimitar: hit, 6 slashing damage',
    'Goblin cast Healing Word on Goblin Boss: regained 5 hit points',
    'Goblin used Fire Breath on Sir Reginald (Pat): DC 11 DEX save, 7 fire damage for the GM to apply',
  ]
  assert.ok(messages().at(-1).content.includes(`<ul>${told.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>`))

  await t.wizard.actor.update({ 'system.attributes.hp.value': 1 })
  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [[told[0], told[2], told[3]], [told[1]]])
  const answer = `${[told[0], told[2], told[3]].map((s) => `Undone: ${s}`).join('<br>')}<br>Left as it is: ${told[1]}`
  assert.ok(messages().at(-1).content.startsWith(`<p>${answer}</p>`))
  assert.equal(hp(t.boss).value, 10, 'the healing is undone')
  assert.deepEqual(hp(t.wizard), { value: 1, max: 9, temp: 0 }, 'the GM’s change since is left as it is')
})

test('an item use that fails partway tells the GMs what it did, and /undo puts that back', async () => {
  script.attacks.push({ total: 15 })
  const bolt = t.goblin.actor.items.contents[1]
  bolt.system.activities.get('FireBoltAttack01').rollDamage = async () => {
    throw new Error('A module broke the damage roll')
  }
  const before = messages().length
  await take(ok({ calls: [call('target', { tokenIds: [t.wizard.id] }), call('use_item', { itemId: bolt.id })] }), ok({ replyHtml: '<p>Hm.</p>' }))
  const [, used] = sent[1].body.outcomes
  assert.equal(used.ok, false)
  assert.equal(
    used.content,
    'The system stopped partway through Fire Bolt: A module broke the damage roll. What it did first stands, and the GM finishes the rest, so do not use it again this turn. ' +
      'Attack roll 15 against Mirabel (Sam) at AC 12: a hit.',
  )
  assert.equal(bolt.system.uses.spent, 1)
  const shot = 'Goblin cast Fire Bolt at Mirabel (Sam): hit'
  const stopped = 'The system stopped partway through Fire Bolt, so the rest is the GM’s to finish'
  const summary = messages().at(-1)
  assert.ok(summary.content.includes(`<ul><li>${shot}</li><li>${escapeHtml(stopped)}</li></ul>`), summary.content)
  assert.ok(summary.content.includes('/undo'))

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.deepEqual([undone.undone, undone.left], [[shot], []])
  assert.equal(bolt.system.uses.spent, 0, 'the use it spent is back')
  assert.equal(messages().length, before + 2, 'its cards are gone: the reply and the undo answer are left')
})

test('damage that fails on one target still lands on the others, and /undo puts back every target it changed', async () => {
  script.attacks.push({ total: 19 })
  script.damages.push({ total: 6, formula: '1d6 + 2' })
  const apply = t.paladin.actor.applyDamage
  t.paladin.actor.applyDamage = async (damages) => {
    await apply(damages)
    throw new Error('A module broke after the damage')
  }
  const calls = [call('target', { tokenIds: [t.paladin.id, t.wizard.id] }), call('use_item', { itemId: t.goblin.actor.items.contents[0].id })]
  await take(ok({ calls }), ok({ replyHtml: '<p>Hm.</p>' }))
  assert.match(sent[1].body.outcomes[1].content, /Sir Reginald \(Pat\) took 6; Mirabel \(Sam\) took 6\.$/)
  const hp = (token) => token.actor.system.attributes.hp.value
  assert.deepEqual([hp(t.paladin), hp(t.wizard)], [4, 4])

  const undone = await undoLastTurn(UNDO, { inPage })
  assert.equal(undone.undone.length, 2)
  assert.deepEqual([hp(t.paladin), hp(t.wizard)], [10, 8])
})

test('an item use that fails before it changes anything is a refusal, with nothing to undo', async () => {
  const scimitar = t.goblin.actor.items.contents[0]
  scimitar.system.activities.get('ScimitarAttack01').use = async () => {
    throw new Error('A module broke the use')
  }
  await take(ok({ calls: [call('use_item', { itemId: scimitar.id })] }), ok({ replyHtml: '<p>Hm.</p>' }))
  assert.deepEqual(sent[1].body.outcomes[0], { id: 'toolu_use_item', ok: false, content: 'The world refused it: A module broke the use' })
  assert.deepEqual(await undoLastTurn(UNDO, { inPage }), { found: false })
})

test('moves a combatant within its speed, past no wall and onto no token, and only where it can read the walls', async () => {
  await cave.createEmbeddedDocuments('Note', [{ text: 'the ford', x: 650, y: 1050 }])
  const refused = [
    [{ column: 6, row: 2 }, 'Another token is in that square.'],
    [{ column: 25, row: 2 }, 'past the scene’s edge'],
    [{ column: 4, row: 9 }, 'That is 35 ft away, and it has 30 ft of movement left this turn.'],
  ]
  const moves = [
    ...refused.map(([input], i) => call('move', input, `toolu_${i}`)),
    call('move', { column: 4, row: 7 }),
    call('move', { column: 4, row: 8 }, 'toolu_more'),
  ]
  await take(ok({ calls: moves }), ok({ replyHtml: '<p>Stuck.</p>' }))
  const outcomes = sent[1].body.outcomes
  refused.forEach(([, why], i) => assert.ok(!outcomes[i].ok && outcomes[i].content.includes(why), outcomes[i].content))
  assert.deepEqual(outcomes.slice(3).map((o) => o.content), ['Moved 25 ft; 5 ft of movement left this turn.', 'Moved 5 ft; 0 ft of movement left this turn.'])
  assert.deepEqual({ x: t.goblin.x, y: t.goblin.y }, at(4, 8))
  const told = ['Goblin moved 5 squares toward Goblin Boss', 'Goblin moved 1 square toward the ford']
  assert.ok(messages().at(-1).content.includes(`<ul>${told.map((x) => `<li>${x}</li>`).join('')}</ul>`), 'a tie goes to the token')

  stand.drawCanvas(cave, [[{ x: 750, y: 0 }, { x: 750, y: 1000 }]])
  sent = []
  combat.turn = 3
  await take(ok({ calls: [call('move', { column: 6, row: 5 })] }), ok({ replyHtml: '<p>Blocked.</p>' }))
  assert.equal(sent[1].body.outcomes[0].content, 'A wall is in the way.')

  delete globalThis.canvas
  sent = []
  await take(ok({ calls: [call('move', { column: 3, row: 5 })] }), ok({ replyHtml: '<p>Blind.</p>' }))
  assert.equal(sent[0].body.state.walls, false)
  assert.ok(sent[0].body.state.tokens.every((x) => x.cover === 'unknown'))
  assert.match(sent[1].body.outcomes[0].content, /cannot read this scene’s walls/)
})

test('takes no turn that passed, for a combatant it no longer runs or a player’s character, or in a fight left to it alone', async () => {
  const stale = { ...cue(), combatantId: combat.turns[1].id }
  const passed = await runCombatTurn(stale, { courier: courierOf(), inPage }, { selfId: SELF })
  assert.deepEqual(passed, { verdict: 'skipped', skipped: 'its turn has passed', posted: false })
  await combat.combatant.update({ [`flags.${MODULE_ID}.assignedTo`]: null })
  assert.equal((await take()).skipped, 'it is no longer mine to run')
  combat.turn = 1
  await combat.combatant.update({ [`flags.${MODULE_ID}.assignedTo`]: SELF })
  assert.equal((await take()).skipped, 'it is a player’s character')
  assert.deepEqual(sent, [])
  combat.turn = 3
  assert.equal((await take(ok({ replyHtml: '<p>The boss waits.</p>' }))).posted, true)

  await combat.turns[0].update({ [`flags.${MODULE_ID}.assignedTo`]: SELF })
  for (const pc of [combat.turns[1], combat.turns[2]]) await pc.update({ defeated: true })
  assert.equal((await take()).skipped, 'no one else is left in the fight')
  assert.deepEqual(sent.map((s) => s.path), ['combat-turns'], 'only the boss’s turn reached core')
})

test('holds when core says the next turn would be refused too, and tells the GMs; a turn core did not answer is theirs', async () => {
  const held = await take(ok({ replyHtml: '<p>There are not enough Compute Tokens for FumbleBot to answer.</p>', hold: true }))
  assert.equal(held.hold, true)
  assert.ok(messages().at(-1).content.startsWith(`<p>There are not enough Compute Tokens for FumbleBot to answer.</p><p>${escapeHtml(holdText(true))}</p>`))

  const silent = await take({ status: null, data: null })
  assert.deepEqual(silent, { verdict: 'fault', status: null, hold: false, posted: true })
  assert.match(messages().at(-1).content, /I could not take Goblin’s turn, so it is yours/)
  assert.deepEqual(messages().at(-1).whisper, [GM])

  const before = messages().length
  assert.equal((await take({ status: 409, data: null })).posted, false, 'no GM is there to read it')
  assert.equal(messages().length, before)
})

test('a hold whispers the GMs why once, takes no turn until /resume, and each turn the page reports is taken once', async () => {
  const spent = '<p>FumbleBot has played 60 combatants’ turns in 10 minutes, the most it may for now.</p>'
  const runner = combatRunner({ courier: courierOf(ok({ replyHtml: spent, hold: true }), ok({ replyHtml: '<p>Back.</p>' })), inPage }, {
    selfId: SELF,
    gmPresent: async () => true,
  })
  const first = cue()
  assert.equal((await runner.take(first)).hold, true)
  assert.equal((await runner.take(first)).verdict, 'seen')
  const before = messages().length
  assert.ok(messages().at(-1).content.startsWith(spent))
  combat.turn = 3
  assert.equal((await runner.take(cue())).verdict, 'held')
  assert.equal(messages().length, before, 'the reason is whispered once')
  assert.equal(sent.length, 1, 'a held turn never reaches core')

  await runner.setHeld(false, GM)
  assert.ok(messages().at(-1).content.includes(escapeHtml(holdText(false))))
  combat.round = 2
  combat.turn = 0
  assert.equal((await runner.take(cue())).posted, true)
  assert.equal(sent.length, 2)

  const absent = combatRunner({ courier: courierOf(), inPage }, { selfId: SELF, gmPresent: async () => false })
  assert.equal((await absent.take(cue())).verdict, 'no-gm')
  assert.equal(sent.length, 2)
})

test('the page tells the driver each time the fight reaches a combatant the persona runs', async () => {
  const cues = []
  globalThis.cfgPersonaCombat = (c) => cues.push(c)
  delete globalThis.cfgPersonaCombatHooked
  await inPage(forwardCombatTurnsInPage, { scope: MODULE_ID })
  await inPage(forwardCombatTurnsInPage, { scope: MODULE_ID })
  stand.fire('updateCombat', combat, { turn: 0 })
  await combat.nextTurn()
  stand.fire('updateCombat', combat, { turn: 1 })
  stand.fire('updateCombat', combat, { name: 'Renamed' })
  combat.turn = 3
  stand.fire('updateCombat', combat, { turn: 3 })
  assert.deepEqual(
    cues.map((c) => c.combatantId),
    [combat.turns[0].id, combat.turns[3].id],
  )
  delete globalThis.cfgPersonaCombat
  delete globalThis.cfgPersonaCombatHooked
})

test('a system with no tools of its own gets the generic ones', () => {
  assert.deepEqual(Object.keys(toolsFor('dnd5e')), ['move', 'say', 'end_turn', 'target', 'use_item'])
  for (const systemId of ['pf2e', '__proto__', 'toString']) {
    assert.deepEqual(Object.keys(toolsFor(systemId)), ['move', 'say', 'end_turn', 'roll', 'apply_damage'])
  }
})
