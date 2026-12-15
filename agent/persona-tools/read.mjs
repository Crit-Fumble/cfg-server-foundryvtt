/**
 * A persona's read tools: look up entries in the world's installed compendiums, read one actor, item or journal entry,
 * and describe the scene the GM who asked is viewing. Each `*InPage` function runs in the world's page as the persona's
 * Foundry user, uses Foundry's globals alone and returns plain data; the rest shapes that data into the text the model
 * reads. What it finds goes to core for the persona's model, and nowhere else.
 *
 * Core decides what of a player's goes on (cfg-core-server services/ai/foundry-privacy.ts), so the driver tells it who
 * owns what: a turn starts with the world's player characters, their names and owners, and its non-GM users' screen names
 * (`playerTableInPage`), and a document read answers the non-GM users who own it.
 */

const DOCUMENT_TYPES = ['Actor', 'Item', 'JournalEntry']
/** Index entries read before ranking: enough that an exact name is never crowded out by longer ones. */
const SEARCH_CAP = 400
const DEFAULT_LIMIT = 10
const GRID_TYPES = { 0: 'gridless', 1: 'square', 2: 'hex rows', 3: 'hex rows', 4: 'hex columns', 5: 'hex columns' }
const DISPOSITIONS = { '-2': 'secret', '-1': 'hostile', 0: 'neutral', 1: 'friendly' }
/** A scene's tokens and notes listed, past which the rest are counted. */
const SCENE_LIST_CAP = 60

/** Past a large table: players' characters, the names each shows by, and the world's non-GM users. */
export const TABLE_CAPS = { players: 200, names: 20, users: 100 }

/**
 * In the page: each actor a non-GM user owns, by its id, the Foundry ids of those owners and every name it shows by (its
 * own, its prototype token's, its tokens' on each scene), and each non-GM user's id and screen name, to `caps`
 * (TABLE_CAPS).
 */
export function playerTableInPage(caps) {
  const game = globalThis.game
  const all = (collection) => Array.from(collection?.contents ?? collection ?? [])
  const users = all(game.users).filter((u) => !u.isGM)
  const clean = (name) => String(name ?? '').trim().slice(0, 120)
  const players = []
  for (const actor of all(game.actors)) {
    const owners = users.filter((u) => actor.testUserPermission?.(u, 'OWNER') === true).map((u) => u.id).sort()
    if (owners.length === 0) continue
    const names = new Set([clean(actor.name), clean(actor.prototypeToken?.name)])
    for (const scene of all(game.scenes)) for (const token of all(scene.tokens)) if (token.actorId === actor.id) names.add(clean(token.name))
    players.push({ actorId: actor.id, owners, names: [...names].filter(Boolean).slice(0, caps.names) })
  }
  return {
    players: players.slice(0, caps.players),
    users: users.map((u) => ({ id: u.id, name: clean(u.name) })).filter((u) => u.name).slice(0, caps.users),
  }
}

/** In the page: index entries of the persona's visible compendiums whose name holds the query. */
export async function searchCompendiumsInPage({ query, documentType, cap }) {
  const needle = String(query).toLowerCase()
  const hits = []
  for (const pack of globalThis.game.packs) {
    if (pack.visible === false || !['Actor', 'Item', 'JournalEntry'].includes(pack.documentName)) continue
    if (documentType && pack.documentName !== documentType) continue
    for (const entry of await pack.getIndex()) {
      if (!String(entry.name ?? '').toLowerCase().includes(needle)) continue
      const uuid = entry.uuid ?? `Compendium.${pack.collection}.${pack.documentName}.${entry._id}`
      hits.push({ uuid, name: String(entry.name), type: entry.type ?? null, documentType: pack.documentName, pack: pack.title })
      if (hits.length >= cap) return hits
    }
  }
  return hits
}

/** Best first: the exact name, then names that start with the query, then the shorter, then by name. */
export function rankMatches(hits, query, limit) {
  const needle = String(query).toLowerCase()
  const rank = (hit) => {
    const name = hit.name.toLowerCase()
    if (name === needle) return 0
    return name.startsWith(needle) ? 1 : 2
  }
  return [...hits]
    .sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.name.localeCompare(b.name) || a.uuid.localeCompare(b.uuid))
    .slice(0, limit)
}

export function matchesText(hits, query) {
  if (hits.length === 0) return `No entry in the world's compendiums has "${query}" in its name.`
  const lines = hits.map((h) => `- ${h.name}${h.type ? ` (${h.type})` : ''}, ${h.documentType} in ${h.pack}: ${h.uuid}`)
  return [`${hits.length} match(es), best first:`, ...lines].join('\n')
}

