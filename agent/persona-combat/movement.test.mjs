/**
 * Tests for how far a combatant moves outside dnd5e (movement.mjs): which of a system's speed fields is the walking one,
 * how a GM's whispered distance is read, and what the persona asks and says.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { distanceAnswer, speedAnswerText, speedQuestion, systemSpeed } from './movement.mjs'

const fields = (entries) => Object.entries(entries).map(([path, value]) => ({ path, value }))

test('picks the walking speed among a system’s speed fields, its total first, never another kind of speed', () => {
  const pf2eLike = fields({ 'attributes.speed.value': 25, 'attributes.speed.total': 30, 'attributes.speed.totalModifier': 5 })
  assert.deepEqual(systemSpeed(pf2eLike), { path: 'attributes.speed.total', value: 30 })
  const pf1Like = fields({
    'attributes.speed.burrow.total': 10,
    'attributes.speed.climb.total': 20,
    'attributes.speed.fly.total': 60,
    'attributes.speed.land.base': 30,
    'attributes.speed.land.total': 35,
  })
  assert.deepEqual(systemSpeed(pf1Like), { path: 'attributes.speed.land.total', value: 35 })
  assert.deepEqual(systemSpeed(fields({ 'stats.speed.runningDie': 8, 'stats.speed.value': 6 })), { path: 'stats.speed.value', value: 6 })
  assert.deepEqual(systemSpeed(fields({ 'details.movement': 12, 'movement.walk': 9 })), { path: 'details.movement', value: 12 })
  assert.deepEqual(systemSpeed(fields({ 'movement.walk': 30, 'movement.units': Number.NaN })), { path: 'movement.walk', value: 30 })
})

test('finds no speed in fields that only look like one', () => {
  for (const entries of [
    {},
    { 'attributes.speed.bonus.value': 10 },
    { 'attributes.speed.value': 0 },
    { 'attributes.speed.value': 20_000 },
    { 'attributes.speed.adjusted': 6 },
    { 'attributes.hp.value': 30 },
    { 'movement.fly': 60 },
  ]) {
    assert.equal(systemSpeed(fields(entries)), null, JSON.stringify(entries))
  }
  assert.deepEqual(systemSpeed(fields({ 'attributes.speed.value': 0, 'speed.value': 25 })), { path: 'speed.value', value: 25 }, 'a positive control')
})

test('ties go to the shortest path, then the first by name, whatever order the fields came in', () => {
  const entries = fields({ 'b.speed.value': 20, 'a.speed.value': 30, 'speed.value': 40, 'c.d.speed.value': 50 })
  assert.deepEqual(systemSpeed(entries), { path: 'speed.value', value: 40 })
  assert.deepEqual(systemSpeed([...entries].reverse()), { path: 'speed.value', value: 40 })
  const tied = fields({ 'b.speed.value': 20, 'a.speed.value': 30 })
  assert.deepEqual(systemSpeed(tied), systemSpeed([...tied].reverse()))
  assert.equal(systemSpeed(tied).path, 'a.speed.value')
})

test('reads a GM’s whisper as a number of squares or of the scene’s units', () => {
  const feet = { units: 'ft', squareDistance: 5 }
  const read = (text, scene = feet) => distanceAnswer(text, scene)
  for (const text of ['6', '6 squares', '6 square', '6 sq', ' 6 Squares. ', '30 ft', '30ft', '30 feet', "30'"]) {
    assert.deepEqual(read(text), { distance: 30, squares: 6 }, text)
  }
  assert.deepEqual(read('4.5'), { distance: 22.5, squares: 4.5 })
  const metric = { units: 'm', squareDistance: 1.5 }
  assert.deepEqual(read('6', metric), { distance: 9, squares: 6 })
  assert.deepEqual(read('9 m', metric), { distance: 9, squares: 6 })
  assert.equal(read('30 ft', metric), null, 'feet are not a metric scene’s units')
  assert.deepEqual(read('7', { units: '', squareDistance: 1 }), { distance: 7, squares: 7 })
})

test('reads anything else as an ordinary whisper', () => {
  for (const text of ['', 'Take the goblins.', '6 goblins', '-5', 'about 6', '6 squares please', '99999', '3000 squares', '1'.repeat(30), '6 m']) {
    assert.equal(distanceAnswer(text, { units: 'ft', squareDistance: 5 }), null, text)
  }
  assert.deepEqual(distanceAnswer('6', { units: 'ft', squareDistance: 5 }), { distance: 30, squares: 6 }, 'a positive control')
})

test('asks in the scene’s units and says what it took', () => {
  assert.equal(
    speedQuestion({ name: 'Ogre', units: 'ft', squareDistance: 5 }),
    'How far can Ogre move this turn? Whisper me a number of squares, such as 6, or of ft, such as 30 ft. ' +
      'I hold its turn until a GM answers, and keep the answer for the rest of this fight.',
  )
  assert.match(speedQuestion({ name: 'Ogre', units: '', squareDistance: 1 }), /^How far can Ogre move this turn\? Whisper me a number of squares, such as 6\. /)
  assert.equal(speedAnswerText('Ogre', { distance: 40, squares: 8 }, 'ft'), 'Ogre moves up to 8 squares (40 ft) a turn for the rest of this fight.')
  assert.equal(speedAnswerText('Ogre', { distance: 7, squares: 7 }, ''), 'Ogre moves up to 7 squares a turn for the rest of this fight.')
})
