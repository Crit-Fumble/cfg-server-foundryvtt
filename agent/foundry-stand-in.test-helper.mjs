/**
 * A stand-in for the parts of a Foundry world's page a persona's driver uses, for the driver's tests: users, compendiums
 * and their indexes, world documents, scenes with tokens, lights, notes and walls, chat messages and the server's copy of
 * them (`ChatMessage.database.get`), the server's clock (`game.time.serverTime`), `fromUuid` and `DOMParser`. `install()` puts it on `globalThis` as the page's globals, so the drivers' in-page functions run against it
 * as `page.evaluate` runs them in a world; `uninstall()` takes it away. Nothing renders, and nothing checks permissions.
 */

/** Foundry's collections are Maps that iterate their values. */
class Collection extends Map {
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

let serial = 0
const newId = () => `StandIn${String(++serial).padStart(9, '0')}`

/** Sets `a.b.c` style keys on an object, as Foundry's update does. */
function setPath(target, path, value) {
  const keys = path.split('.')
  let node = target
  for (const key of keys.slice(0, -1)) node = node[key] ??= {}
  node[keys.at(-1)] = value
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
    /** Every document created, updated or deleted, in order: `{ op, uuid, data }`. */
    log: [],
  }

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
      flags: structuredClone(data.flags ?? {}),
      parent,
      get uuid() {
        if (pack) return `Compendium.${pack.collection}.${documentName}.${id}`
        return parent ? `${parent.uuid}.${documentName}.${id}` : `${documentName}.${id}`
      },
      toObject() {
        return plain(this)
      },
      async update(change) {
        for (const [path, value] of Object.entries(change)) setPath(this, path, value)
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
      doc.items = new Collection((data.items ?? []).map((i) => [i.name, i]))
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

  /** `serverAheadMs`: how far the server's clock runs ahead of this machine's. */
  function install({ selfId, serverAheadMs = 0 }) {
    const self = world.users.get(selfId)
    globalThis.game = {
      time: {
        get serverTime() {
          return Date.now() + serverAheadMs
        },
      },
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
    }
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
    for (const name of ['game', 'fromUuid', 'JournalEntry', 'ChatMessage', 'DOMParser']) delete globalThis[name]
  }

  return { world, addUser, addMessage, addPack, addWorldDoc, addScene, install, uninstall }
}

/** `io.inPage` as `page.evaluate` runs it: the function with its one argument, against the installed globals. */
export const inPage = async (fn, arg) => JSON.parse(JSON.stringify((await fn(arg)) ?? null))