/**
 * In the page: one actor, item, journal entry or journal page the persona may see, its system data and pages as text.
 * HTML in them is read with the page's own parser, which runs nothing it reads.
 */
export async function readDocumentInPage({ uuid }) {
  const game = globalThis.game
  const doc = await globalThis.fromUuid(uuid)
  if (!doc || !['Actor', 'Item', 'JournalEntry', 'JournalEntryPage'].includes(doc.documentName)) return { found: false }
  if (!doc.pack && typeof doc.testUserPermission === 'function' && !doc.testUserPermission(game.user, 'OBSERVER')) return { found: false }

  const toText = (html) => (new DOMParser().parseFromString(String(html), 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim()
  const asText = (value, depth) => {
    if (typeof value === 'string') return value.includes('<') ? toText(value) : value
    if (depth > 6 || value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map((v) => asText(v, depth + 1))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, asText(v, depth + 1)]))
  }
  const pageOf = (page) => ({ name: page.name, text: page.type === 'text' ? toText(page.text?.content ?? '') : '' })
  const contents = (collection) => (collection ? Array.from(collection.contents ?? collection) : [])
  const players = Array.from(game.users.contents ?? game.users).filter((u) => !u.isGM)
  const owners = new Set()
  if (!doc.pack) {
    for (let d = doc; d; d = d.parent) for (const u of players) if (d.testUserPermission?.(u, 'OWNER') === true) owners.add(u.id)
  }

  const base = { found: true, documentName: doc.documentName, name: doc.name, pack: doc.pack ?? null, owners: [...owners].sort() }
  if (doc.documentName === 'JournalEntryPage') return { ...base, pages: [pageOf(doc)] }
  if (doc.documentName === 'JournalEntry') return { ...base, pages: contents(doc.pages).map(pageOf) }
  const data = typeof doc.toObject === 'function' ? doc.toObject() : doc
  return {
    ...base,
    type: doc.type ?? null,
    system: asText(data.system ?? {}, 0),
    items: contents(doc.items).map((i) => ({ name: i.name, type: i.type ?? null })),
  }
}

/** `a.b.c: value` for every filled-in value of a document's system data. */
export function flatten(value, path = '', out = []) {
  if (value === null || value === undefined || value === '' || value === false) return out
  if (Array.isArray(value)) {
    if (value.length > 0 && value.every((v) => typeof v !== 'object')) out.push(`${path}: ${value.join(', ')}`)
    else value.forEach((v, i) => flatten(v, `${path}.${i}`, out))
  } else if (typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) flatten(v, path ? `${path}.${key}` : key, out)
  } else {
    out.push(`${path}: ${value}`)
  }
  return out
}

/** A document as the model reads it. A journal entry with a query shows the pages that mention it, and names the rest. */
export function documentText(doc, query) {
  if (!doc.found) return 'No actor, item or journal entry the persona can see has that uuid.'
  const from = doc.pack ? ' (from a compendium)' : ' (in the world)'
  if (doc.pages) {
    const needle = query ? String(query).toLowerCase() : null
    const matching = needle ? doc.pages.filter((p) => `${p.name}\n${p.text}`.toLowerCase().includes(needle)) : doc.pages
    const shown = matching.length > 0 ? matching : doc.pages
    const lines = [`${doc.documentName} "${doc.name}"${from}, ${doc.pages.length} page(s): ${doc.pages.map((p) => p.name).join('; ')}`]
    if (needle && matching.length === 0) lines.push(`No page mentions "${query}"; every page follows.`)
    for (const page of shown) lines.push('', `## ${page.name}`, page.text || '(no text)')
    return lines.join('\n')
  }
  const lines = [`${doc.documentName} "${doc.name}"${doc.type ? ` (${doc.type})` : ''}${from}`, ...flatten(doc.system)]
  if (doc.items.length > 0) lines.push(`Items: ${doc.items.map((i) => `${i.name}${i.type ? ` (${i.type})` : ''}`).join(', ')}`)
  return lines.join('\n')
}

/** In the page: the scene the speaker is viewing, or the active one when they view none. */
export function viewedSceneInPage({ speakerUserId }) {
  const game = globalThis.game
  const viewed = game.users.get(speakerUserId)?.viewedScene
  const scene = (viewed && game.scenes.get(viewed)) || game.scenes.active || null
  return scene ? { id: scene.id, name: scene.name } : null
}

