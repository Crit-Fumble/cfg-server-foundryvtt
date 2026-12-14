/**
 * A persona's write tools: copy a compendium entry into the world, draft a journal entry, place tokens, and set the grid,
 * a light or a note on the scene the GM who asked is viewing. Each runs in the world's page as the persona's Foundry
 * user, in a turn a GM asked for, and flags what it makes or changes with the turn's stamp (`flags[MODULE_ID].persona`).
 * Each answers what undoing it takes: what it made is deleted, and a scene it changed gets its earlier values back
 * (undo.mjs). Nothing is made in bulk and no image is made. The GM reads each change as a sentence that names the thing
 * and the place, never an id: "Placed 3 Goblin tokens on Cave Mouth".
 */
import { MODULE_ID, paragraphsHtml } from '../persona-chat.mjs'
import { viewedSceneInPage } from './read.mjs'

/** Foundry's grid types for the names core's tool offers. */
const GRID_TYPES = { gridless: 0, square: 1, 'hex-rows': 2, 'hex-columns': 4 }
/** The same names as the GM reads them. */
const GRID_WORDS = { gridless: 'gridless', square: 'squares', 'hex-rows': 'hex rows', 'hex-columns': 'hex columns' }
/** Foundry's sidebar tab for each kind of document a compendium copy lands in. */
const SIDEBAR_TABS = { Actor: 'Actors', Item: 'Items', JournalEntry: 'Journal' }

/** In the page: a copy in the world of an actor, item or journal entry from a compendium. */
export async function importFromCompendiumInPage({ uuid, scope, persona }) {
  const game = globalThis.game
  const source = await globalThis.fromUuid(uuid)
  if (!source?.pack || !['Actor', 'Item', 'JournalEntry'].includes(source.documentName)) {
    return { error: 'No actor, item or journal entry in a compendium has that uuid.' }
  }
  const collection = game.collections.get(source.documentName)
  const pack = game.packs.get(source.pack)
  const made = await collection.importFromCompendium(pack, source.id, { flags: { [scope]: { persona } } })
  return { from: pack?.title ?? source.pack, made: [{ uuid: made.uuid, name: made.name, documentName: made.documentName }] }
}

/** In the page: a new journal entry with one text page. `html` is already escaped. */
export async function draftJournalInPage({ name, html, scope, persona }) {
  const format = globalThis.CONST?.JOURNAL_ENTRY_PAGE_FORMATS?.HTML ?? 1
  const page = { name, type: 'text', text: { content: html, format } }
  const entry = await globalThis.JournalEntry.create({ name, flags: { [scope]: { persona } }, pages: [page] })
  return { made: [{ uuid: entry.uuid, name: entry.name, documentName: 'JournalEntry' }] }
}

/** In the page: tokens of a world actor in a row from a grid square, each as wide apart as the token is. */
export async function placeTokensInPage({ sceneId, actorUuid, count, column, row, scope, persona }) {
  const scene = globalThis.game.scenes.get(sceneId)
  if (!scene) return { error: 'That scene is gone.' }
  const actor = await globalThis.fromUuid(actorUuid)
  if (!actor || actor.documentName !== 'Actor' || actor.pack) return { error: 'No actor in the world has that uuid. Copy one from a compendium first.' }
  const size = scene.grid.size
  const d = scene.dimensions
  const tokenAt = async (i, step) => (await actor.getTokenDocument({ x: d.sceneX + (column + i * step) * size, y: d.sceneY + row * size })).toObject()
  const first = await tokenAt(0, 1)
  const width = Math.max(1, Math.round(first.width ?? 1))
  const height = Math.max(1, Math.round(first.height ?? 1))
  if ((column + count * width) * size > d.sceneWidth || (row + height) * size > d.sceneHeight) {
    return { error: `Those squares run past the scene's edge: it is ${Math.round(d.sceneWidth / size)} columns by ${Math.round(d.sceneHeight / size)} rows.` }
  }
  const data = [first]
  for (let i = 1; i < count; i++) data.push(await tokenAt(i, width))
  for (const token of data) token.flags = { ...token.flags, [scope]: { ...(token.flags?.[scope] ?? {}), persona } }
  const made = await scene.createEmbeddedDocuments('Token', data)
  return { scene: scene.name, made: made.map((t) => ({ uuid: t.uuid, name: t.name, documentName: 'Token' })) }
}

/** In the page: set a scene's grid, keeping its earlier values and stamp to put back. */
export async function setSceneGridInPage({ sceneId, grid, scope, persona }) {
  const scene = globalThis.game.scenes.get(sceneId)
  if (!scene) return { error: 'That scene is gone.' }
  const change = {}
  const before = {}
  for (const key of ['type', 'size', 'distance', 'units']) {
    if (grid[key] === undefined) continue
    change[`grid.${key}`] = grid[key]
    before[`grid.${key}`] = scene.grid[key] ?? null
  }
  before[`flags.${scope}.persona`] = scene.flags?.[scope]?.persona ?? null
  change[`flags.${scope}.persona`] = persona
  await scene.update(change)
  const { size, distance, units } = scene.grid
  return { scene: scene.name, grid: { size, distance, units }, changed: { uuid: scene.uuid, before } }
}

