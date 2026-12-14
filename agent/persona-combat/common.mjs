/**
 * The tools every game system's combatant has on a turn a persona runs (persona-combat.mjs): move its token, say a line,
 * end its turn. Each `*InPage` function runs in the world's page as the persona's Foundry user, from its globals alone.
 *
 * `turn.combat` is the turn's context (persona-combat/state.mjs) and what the turn has used: the movement it has spent,
 * its marked targets, its rolls. Each change is a sentence for the GMs that names the combatant, the thing and the place
 * ("Goblin 2 moved 6 squares toward the ford"), never an id, and the `/undo` answer repeats it. Each change answers what
 * undoing it takes (persona-tools/undo.mjs): a move and a turn's end are put back only while nothing has changed them since.
 */
import { MODULE_ID, personaMessageHtml } from '../persona-chat.mjs'

/** How near, in squares, a token or a note on the scene names where a move ends ("toward the ford"). */
export const NEAR_SQUARES = 3

/**
 * In the page: a token moved to a grid square in a straight line, within `budget` of the scene's units, past no wall.
 * Answers what it ended nearest, within `near` squares: another visible token (`tokenId`) or a scene note (`label`).
 */
export async function moveTokenInPage({ sceneId, tokenId, column, row, budget, near }) {
  const scene = globalThis.game.scenes.get(sceneId)
  const token = scene?.tokens.get(tokenId)
  if (!token) return { error: 'Your combatant’s token is gone.' }
  const SQUARE = 1
  if (scene.grid.type !== SQUARE) return { error: 'I move a combatant only on a square grid; the GM can move it.' }
  const size = scene.grid.size
  const dims = scene.dimensions
  const [w, h] = [token.width ?? 1, token.height ?? 1]
  const [columns, rows] = [Math.round(dims.sceneWidth / size), Math.round(dims.sceneHeight / size)]
  if (column + w > columns || row + h > rows) return { error: `That square is past the scene’s edge: it is ${columns} columns by ${rows} rows.` }
  const to = { x: dims.sceneX + column * size, y: dims.sceneY + row * size }
  if (to.x === token.x && to.y === token.y) return { error: 'Your combatant is already there.' }
  const center = (p) => ({ x: p.x + (w * size) / 2, y: p.y + (h * size) / 2 })
  const units = scene.grid.units ?? ''
  const distance = Math.round(scene.grid.measurePath([center(token), center(to)]).distance * 10) / 10
  if (distance > budget) return { error: `That is ${distance} ${units} away, and it has ${budget} ${units} of movement left this turn.` }

  const canvas = globalThis.canvas
  const move = globalThis.CONFIG?.Canvas?.polygonBackends?.move
  if (canvas?.ready !== true || canvas.scene?.id !== scene.id || typeof move?.testCollision !== 'function') {
    return { error: 'I cannot read this scene’s walls, so I cannot move your combatant; the GM can.' }
  }
  if (move.testCollision(center(token), center(to), { type: 'move', mode: 'any' })) return { error: 'A wall is in the way.' }
  const overlaps = (t) =>
    t.id !== token.id && t.x < to.x + w * size && t.x + (t.width ?? 1) * size > to.x && t.y < to.y + h * size && t.y + (t.height ?? 1) * size > to.y
  if (Array.from(scene.tokens.contents ?? scene.tokens).some(overlaps)) return { error: 'Another token is in that square.' }

  const end = center(to)
  const squaresFrom = (p) => Math.max(Math.abs(p.x - end.x), Math.abs(p.y - end.y)) / size
  const centerOf = (t) => ({ x: t.x + ((t.width ?? 1) * size) / 2, y: t.y + ((t.height ?? 1) * size) / 2 })
  const landmarks = [
    ...Array.from(scene.tokens.contents ?? scene.tokens)
      .filter((t) => t.id !== token.id && !t.hidden && t.actor)
      .map((t) => ({ tokenId: t.id, squares: squaresFrom(centerOf(t)), order: 0 })),
    ...Array.from(scene.notes?.contents ?? scene.notes ?? [])
      .map((n) => ({ label: String(n.label ?? n.text ?? '').trim().slice(0, 80), squares: squaresFrom(n), order: 1 }))
      .filter((n) => n.label),
  ]
    .filter((l) => l.squares <= near)
    .sort((a, b) => a.squares - b.squares || a.order - b.order || String(a.tokenId ?? a.label).localeCompare(String(b.tokenId ?? b.label)))
  const nearest = landmarks[0] ? (landmarks[0].tokenId ? { tokenId: landmarks[0].tokenId } : { label: landmarks[0].label }) : null

  const before = { x: token.x, y: token.y }
  // Foundry marks the object it is given with the document's id; the undo step keeps `to` as the move left it.
  await token.update({ ...to })
  return { distance, units, nearest, moved: { uuid: token.uuid, before, after: to } }
}

