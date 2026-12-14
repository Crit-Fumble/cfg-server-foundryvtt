/**
 * The tools of a game system with no adapter of its own, on a turn a persona runs (persona-combat.mjs): roll a dice formula
 * in the chat, and take one of the turn's rolls off a token's hit points, where the system keeps its tokens' main bar
 * (`primaryTokenAttribute`). Undoing them deletes the roll's message and puts the hit points back, while nothing has
 * changed them since.
 */
import { MODULE_ID } from '../persona-chat.mjs'
import { selfName } from './common.mjs'

/** In the page: a dice formula rolled by Foundry and posted as the combatant. */
export async function rollInPage({ sceneId, tokenId, formula, label, flags }) {
  const token = globalThis.game.scenes.get(sceneId)?.tokens.get(tokenId)
  if (!token) return { error: 'Your combatant’s token is gone.' }
  const roll = await new globalThis.Roll(formula).evaluate()
  const message = await roll.toMessage({ speaker: globalThis.ChatMessage.getSpeaker({ token }), flavor: label, flags })
  return { total: roll.total, messageId: message.id, uuid: message.uuid }
}

/** In the page: `amount` taken off a token's hit points, down to 0. */
export async function applyDamageInPage({ sceneId, tokenId, amount }) {
  const game = globalThis.game
  const actor = game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor
  if (!actor) return { error: 'No token on the scene has that id.' }
  const path = game.system.primaryTokenAttribute
  if (!path) return { error: 'This game system names no hit points for its tokens.' }
  const hp = String(path).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), actor.system)
  if (typeof hp?.value !== 'number' || !Number.isFinite(hp.value)) return { error: 'That token has no hit points to take damage from.' }
  const key = `system.${path}.value`
  const before = hp.value
  const value = Math.max(0, before - amount)
  await actor.update({ [key]: value })
  return { changed: { uuid: actor.uuid, before: { [key]: before }, after: { [key]: value } }, left: value }
}

/** The generic tools: `(input, turn, io) => { ok, content, undo?, changes? }`. */
export const GENERIC_TOOLS = {
  async roll({ formula, label }, turn, io) {
    const combat = turn.combat
    const flags = { [MODULE_ID]: { persona: turn.stamp } }
    const asked = { sceneId: combat.sceneId, tokenId: combat.tokenId, formula: String(formula), label: String(label), flags }
    const result = await io.inPage(rollInPage, asked)
    if (result.error) return { ok: false, content: result.error }
    combat.rolls[result.messageId] = result.total
    return {
      ok: true,
      content: `${label}: ${result.total} (${formula}). Roll id ${result.messageId}.`,
      undo: [{ op: 'delete', uuid: result.uuid }],
      changes: [`${selfName(combat)} rolled ${label}: ${result.total} (${formula})`],
    }
  },

  async apply_damage({ tokenId, rollId }, turn, io) {
    const combat = turn.combat
    if (!Object.hasOwn(combat.rolls, String(rollId))) return { ok: false, content: 'That is not the id of a roll made this turn.' }
    const amount = combat.rolls[rollId]
    const result = await io.inPage(applyDamageInPage, { sceneId: combat.sceneId, tokenId: String(tokenId), amount })
    if (result.error) return { ok: false, content: result.error }
    delete combat.rolls[rollId]
    const target = combat.names[tokenId] ?? tokenId
    return {
      ok: true,
      content: `${target} took ${amount} damage.`,
      undo: [{ op: 'restore', ...result.changed }],
      changes: [`${selfName(combat)} dealt ${amount} damage to ${target}, leaving ${result.left} hit points`],
    }
  },
}
