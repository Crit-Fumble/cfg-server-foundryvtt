/**
 * Runs one tool call that core handed a persona's driver, in the world's page as the persona's Foundry user, and answers
 * its outcome for core to send the persona's model: text, clipped to MAX_OUTCOME_CHARS, and for a document read the non-GM
 * users who own it. A call that changes the world
 * also answers what undoing it takes (`undo`) and a sentence for the GM for each thing it changed (`changes`); each undo
 * step undoes the call's first change, or the one it names (`change`, an index into the call's own `changes`). Each kind
 * of tool sits beside this file.
 *
 * An outcome goes to core and on to the persona's model alone: the driver never logs it.
 */

import { COMBAT_GM_TOOLS } from './combat.mjs'
import { READ_TOOLS } from './read.mjs'
import { WRITE_TOOLS } from './write.mjs'

/** Below the courier's bound on an outcome. */
export const MAX_OUTCOME_CHARS = 6000

export function clip(text, max = MAX_OUTCOME_CHARS) {
  const s = String(text)
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`
}

/** Each tool of a GM's whisper turn by name: `(input, turn, io) => { ok, content, undo?, changes? }`. */
export const GM_HELP_TOOLS = { ...READ_TOOLS, ...WRITE_TOOLS, ...COMBAT_GM_TOOLS }

/** What Foundry or the page said, without Playwright's wrapping or a stack. */
function refusalOf(err) {
  const firstLine = String(err?.message ?? err).split('\n')[0]
  return firstLine.replace(/^page\.evaluate: /, '').replace(/^\w*Error: /, '').slice(0, 300)
}

/**
 * @param {{ id: string, name: string, input: object }} call as core checked it
 * @param {{ speakerUserId: string|null, stamp: { personaId: string, turnId: string } }} turn
 * @param {{ inPage: (fn: Function, arg: object) => Promise<any> }} io
 * @param {Record<string, Function>} tools what the turn offers
 * @returns {Promise<{ outcome: { id: string, ok: boolean, content: string }, undo: object[], changes: string[] }>}
 */
export async function runToolCall(call, turn, io, tools = GM_HELP_TOOLS) {
  const id = String(call?.id)
  const tool = Object.hasOwn(tools, call?.name) ? tools[call.name] : null
  if (!tool) {
    const content = `This driver has no tool named ${JSON.stringify(String(call?.name).slice(0, 64))}.`
    return { outcome: { id, ok: false, content }, undo: [], changes: [] }
  }
  try {
    const result = await tool(call.input ?? {}, turn, io)
    const outcome = { id, ok: result.ok, content: clip(result.content), ...(Array.isArray(result.owners) ? { owners: result.owners } : {}) }
    return { outcome, undo: result.undo ?? [], changes: result.changes ?? [] }
  } catch (err) {
    return { outcome: { id, ok: false, content: clip(`The world refused it: ${refusalOf(err)}`) }, undo: [], changes: [] }
  }
}