/** In the page: a line said aloud as the combatant's token, to the whole table. `html` is already escaped and labeled. */
export async function sayInPage({ sceneId, tokenId, html, flags }) {
  const token = globalThis.game.scenes.get(sceneId)?.tokens.get(tokenId)
  if (!token) return { error: 'Your combatant’s token is gone.' }
  const ChatMessage = globalThis.ChatMessage
  const style = globalThis.CONST?.CHAT_MESSAGE_STYLES?.IC
  const message = await ChatMessage.create({ content: html, speaker: ChatMessage.getSpeaker({ token }), flags, ...(style ? { style } : {}) })
  return { uuid: message.uuid }
}

/** In the page: the fight moves on from the combatant, if it is still its turn. */
export async function endTurnInPage({ combatId, combatantId }) {
  const combat = globalThis.game.combats.get(combatId)
  if (!combat || combat.combatant?.id !== combatantId) return { error: 'Its turn has already passed.' }
  const before = { turn: combat.turn, round: combat.round }
  await combat.nextTurn()
  return { changed: { uuid: combat.uuid, before, after: { turn: combat.turn, round: combat.round } } }
}

/** The combatant's name for the GM. */
export const selfName = (combat) => combat.names[combat.tokenId]

/** `n` squares, as the GMs read it. */
export const squaresText = (n) => `${n} square${n === 1 ? '' : 's'}`

/** Each tool every system's combatant has: `(input, turn, io) => { ok, content, undo?, changes? }`. */
export const COMMON_TOOLS = {
  async move({ column, row }, turn, io) {
    const combat = turn.combat
    const budget = Math.max(0, combat.speed - combat.moved)
    const asked = { sceneId: combat.sceneId, tokenId: combat.tokenId, column: Number(column), row: Number(row), budget, near: NEAR_SQUARES }
    const result = await io.inPage(moveTokenInPage, asked)
    if (result.error) return { ok: false, content: result.error }
    combat.moved += result.distance
    const left = Math.max(0, combat.speed - combat.moved)
    const { nearest } = result
    const landmark = nearest?.tokenId ? (combat.names[nearest.tokenId] ?? 'another token') : nearest?.label
    const where = landmark ? `toward ${landmark}` : `to column ${column}, row ${row}`
    const squares = combat.squareDistance > 0 ? Math.round((result.distance / combat.squareDistance) * 10) / 10 : null
    const far = squares === null ? `${result.distance} ${result.units}` : squaresText(squares)
    return {
      ok: true,
      content: `Moved ${result.distance} ${result.units}; ${left} ${result.units} of movement left this turn.`,
      undo: [{ op: 'restore', ...result.moved }],
      changes: [`${selfName(combat)} moved ${far} ${where}`],
    }
  },

  async say({ text }, turn, io) {
    const combat = turn.combat
    const flags = { [MODULE_ID]: { persona: { ...turn.stamp, ai: true } } }
    const result = await io.inPage(sayInPage, { sceneId: combat.sceneId, tokenId: combat.tokenId, html: personaMessageHtml({ text: String(text) }), flags })
    if (result.error) return { ok: false, content: result.error }
    return { ok: true, content: 'Said.', undo: [{ op: 'delete', uuid: result.uuid }], changes: [`${selfName(combat)} said “${text}”`] }
  },

  async end_turn(_input, turn, io) {
    const combat = turn.combat
    const result = await io.inPage(endTurnInPage, { combatId: combat.combatId, combatantId: combat.combatantId })
    if (result.error) return { ok: false, content: result.error }
    return { ok: true, content: 'Turn ended.', undo: [{ op: 'restore', ...result.changed }], changes: [`${selfName(combat)} ended its turn`] }
  },
}