/** In the page: a scene's grid, size, tokens, notes, lights and walls, positions in pixels. */
export function describeSceneInPage({ sceneId }) {
  const scene = globalThis.game.scenes.get(sceneId)
  if (!scene) return { found: false }
  const list = (collection) => Array.from(collection?.contents ?? collection ?? [])
  const d = scene.dimensions ?? {}
  return {
    found: true,
    name: scene.name,
    active: scene.active === true,
    grid: { type: scene.grid.type, size: scene.grid.size, distance: scene.grid.distance, units: scene.grid.units },
    origin: { x: d.sceneX ?? 0, y: d.sceneY ?? 0 },
    width: d.sceneWidth ?? scene.width ?? 0,
    height: d.sceneHeight ?? scene.height ?? 0,
    tokens: list(scene.tokens).map((t) => ({
      name: t.name,
      actor: t.actor?.name ?? null,
      x: t.x,
      y: t.y,
      hidden: t.hidden === true,
      disposition: t.disposition,
    })),
    notes: list(scene.notes).map((n) => ({ label: n.text || n.entry?.name || '', x: n.x, y: n.y })),
    lights: list(scene.lights).length,
    walls: list(scene.walls).length,
  }
}

/** A pixel position as the grid square it falls in. */
export function squareOf(scene, x, y) {
  const size = scene.grid.size || 1
  return { column: Math.floor((x - scene.origin.x) / size), row: Math.floor((y - scene.origin.y) / size) }
}

export function sceneText(scene) {
  if (!scene.found) return 'The GM is viewing no scene, and no scene is active.'
  const { grid } = scene
  const size = grid.size || 1
  const squares = `${Math.round(scene.width / size)} columns by ${Math.round(scene.height / size)} rows`
  const reach = [grid.distance, grid.units].filter((v) => v !== undefined && v !== null && v !== '').join(' ')
  const kind = GRID_TYPES[grid.type] ?? 'unknown'
  const lines = [`Scene "${scene.name}"${scene.active ? ' (the active scene)' : ''}: ${kind} grid, ${grid.size} px squares of ${reach}, ${squares}.`]
  const at = (x, y) => {
    const { column, row } = squareOf(scene, x, y)
    return `column ${column}, row ${row}`
  }
  const listed = (items, line) => {
    const shown = items.slice(0, SCENE_LIST_CAP).map(line)
    return items.length > SCENE_LIST_CAP ? [...shown, `- and ${items.length - SCENE_LIST_CAP} more`] : shown
  }
  lines.push(`Tokens (${scene.tokens.length}):`)
  lines.push(
    ...listed(scene.tokens, (t) => {
      const traits = [DISPOSITIONS[t.disposition], t.hidden ? 'hidden' : null, t.actor && t.actor !== t.name ? `actor ${t.actor}` : null].filter(Boolean)
      return `- ${t.name} at ${at(t.x, t.y)}${traits.length ? ` (${traits.join(', ')})` : ''}`
    }),
  )
  lines.push(`Notes (${scene.notes.length}):`, ...listed(scene.notes, (n) => `- "${n.label}" at ${at(n.x, n.y)}`))
  lines.push(`Lights: ${scene.lights}. Walls: ${scene.walls}.`)
  return lines.join('\n')
}

/** Each read tool by name: `(input, turn, io) => { ok, content }`. */
export const READ_TOOLS = {
  async search_compendiums({ query, documentType, limit }, _turn, io) {
    const type = DOCUMENT_TYPES.includes(documentType) ? documentType : null
    const hits = await io.inPage(searchCompendiumsInPage, { query: String(query), documentType: type, cap: SEARCH_CAP })
    return { ok: true, content: matchesText(rankMatches(hits, query, Number(limit) || DEFAULT_LIMIT), query) }
  },

  async read_document({ uuid, query }, _turn, io) {
    const doc = await io.inPage(readDocumentInPage, { uuid: String(uuid) })
    return { ok: doc.found, content: documentText(doc, query), owners: doc.owners ?? [] }
  },

  async describe_scene(_input, turn, io) {
    const viewed = await io.inPage(viewedSceneInPage, { speakerUserId: turn.speakerUserId })
    const scene = viewed ? await io.inPage(describeSceneInPage, { sceneId: viewed.id }) : { found: false }
    return { ok: scene.found, content: sceneText(scene) }
  },
}
