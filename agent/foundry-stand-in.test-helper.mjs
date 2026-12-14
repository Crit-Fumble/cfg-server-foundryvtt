/**
 * A stand-in for the parts of a Foundry world's page a persona's driver uses, for the driver's tests: users, compendiums
 * and their indexes, world documents, scenes with tokens, lights, notes and walls, fights and their combatants, chat
 * messages and rolls and the server's copy of the messages (`ChatMessage.database.get`), the server's clock
 * (`game.time.serverTime`), `fromUuid`, `Hooks` and `DOMParser`. `install()` puts it on `globalThis` as the page's globals,
 * so the drivers' in-page functions run against it as `page.evaluate` runs them in a world; `uninstall()` takes it away.
 * `drawCanvas()` stands in for a drawn scene and its walls. Nothing renders, and nothing checks permissions.
 */

/** Foundry's collections are Maps that iterate their values. */
export class Collection extends Map {
  [Symbol.iterator]() {
    return this.values()
  }
  get contents() {
    return [...this.values()]
  }
  filter(fn) {
    return this.contents.filter(fn)
  }
  find(fn) {
    return this.contents.find(fn)
  }
  some(fn) {
    return this.contents.some(fn)
  }
}

const SQUARE_GRID = { type: 1, size: 100, distance: 5, units: 'ft' }
const GLOBALS = ['game', 'fromUuid', 'JournalEntry', 'ChatMessage', 'DOMParser', 'Roll', 'Hooks', 'canvas', 'CONFIG']

/** Whether segment ab crosses segment pq. */
function crosses(a, b, p, q) {
  const side = (o, s, t) => Math.sign((s.x - o.x) * (t.y - o.y) - (s.y - o.y) * (t.x - o.x))
  return side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b)
}

let serial = 0
const newId = () => `StandIn${String(++serial).padStart(9, '0')}`

/** Sets `a.b.c` style keys on an object, as Foundry's update does. */
function setPath(target, path, value) {
  const keys = path.split('.')
  let node = target
  for (const key of keys.slice(0, -1)) node = node[key] ??= {}
  node[keys.at(-1)] = value
}

/** As Foundry's ObjectField (a document's flags) stores it: each dotted key, at any depth and inside arrays, as nested objects. */
function expandKeys(value) {
  if (Array.isArray(value)) return value.map(expandKeys)
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, v] of Object.entries(value)) setPath(out, key, expandKeys(v))
  return out
}

/** A document's data as `toObject` gives it: no methods, no links to its parent or actor, collections as arrays. */
function plain(value) {
  if (value instanceof Collection) return value.contents.map(plain)
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, v] of Object.entries(value)) if (key !== 'parent' && key !== 'actor' && typeof v !== 'function') out[key] = plain(v)
    return out
  }
  return value
}

