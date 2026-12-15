/**
 * Tests for a persona's read tools (read.mjs), run through the driver's dispatcher (run.mjs) against a stand-in for a
 * Foundry world (foundry-stand-in.test-helper.mjs), the way core's calls run in the world's page: compendium lookups,
 * reading an entry or a rule, and the scene the GM is viewing.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { runToolCall } from './run.mjs'
import { TABLE_CAPS, playerTableInPage, rankMatches } from './read.mjs'
import { inPage, standInWorld } from '../foundry-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const TURN = { speakerUserId: GM, stamp: { personaId: 'persona-1', turnId: 'turn-1' } }
const io = { inPage }

let stand
let goblin
let rules
beforeEach(() => {
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  const monsters = stand.addPack({
    packageName: 'dnd5e',
    name: 'monsters',
    documentName: 'Actor',
    title: 'Monsters',
    entries: [
      { name: 'Goblin Boss', type: 'npc', system: {} },
      {
        name: 'Goblin',
        type: 'npc',
        system: { attributes: { ac: { flat: 15 }, hp: { value: 7, max: 7 } }, details: { biography: { value: '<p>Small and <b>sly</b>.</p>' } } },
        items: [{ name: 'Scimitar', type: 'weapon' }],
      },
      { name: 'Hobgoblin', type: 'npc', system: {} },
      { name: 'Owlbear', type: 'npc', system: {} },
    ],
  })
  goblin = monsters.docs.find((d) => d.name === 'Goblin')
  const rulesPack = stand.addPack({
    packageName: 'dnd5e',
    name: 'rules',
    documentName: 'JournalEntry',
    title: 'Rules',
    entries: [
      {
        name: 'Conditions',
        pages: [
          { name: 'Grappled', type: 'text', text: { content: '<p>A grappled creature’s speed becomes 0.</p>' } },
          { name: 'Prone', type: 'text', text: { content: '<p>A prone creature can only crawl.</p>' } },
        ],
      },
    ],
  })
  rules = rulesPack.docs.contents[0]
  const hidden = [{ name: 'Goblin King', type: 'npc' }]
  stand.addPack({ packageName: 'secret', name: 'hidden', documentName: 'Actor', title: 'Hidden', visible: false, entries: hidden })
  stand.install({ selfId: SELF })
})
afterEach(() => stand.uninstall())

const run = (name, input) => runToolCall({ id: `toolu_${name}`, name, input }, TURN, io)

test('a search finds entries by name across the persona’s visible compendiums, best match first', async () => {
  const { outcome, undo, changes } = await run('search_compendiums', { query: 'goblin' })
  assert.equal(outcome.ok, true)
  assert.deepEqual([undo, changes], [[], []])
  const lines = outcome.content.split('\n').slice(1)
  assert.equal(lines.length, 3)
  assert.match(lines[0], /^- Goblin \(npc\), Actor in Monsters: Compendium\.dnd5e\.monsters\.Actor\./)
  assert.ok(lines[0].endsWith(goblin.uuid))
  assert.ok(!outcome.content.includes('Goblin King'), 'a compendium the persona cannot see')
})

test('a search keeps to one kind of entry, and says when nothing matched', async () => {
  const { outcome } = await run('search_compendiums', { query: 'grap', documentType: 'JournalEntry' })
  assert.match(outcome.content, /^No entry/)
  const conditions = await run('search_compendiums', { query: 'condit', documentType: 'JournalEntry' })
  assert.match(conditions.outcome.content, /- Conditions, JournalEntry in Rules: /)
})

test('ranking is exact name, then starts-with, then shorter, then by name, whatever the order found', () => {
  const hit = (name) => ({ name, uuid: `u.${name}` })
  const found = [hit('Hobgoblin'), hit('Goblin Boss'), hit('Goblin'), hit('Goblins')]
  for (const order of [found, [...found].reverse()]) {
    assert.deepEqual(rankMatches(order, 'goblin', 10).map((h) => h.name), ['Goblin', 'Goblins', 'Goblin Boss', 'Hobgoblin'])
  }
  assert.equal(rankMatches(found, 'goblin', 2).length, 2)
})

test('reading an actor gives its stats as text, its HTML read as text, and the items it carries', async () => {
  const { outcome } = await run('read_document', { uuid: goblin.uuid })
  assert.equal(outcome.ok, true)
  const lines = outcome.content.split('\n')
  assert.equal(lines[0], 'Actor "Goblin" (npc) (from a compendium)')
  assert.ok(lines.includes('attributes.ac.flat: 15'))
  assert.ok(lines.includes('details.biography.value: Small and sly.'))
  assert.ok(lines.includes('Items: Scimitar (weapon)'))
})

test('a world document read names the players who own it, and a compendium entry none', async () => {
  const PLAYER = 'PlayerUser000001'
  stand.addUser({ id: PLAYER, name: 'Kara', role: 1 })
  const mira = stand.addWorldDoc('Actor', { name: 'Mira', type: 'character', ownership: { default: 0, [PLAYER]: 3 }, system: {} })
  const map = stand.addWorldDoc('Actor', { name: 'Old Map', type: 'npc', ownership: { default: 2 }, system: {} })
  assert.deepEqual((await run('read_document', { uuid: mira.uuid })).outcome.owners, [PLAYER])
  assert.deepEqual((await run('read_document', { uuid: map.uuid })).outcome.owners, [], 'observing is not owning')
  assert.deepEqual((await run('read_document', { uuid: goblin.uuid })).outcome.owners, [])
})

test('the player table lists each actor a player owns, every name it shows by, and the players', async () => {
  const PLAYER = 'PlayerUser000001'
  stand.addUser({ id: PLAYER, name: 'Kara', role: 1 })
  const mira = stand.addWorldDoc('Actor', { name: 'Mira Vale', type: 'character', ownership: { default: 0, [PLAYER]: 3 }, system: {} })
  stand.addWorldDoc('Actor', { name: 'Goblin', type: 'npc', ownership: { default: 0 }, system: {} })
  const cave = stand.addScene({ name: 'Cave' })
  await cave.createEmbeddedDocuments('Token', [{ name: 'The Grey', actorId: mira.id, x: 0, y: 0 }])
  assert.deepEqual(await inPage(playerTableInPage, TABLE_CAPS), {
    players: [{ actorId: mira.id, owners: [PLAYER], names: ['Mira Vale', 'The Grey'] }],
    users: [{ id: PLAYER, name: 'Kara' }],
  })
})

test('reading a rule shows the pages that mention it, and names every page', async () => {
  const { outcome } = await run('read_document', { uuid: rules.uuid, query: 'grappled' })
  assert.match(outcome.content, /2 page\(s\): Grappled; Prone/)
  assert.ok(outcome.content.includes('speed becomes 0'))
  assert.ok(!outcome.content.includes('crawl'))

  const none = await run('read_document', { uuid: rules.uuid, query: 'invisible' })
  assert.match(none.outcome.content, /No page mentions "invisible"/)
  assert.ok(none.outcome.content.includes('crawl'))
})

test('reading what is not there, or is not an actor, item or journal entry, fails as a call', async () => {
  const missing = await run('read_document', { uuid: 'Actor.AbCdEfGh12345678' })
  assert.equal(missing.outcome.ok, false)
  assert.match(missing.outcome.content, /^No actor, item or journal entry/)
  const scene = stand.addScene({ name: 'Cave' })
  assert.equal((await run('read_document', { uuid: scene.uuid })).outcome.ok, false)
  assert.equal((await run('read_document', { uuid: goblin.uuid })).outcome.ok, true)
})

test('the scene is the one the GM views, with each token, note and count by grid square', async () => {
  stand.addScene({ name: 'Town', active: true })
  const cave = stand.addScene({ name: 'Goblin Cave', origin: { x: 200, y: 100 }, squares: { columns: 30, rows: 20 } })
  stand.world.users.get(GM).viewedScene = cave.id
  stand.addWorldDoc('Actor', { name: 'Goblin', type: 'npc' })
  await cave.createEmbeddedDocuments('Token', [
    { name: 'Goblin', x: 200 + 4 * 100, y: 100 + 2 * 100, disposition: -1, hidden: true },
    { name: 'Pip', x: 200, y: 100, disposition: 1 },
  ])
  await cave.createEmbeddedDocuments('Note', [{ text: 'Camp', x: 200 + 150, y: 100 + 150 }])
  await cave.createEmbeddedDocuments('Wall', [{}, {}])

  const { outcome } = await run('describe_scene', {})
  assert.equal(outcome.ok, true)
  const lines = outcome.content.split('\n')
  assert.equal(lines[0], 'Scene "Goblin Cave": square grid, 100 px squares of 5 ft, 30 columns by 20 rows.')
  assert.ok(lines.includes('- Goblin at column 4, row 2 (hostile, hidden)'))
  assert.ok(lines.includes('- Pip at column 0, row 0 (friendly)'))
  assert.ok(lines.includes('- "Camp" at column 1, row 1'))
  assert.ok(lines.includes('Lights: 0. Walls: 2.'))
})

test('with no scene viewed the active one is described, and with none at all the call fails', async () => {
  const none = await run('describe_scene', {})
  assert.equal(none.outcome.ok, false)
  stand.addScene({ name: 'Town', active: true })
  assert.match((await run('describe_scene', {})).outcome.content, /^Scene "Town" \(the active scene\)/)
})
