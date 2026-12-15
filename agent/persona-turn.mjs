/**
 * One turn of a bot persona in a Foundry world, for the GM who whispered to it. The driver relays the message to core's
 * persona courier, runs each round of tool calls core hands back (persona-tools/run.mjs) and sends their outcomes, until
 * core answers the persona's reply as HTML, which it posts in the world's chat (persona-chat.mjs). A combatant's turn
 * (persona-combat.mjs) is relayed the same way (`relayTurn`). A turn that changed the world posts what it changed even
 * when core stopped answering, so the GM can still undo it: the reply's flags hold the turn's changes, each a sentence
 * for the GM, and the steps that undo them, each naming its change. `/undo` never reaches core (`undoLastTurn`,
 * persona-tools/undo.mjs).
 *
 * Each turn starts with the world's player characters and players (`playerTableInPage`), so core can keep out what a
 * player has not let personas read.
 *
 * `io.courier(path, body)` is one POST to the courier, answering `{ status, data }` (status null when core did not answer);
 * `io.inPage(fn, arg)` runs a function in the world's page. persona-turn.test.mjs runs both against stand-ins.
 */
import { courierVerdict } from './persona-rules.mjs'
import { MODULE_ID, personaMessageHtml, postPersonaMessage } from './persona-chat.mjs'
import { TABLE_CAPS, playerTableInPage } from './persona-tools/read.mjs'
import { GM_HELP_TOOLS, runToolCall } from './persona-tools/run.mjs'
import { undoLastTurnInPage, undoText } from './persona-tools/undo.mjs'

/** The courier's bound on a message; a longer one is cut, not dropped. */
export const MAX_TURN_CONTENT = 4000
/** Core ends a turn sooner; this holds the driver if it did not. */
export const MAX_ROUNDS = 8
/** What the GM reads when core stopped answering after the turn changed the world. */
const STOPPED_LINE = 'I stopped before I could answer.'

/**
 * Relays a turn to core (`first`: the courier path and body that start it) and runs each round of calls core hands back
 * with `tools`, until core answers a reply or stops answering. `turn` is what each tool reads of the turn; its `stamp`
 * is set from core's first answer. Answers the courier's last verdict and status, the reply's HTML (null when there is none),
 * whether core says to hold, and the turn's undo steps and lines for the GM.
 */
export async function relayTurn(first, turn, tools, io) {
  let answer = await io.courier(first.path, first.body)
  let verdict = courierVerdict(answer.status)
  let rounds = 0
  const undo = []
  const changes = []
  while (verdict === 'ok') {
    const { personaId, turnId, calls } = answer.data ?? {}
    if (typeof turnId !== 'string' || typeof personaId !== 'string') {
      verdict = 'fault'
      break
    }
    turn.stamp = { personaId, turnId }
    if (!Array.isArray(calls) || calls.length === 0 || rounds >= MAX_ROUNDS) break
    rounds += 1
    const outcomes = []
    for (const call of calls) {
      const ran = await runToolCall(call, turn, io, tools)
      outcomes.push(ran.outcome)
      undo.push(...ran.undo.map((step) => ({ ...step, change: changes.length + (Number.isInteger(step.change) ? step.change : 0) })))
      changes.push(...ran.changes)
    }
    answer = await io.courier(`turns/${encodeURIComponent(turn.stamp.turnId)}/outcomes`, { outcomes })
    verdict = courierVerdict(answer.status)
  }
  const replyHtml = verdict === 'ok' && typeof answer.data?.replyHtml === 'string' ? answer.data.replyHtml : null
  const hold = verdict === 'ok' && answer.data?.hold === true
  return { verdict, status: answer.status, rounds, replyHtml, hold, stamp: turn.stamp, undo, changes }
}

/**
 * Posts a turn's reply, with what it changed and the steps that undo it, to `speakerUserId` (if any) and the world's
 * human GMs (persona-chat.mjs). `text`, the driver's own words, stands in for a turn with no reply. Answers whether it
 * posted: with none of them in the world it does not.
 */
export async function postTurnReply(relayed, speakerUserId, io) {
  const { replyHtml, text = STOPPED_LINE, changes, undo, stamp } = relayed
  const { messageId } = await postPersonaMessage(io, {
    content: personaMessageHtml({ replyHtml, text, changes, undoable: undo.length > 0 }),
    speakerUserId,
    flags: { [MODULE_ID]: { persona: { ...stamp, ai: true }, changes, undo, undone: false } },
  })
  return messageId !== null
}

/**
 * @param {{ messageId: string, authorId: string, authorRole: number, content: string }} message a GM's whisper
 * @returns {Promise<{ verdict: string, status: number|null, rounds: number, posted: boolean }>} `verdict` is the courier's last
 */
export async function runPersonaTurn(message, io) {
  const speakerUserId = message.authorId
  const sent = {
    messageId: message.messageId,
    speakerUserId,
    speakerRole: Number(message.authorRole),
    content: message.content.slice(0, MAX_TURN_CONTENT),
    table: await io.inPage(playerTableInPage, TABLE_CAPS),
  }
  const relayed = await relayTurn({ path: 'turns', body: sent }, { speakerUserId, stamp: null }, GM_HELP_TOOLS, io)
  const { verdict, status, rounds } = relayed
  if (relayed.replyHtml === null && relayed.changes.length === 0) return { verdict, status, rounds, posted: false }
  return { verdict, status, rounds, posted: await postTurnReply(relayed, speakerUserId, io) }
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
