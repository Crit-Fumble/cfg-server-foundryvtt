/** Unit tests for services/sheet-values.js: what of an actor is copied, and its commands as words. */

import { jest } from '@jest/globals'
import { actorValues, plain } from '../../scripts/services/sheet-values.js'

class Document {}
/** Foundry's Collection: a Map that iterates its values. */
class Collection extends Map {
  [Symbol.iterator]() {
    return this.values()
  }
}

const enrichHTML = jest.fn(async (text) => text.replace(/\[\[\/save dex 15\]\]/g, 'DC 15 Dexterity'))

/** Foundry's Roll, as far as it is used: `@prof` is 2, and dice are what a `d` before a number is. */
class Roll {
  constructor(formula, data) {
    if (formula === 'lookup') throw new Error('no such term')
    this.formula = formula.replace('@prof', data.prof)
    this.isDeterministic = !/d\d/.test(this.formula)
  }
}
class DOMParser {
  parseFromString(html) {
    return { body: { textContent: html.replace(/<[^>]+>/g, '') } }
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  foundry.dice = { Roll }
  globalThis.DOMParser = DOMParser
  foundry.abstract = { Document }
  foundry.applications.ux = { TextEditor: { implementation: { enrichHTML } } }
  foundry.utils.fromUuidSync = (uuid) => (uuid === 'Compendium.a.b.Item.1' ? { name: 'Rope 50 ft' } : null)
})

const doc = (fields) => ({ getRollData: () => ({ prof: 2 }), ...fields })
const actorWith = (system, items = []) => doc({ id: 'a1', name: 'Oda', type: 'character', labels: {}, system, items })

describe('plain', () => {
  it('copies what a system worked out, keeping a zero and a false', () => {
    const system = { ac: { value: 17, bonus: 0 }, hp: { max: NaN, temp: null }, tags: new Set(['a', 'b']), isProf: false, blank: '', none: {}, list: [] }
    expect(plain(system)).toEqual({ ac: { value: 17, bonus: 0 }, tags: ['a', 'b'], isProf: false })
  })

  it('reads a collection by its keys', () => {
    expect(plain({ activities: new Collection([['x1', { type: 'attack' }]]) })).toEqual({ activities: { x1: { type: 'attack' } } })
  })

  it('never reads a field by an old name', () => {
    const old = jest.fn(() => 60)
    const senses = Object.defineProperty({ ranges: { darkvision: 60 } }, 'darkvision', { get: old, enumerable: true })
    expect(plain(senses)).toEqual({ ranges: { darkvision: 60 } })
    expect(old).not.toHaveBeenCalled()
  })

  it('leaves out private fields, functions, other documents, and what leads back to itself', () => {
    const system = { _source: { hp: 1 }, roll: () => 1, owner: new Document(), hp: 9 }
    system.self = system
    expect(plain(system)).toEqual({ hp: 9 })
  })
})

describe('actorValues', () => {
  it('sends the actor and the things on it, and nothing else of them', async () => {
    const item = doc({ id: 'i1', name: 'Longsword', type: 'weapon', sort: 5, labels: { toHit: '+5' }, system: { quantity: 1 }, img: 'x.webp', flags: { a: 1 } })
    const values = await actorValues({ ...actorWith({ hp: { max: 12 } }, [item]), ownership: { default: 0 }, flags: { b: 1 } })
    expect(JSON.parse(JSON.stringify(values))).toEqual({
      _id: 'a1',
      name: 'Oda',
      type: 'character',
      modifiedAt: 0,
      system: { hp: { max: 12 } },
      items: [{ _id: 'i1', name: 'Longsword', type: 'weapon', sort: 5, labels: { toHit: '+5' }, system: { quantity: 1 } }],
    })
  })

  it('says when any part of it last changed', async () => {
    const at = (modifiedTime) => ({ _stats: { modifiedTime } })
    const item = doc({ id: 'i1', name: 'Rope', type: 'loot', sort: 0, system: {}, effects: [at(30)], ...at(20) })
    expect((await actorValues({ ...actorWith({}, [item]), ...at(10) })).modifiedAt).toBe(30)
  })

  it('turns a command into words, for the thing it is on, with nothing secret and nothing fetched', async () => {
    const item = doc({ id: 'i1', name: 'Bomb', type: 'loot', sort: 0, system: { description: { value: '<p>[[/save dex 15]]</p>' } } })
    const values = await actorValues(actorWith({}, [item]))
    expect(values.items[0].system.description.value).toBe('<p>DC 15 Dexterity</p>')
    const options = { relativeTo: item, rollData: { prof: 2 }, secrets: false, documents: false, embeds: false }
    expect(enrichHTML).toHaveBeenCalledWith('<p>[[/save dex 15]]</p>', options)
    expect(item.system.description.value).toBe('<p>[[/save dex 15]]</p>')
  })

  it('names a link by itself, with no call for its document', async () => {
    const rules = '&Reference[prone]{Prone} &amp;Reference[condition=blinded] &Reference[Charmed apply=false]'
    const links = '@UUID[Compendium.a.b.Item.1] @UUID[Compendium.a.b.Item.2]{Torch} @UUID[Actor.gone]'
    const values = await actorValues(actorWith({ bio: `${rules} ${links}`, plain: 'mail oda@home.test' }))
    expect(values.system).toEqual({ bio: 'Prone blinded Charmed Rope 50 ft Torch ', plain: 'mail oda@home.test' })
    expect(enrichHTML).not.toHaveBeenCalled()
  })

  it('rolls no dice, and leaves a sum to the game', async () => {
    const values = await actorValues(actorWith({ dice: '<p>[[2d6 + @prof]] or [[1d4]]{a little}, [[1d8[fire]]]</p>', sum: '<p>[[@prof]] [[lookup]]</p>' }))
    expect(values.system.dice).toBe('<p>2d6 + 2 or a little, 1d8 fire</p>')
    expect(enrichHTML.mock.calls.map(([text]) => text)).toEqual(['<p>[[@prof]] [[lookup]]</p>'])
  })

  it('gives a text with no tags none', async () => {
    enrichHTML.mockResolvedValue('Angry: <a class="inline-roll"><i></i>1d6</a>')
    const values = await actorValues(actorWith({ flaw: 'Angry: [[/r 1d6]]', bio: '<p>Angry: [[/r 1d6]]</p>' }))
    expect(values.system).toEqual({ flaw: 'Angry: 1d6', bio: 'Angry: <a class="inline-roll"><i></i>1d6</a>' })
  })

  it('keeps a text as typed when the system cannot read it', async () => {
    enrichHTML.mockRejectedValueOnce(new Error('bad formula'))
    expect((await actorValues(actorWith({ bio: '[[/r nonsense]]' }))).system.bio).toBe('[[/r nonsense]]')
  })
})