function mergeDeep(target, source) {
  for (const [key, value] of Object.entries(source ?? {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) target[key] = mergeDeep({ ...(target[key] ?? {}) }, value)
    else target[key] = value
  }
  return target
}

export function standInWorld() {
  const registry = new Map()
  const world = {
    users: new Collection(),
    packs: new Collection(),
    actors: new Collection(),
    items: new Collection(),
    journal: new Collection(),
    scenes: new Collection(),
    messages: new Collection(),
    combats: new Collection(),
    /** Every document created, updated or deleted, in order: `{ op, uuid, data }`. */
    log: [],
    /** The totals the next rolls come to, in order. */
    dice: [],
    /** The persona's targets, as the canvas last marked them. */
    targets: [],
  }
  const hooks = []

  function register(doc) {
    registry.set(doc.uuid, doc)
    return doc
  }

  function makeDoc(documentName, data, { parent = null, pack = null, collection = null } = {}) {
    const id = data._id ?? newId()
    const doc = {
      ...structuredClone(data),
      id,
      _id: id,
      documentName,
      pack: pack?.collection ?? null,
      flags: expandKeys(structuredClone(data.flags ?? {})),
      parent,
      get uuid() {
        if (pack) return `Compendium.${pack.collection}.${documentName}.${id}`
        return parent ? `${parent.uuid}.${documentName}.${id}` : `${documentName}.${id}`
      },
      toObject() {
        return plain(this)
      },
      /** Foundry's permission test, from `ownership` alone: a GM passes every one. */
      testUserPermission(user, permission) {
        const level = typeof permission === 'number' ? permission : { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 }[permission]
        return user.isGM || (this.ownership?.[user.id] ?? this.ownership?.default ?? 0) >= level
      },
      /** As Foundry's, it marks `change` with the document's id. */
      async update(change) {
        for (const [path, value] of Object.entries(change)) setPath(this, path, value)
        change._id = id
        world.log.push({ op: 'update', uuid: this.uuid, data: change })
        return this
      },
      async delete() {
        collection?.delete(id)
        registry.delete(this.uuid)
        world.log.push({ op: 'delete', uuid: this.uuid })
        return this
      },
    }
    if (documentName === 'Actor') {
      doc.items = new Collection()
      for (const item of data.items ?? []) {
        const made = makeDoc('Item', item, { parent: doc, collection: doc.items })
        doc.items.set(made.id, made)
      }
      doc.statuses = new Set(Array.isArray(data.statuses) ? data.statuses : [])
      doc.getTokenDocument = async (over) => ({ toObject: () => ({ name: doc.name, actorId: id, disposition: -1, flags: {}, ...over }) })
    }
    if (documentName === 'JournalEntry') {
      doc.pages = new Collection()
      for (const page of data.pages ?? []) {
        const made = makeDoc('JournalEntryPage', page, { parent: doc, pack, collection: doc.pages })
        doc.pages.set(made.id, made)
        register(made)
      }
    }
    return register(doc)
  }

  function addUser({ id, name, role, active = true }) {
    const user = { id, name, role, active, isGM: role >= 3, viewedScene: null }
    world.users.set(id, user)
    return user
  }

  /** A chat message someone else posted, at `timestamp` by the server's clock. */
  function addMessage({ author, whisper = [], content = '', timestamp }) {
    const message = makeDoc('ChatMessage', { whisper, content, timestamp }, { collection: world.messages })
    message.author = world.users.get(author) ?? null
    world.messages.set(message.id, message)
    return message
  }

  function addPack({ packageName, name, documentName, title, visible = true, entries = [] }) {
    const pack = { collection: `${packageName}.${name}`, documentName, title, visible, docs: new Collection() }
    for (const data of entries) {
      const doc = makeDoc(documentName, data, { pack, collection: pack.docs })
      pack.docs.set(doc.id, doc)
    }
    pack.getIndex = async () =>
      new Collection(pack.docs.contents.map((d) => [d.id, { _id: d.id, name: d.name, type: d.type, uuid: d.uuid }]))
    pack.getDocument = async (id) => pack.docs.get(id) ?? null
    world.packs.set(pack.collection, pack)
    return pack
  }

  const collectionFor = { Actor: world.actors, Item: world.items, JournalEntry: world.journal }

  function addWorldDoc(documentName, data) {
    const collection = collectionFor[documentName]
    const doc = makeDoc(documentName, data, { collection })
    collection.set(doc.id, doc)
    world.log.push({ op: 'create', uuid: doc.uuid, data })
    return doc
  }

  function addScene({ name, active = false, grid = SQUARE_GRID, origin = { x: 200, y: 100 }, squares = { columns: 20, rows: 10 } }) {
    const scene = makeDoc('Scene', { name, active, grid, flags: {} }, { collection: world.scenes })
    const { size } = grid
    scene.dimensions = { sceneX: origin.x, sceneY: origin.y, sceneWidth: squares.columns * size, sceneHeight: squares.rows * size }
    scene.tokens = new Collection()
    scene.lights = new Collection()
    scene.notes = new Collection()
    scene.walls = new Collection()
    const embedded = { Token: scene.tokens, AmbientLight: scene.lights, Note: scene.notes, Wall: scene.walls }
    const measurePath = (points) => {
      let squares = 0
      for (let i = 1; i < points.length; i++) {
        squares += Math.max(Math.abs(points[i].x - points[i - 1].x), Math.abs(points[i].y - points[i - 1].y)) / scene.grid.size
      }
      return { distance: squares * scene.grid.distance }
    }
    Object.defineProperty(scene.grid, 'measurePath', { value: measurePath })
    scene.createEmbeddedDocuments = async (type, datas) =>
      datas.map((data) => {
        const doc = makeDoc(type, data, { parent: scene, collection: embedded[type] })
        if (type === 'Token') doc.actor = world.actors.get(data.actorId) ?? null
        embedded[type].set(doc.id, doc)
        world.log.push({ op: 'create', uuid: doc.uuid, data })
        return doc
      })
    world.scenes.set(scene.id, scene)
    return scene
  }

  /** A fight on `scene`, its combatants `{ tokenId, initiative, flags?, defeated? }` in turn order by initiative. */
  function addCombat({ scene, entries, round = 1, turn = 0 }) {
    const combat = makeDoc('Combat', { round, turn, active: true, flags: {} }, { collection: world.combats })
    combat.scene = scene
    combat.combatants = new Collection()
    for (const entry of entries) {
      const token = scene.tokens.get(entry.tokenId)
      const data = { tokenId: entry.tokenId, name: token?.name, initiative: entry.initiative, defeated: entry.defeated === true, flags: entry.flags ?? {} }
      const combatant = makeDoc('Combatant', data, { parent: combat, collection: combat.combatants })
      combatant.token = token ?? null
      combatant.actor = token?.actor ?? null
      combat.combatants.set(combatant.id, combatant)
    }
    const byInitiative = (a, b) => (b.initiative ?? -Infinity) - (a.initiative ?? -Infinity) || a.id.localeCompare(b.id)
    Object.defineProperties(combat, {
      turns: { get: () => combat.combatants.contents.sort(byInitiative) },
      combatant: { get: () => combat.turns[combat.turn] ?? null },
      started: { get: () => combat.round > 0 },
    })
    combat.nextTurn = () => combat.update(combat.turn + 1 >= combat.turns.length ? { round: combat.round + 1, turn: 0 } : { turn: combat.turn + 1 })
    world.combats.set(combat.id, combat)
    return combat
  }

  /** The scene drawn on the persona's canvas, with walls (`[[{x, y}, {x, y}], ...]`) that block sight and movement. */
  function drawCanvas(scene, walls = []) {
    const testCollision = (from, to) => walls.some(([p, q]) => crosses(from, to, p, q))
    globalThis.canvas = { ready: true, scene, tokens: { setTargets: (ids) => (world.targets = [...ids]) } }
    globalThis.CONFIG = { Canvas: { polygonBackends: { move: { testCollision }, sight: { testCollision } } } }
  }

  /** Calls each handler of a hook, as Foundry does when it fires. */
  function fire(name, ...args) {
    for (const [hook, fn] of hooks) if (hook === name) fn(...args)
  }

  /** `serverAheadMs`: how far the server's clock runs ahead of this machine's. */
  function install({ selfId, serverAheadMs = 0, system = { id: 'dnd5e', primaryTokenAttribute: 'attributes.hp' } }) {
    const self = world.users.get(selfId)
    globalThis.game = {
      time: {
        get serverTime() {
          return Date.now() + serverAheadMs
        },
      },
      system,
      combats: world.combats,
      user: self,
      users: world.users,
      packs: world.packs,
      actors: world.actors,
      items: world.items,
      journal: world.journal,
      scenes: Object.defineProperty(world.scenes, 'active', { get: () => world.scenes.find((s) => s.active) ?? null, configurable: true }),
      messages: world.messages,
      collections: new Collection(
        Object.entries(collectionFor).map(([name, collection]) => [
          name,
          {
            importFromCompendium: async (pack, id, updateData = {}) => {
              const source = await pack.getDocument(id)
              const { _id: _drop, id: _id, uuid: _uuid, documentName: _name, pack: _pack, ...data } = source.toObject()
              return addWorldDoc(name, mergeDeep(data, updateData))
            },
          },
        ]),
      ),
    }
    globalThis.fromUuid = async (uuid) => registry.get(uuid) ?? null
    globalThis.JournalEntry = { create: async (data) => addWorldDoc('JournalEntry', data) }
    globalThis.ChatMessage = {
      create: async (data) => {
        const message = makeDoc('ChatMessage', { ...data, timestamp: Date.now() + serial }, { collection: world.messages })
        message.author = self
        world.messages.set(message.id, message)
        return message
      },
      database: {
        // A message's source names its author by id; the server's query takes `_id__in`, and an index keeps only its fields.
        get: async (_documentClass, { query = {}, index = false, indexFields = [] }) => {
          let found = world.messages.contents.map((m) => ({ ...plain(m), author: m.author?.id ?? null }))
          if (query._id__in) found = found.filter((m) => query._id__in.includes(m._id))
          return index ? found.map((m) => Object.fromEntries(indexFields.map((field) => [field, m[field]]))) : found
        },
      },
      getSpeaker: ({ token }) => ({ scene: token?.parent?.id ?? null, token: token?.id ?? null, actor: token?.actor?.id ?? null, alias: token?.name ?? null }),
    }
    globalThis.Roll = class {
      constructor(formula) {
        this.formula = formula
      }
      async evaluate() {
        this.total = world.dice.shift() ?? 1
        return this
      }
      toMessage(data) {
        return globalThis.ChatMessage.create({ ...data, rolls: [{ formula: this.formula, total: this.total }] })
      }
    }
    globalThis.Hooks = { on: (name, fn) => hooks.push([name, fn]) }
    globalThis.DOMParser = class {
      parseFromString(html) {
        let text = ''
        let inTag = false
        for (const c of String(html)) {
          if (c === '<') inTag = true
          else if (c === '>') inTag = false
          else if (!inTag) text += c
        }
        return { body: { textContent: text } }
      }
    }
  }

  function uninstall() {
    for (const name of GLOBALS) delete globalThis[name]
  }

  return { world, addUser, addMessage, addPack, addWorldDoc, addScene, addCombat, drawCanvas, fire, install, uninstall }
}

/** `io.inPage` as `page.evaluate` runs it: the function with its one argument, against the installed globals. */
export const inPage = async (fn, arg) => JSON.parse(JSON.stringify((await fn(arg)) ?? null))