/** In the page: an ambient light or a map note, centered on a grid square of a scene. */
export async function addToSceneInPage({ sceneId, kind, column, row, data, scope, persona }) {
  const scene = globalThis.game.scenes.get(sceneId)
  if (!scene) return { error: 'That scene is gone.' }
  const size = scene.grid.size
  const d = scene.dimensions
  if ((column + 1) * size > d.sceneWidth || (row + 1) * size > d.sceneHeight) {
    return { error: `That square is past the scene's edge: it is ${Math.round(d.sceneWidth / size)} columns by ${Math.round(d.sceneHeight / size)} rows.` }
  }
  const at = { x: d.sceneX + (column + 0.5) * size, y: d.sceneY + (row + 0.5) * size }
  const { journalUuid, ...fields } = data
  if (journalUuid) {
    const entry = await globalThis.fromUuid(journalUuid)
    if (!entry || entry.documentName !== 'JournalEntry' || entry.pack) return { error: 'No journal entry in the world has that uuid.' }
    fields.entryId = entry.id
  }
  const [made] = await scene.createEmbeddedDocuments(kind, [{ ...at, ...fields, flags: { [scope]: { persona } } }])
  return { scene: scene.name, made: [{ uuid: made.uuid, name: fields.text ?? kind, documentName: kind }] }
}

/** The grid a set_scene_grid call asked for, in the GM's words: "hex columns, 10 m, 140 px". `grid` is the scene's after it. */
function gridWords(input, grid) {
  const words = []
  if (input.type !== undefined) words.push(GRID_WORDS[input.type])
  if (input.distance !== undefined || input.units !== undefined) words.push(`${grid.distance} ${grid.units ?? ''}`.trim())
  if (input.size !== undefined) words.push(`${grid.size} px`)
  return words.join(', ')
}

/** What a write answers: the outcome the model reads, the steps that undo it, and the sentence the GM reads. */
function wrote(result, line) {
  if (result.error) return { ok: false, content: result.error }
  const undo = result.made
    ? result.made.map((m) => ({ op: 'delete', uuid: m.uuid }))
    : [{ op: 'restore', uuid: result.changed.uuid, before: result.changed.before }]
  const content = result.made ? `Made: ${result.made.map((m) => `${m.documentName} "${m.name}" ${m.uuid}`).join('; ')}` : 'Done.'
  return { ok: true, content, undo, changes: [line(result)] }
}

async function inViewedScene(turn, io, fn, arg) {
  const scene = await io.inPage(viewedSceneInPage, { speakerUserId: turn.speakerUserId })
  if (!scene) return { error: 'The GM is viewing no scene, and no scene is active.' }
  return io.inPage(fn, { ...arg, sceneId: scene.id, scope: MODULE_ID, persona: turn.stamp })
}

/** Each write tool by name: `(input, turn, io) => { ok, content, undo, changes }`. */
export const WRITE_TOOLS = {
  async create_from_compendium({ uuid }, turn, io) {
    const result = await io.inPage(importFromCompendiumInPage, { uuid: String(uuid), scope: MODULE_ID, persona: turn.stamp })
    return wrote(result, (r) => `Copied ${r.made[0].name} from ${r.from} into ${SIDEBAR_TABS[r.made[0].documentName] ?? r.made[0].documentName}`)
  },

  async draft_journal_entry({ name, text }, turn, io) {
    const result = await io.inPage(draftJournalInPage, { name: String(name), html: paragraphsHtml(text), scope: MODULE_ID, persona: turn.stamp })
    return wrote(result, (r) => `Drafted the journal entry ${r.made[0].name}`)
  },

  async place_tokens({ actorUuid, count, column, row }, turn, io) {
    const asked = { actorUuid: String(actorUuid), count: Number(count), column: Number(column), row: Number(row) }
    const result = await inViewedScene(turn, io, placeTokensInPage, asked)
    return wrote(result, (r) => `Placed ${r.made.length} ${r.made[0]?.name} token${r.made.length === 1 ? '' : 's'} on ${r.scene}`)
  },

  async set_scene_grid(input, turn, io) {
    const grid = {}
    if (input.type !== undefined) grid.type = GRID_TYPES[input.type]
    for (const key of ['size', 'distance', 'units']) if (input[key] !== undefined) grid[key] = input[key]
    if (grid.type === undefined && input.type !== undefined) return { ok: false, content: `There is no grid type "${input.type}".` }
    const result = await inViewedScene(turn, io, setSceneGridInPage, { grid })
    return wrote(result, (r) => `Set ${r.scene}'s grid to ${gridWords(input, r.grid)}`)
  },

  async add_scene_light({ column, row, bright, dim, color }, turn, io) {
    const data = { config: { bright: Number(bright), dim: Number(dim), ...(color ? { color: String(color) } : {}) } }
    const result = await inViewedScene(turn, io, addToSceneInPage, { kind: 'AmbientLight', column: Number(column), row: Number(row), data })
    return wrote(result, (r) => `Added a light to ${r.scene}`)
  },

  async add_scene_note({ column, row, label, journalUuid }, turn, io) {
    const data = { text: String(label), ...(journalUuid ? { journalUuid: String(journalUuid) } : {}) }
    const result = await inViewedScene(turn, io, addToSceneInPage, { kind: 'Note', column: Number(column), row: Number(row), data })
    return wrote(result, (r) => `Pinned the note ${label} to ${r.scene}`)
  },
}
