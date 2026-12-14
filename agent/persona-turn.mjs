/**
 * One turn of a bot persona in a Foundry world, for the GM who whispered to it. The driver relays the message to core's
 * persona courier, runs each round of tool calls core hands back (persona-tools/run.mjs) and sends their outcomes, until
 * core answers the persona's reply as HTML, which it posts in the world's chat (persona-chat.mjs). A turn that changed the world
 * posts what it changed even when core stopped answering, so the GM can still undo it: the reply's flags hold the turn's
 * changes, each a sentence for the GM, and the steps that undo them, each naming its change. `/undo` never reaches core
 * (`undoLastTurn`, persona-tools/undo.mjs).
 *
 * `io.courier(path, body)` is one POST to the courier, answering `{ status, data }` (status null when core did not answer);
 * `io.inPage(fn, arg)` runs a function in the world's page. persona-turn.test.mjs runs both against stand-ins.
 */
import { courierVerdict } from './persona-rules.mjs'
import { MODULE_ID, personaMessageHtml, postPersonaMessage } from './persona-chat.mjs'
import { runToolCall } from './persona-tools/run.mjs'
import { undoLastTurnInPage, undoText } from './persona-tools/undo.mjs'

/** The courier's bound on a message; a longer one is cut, not dropped. */
export const MAX_TURN_CONTENT = 4000
/** Core ends a turn sooner; this holds the driver if it did not. */
export const MAX_ROUNDS = 8
/** What the GM reads when core stopped answering after the turn changed the world. */
const STOPPED_LINE = 'I stopped before I could answer.'

/**
 * @param {{ messageId: string, authorId: string, authorRole: number, content: string }} message a GM's whisper
 * @returns {Promise<{ verdict: string, status: number|null, rounds: number, posted: boolean }>} `verdict` is the courier's last
 */
export async function runPersonaTurn(message, io) {
  const speakerUserId = message.authorId
  const sent = { messageId: message.messageId, speakerUserId, speakerRole: Number(message.authorRole), content: message.content.slice(0, MAX_TURN_CONTENT) }
  let answer = await io.courier('turns', sent)
  let verdict = courierVerdict(answer.status)
  let stamp = null
  let rounds = 0
  const undo = []
  const changes = []
  while (verdict === 'ok') {
    const { personaId, turnId, calls } = answer.data ?? {}
    if (typeof turnId !== 'string' || typeof personaId !== 'string') {
      verdict = 'fault'
      break
    }
    stamp = { personaId, turnId }
    if (!Array.isArray(calls) || calls.length === 0 || rounds >= MAX_ROUNDS) break
    rounds += 1
    const outcomes = []
    for (const call of calls) {
      const ran = await runToolCall(call, { speakerUserId, stamp }, io)
      outcomes.push(ran.outcome)
      undo.push(...ran.undo.map((step) => ({ ...step, change: changes.length })))
      changes.push(...ran.changes)
    }
    answer = await io.courier(`turns/${encodeURIComponent(turnId)}/outcomes`, { outcomes })
    verdict = courierVerdict(answer.status)
  }

  const replyHtml = verdict === 'ok' && typeof answer.data?.replyHtml === 'string' ? answer.data.replyHtml : null
  if (replyHtml === null && changes.length === 0) return { verdict, status: answer.status, rounds, posted: false }
  const { messageId } = await postPersonaMessage(io, {
    content: personaMessageHtml({ replyHtml, text: STOPPED_LINE, changes, undoable: undo.length > 0 }),
    speakerUserId,
    flags: { [MODULE_ID]: { persona: { ...stamp, ai: true }, changes, undo, undone: false } },
  })
  return { verdict, status: answer.status, rounds, posted: messageId !== null }
}

/** A GM's `/undo`: the persona's latest turn that changed the world is undone, and the persona says what it undid and what it left. */
export async function undoLastTurn(message, io) {
  const result = await io.inPage(undoLastTurnInPage, { scope: MODULE_ID })
  await postPersonaMessage(io, {
    content: personaMessageHtml({ text: undoText(result) }),
    speakerUserId: message.authorId,
    flags: { [MODULE_ID]: { persona: { turnId: result.turnId ?? null, ai: true }, changes: [], undo: [], undone: false } },
  })
  return result
}
