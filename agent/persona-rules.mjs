/**
 * The persona driver's judgments, kept apart from the browser and the network so each is tested on its own
 * (persona-rules.test.mjs): what is addressed to the persona and by whom, which whispers sent while it joined it takes
 * up, which commands it runs itself, whether a human GM is there for it to act beside and when it leaves for want of one,
 * when it has been idle too long, and what core's answer tells it to do.
 */

/** Foundry's Assistant GM role: a human at Assistant or Gamemaster is a GM, whom the persona acts beside and for. */
export const ASSISTANT_ROLE = 3

/** How long the persona waits, once it finds no human GM in its world, before it looks again and leaves: past a GM's page reload. */
export const GM_ABSENT_GRACE_MS = 20_000

/** The platform's own users in a world: its service-GM and every persona. None of them is a human. */
const SERVICE_GM_ID = 'CFGServiceGM0000'
const PERSONA_ID = /^zzzz[0-9a-f]{12}$/

export function isPlatformUser(userId) {
  return userId === SERVICE_GM_ID || PERSONA_ID.test(String(userId))
}

/** Whether a human GM (Assistant or Gamemaster) other than the persona is connected, from Foundry's active users ({ id, role }). */
export function humanGmActive(activeUsers, selfId) {
  return activeUsers.some((u) => u.id !== selfId && u.role >= ASSISTANT_ROLE && !isPlatformUser(u.id))
}

/**
 * Since when the persona has found no human GM in its world ({ connected, activeUsers }): null while one is there, and
 * unchanged while its own page is not connected, which its missed heartbeats judge instead.
 */
export function gmAbsentSince(sinceMs, world, selfId, nowMs) {
  if (!world.connected) return sinceMs
  return humanGmActive(world.activeUsers, selfId) ? null : (sinceMs ?? nowMs)
}

/** Whether the persona has been without a human GM for GM_ABSENT_GRACE_MS, and leaves. */
export function gmGone(sinceMs, nowMs) {
  return sinceMs !== null && nowMs - sinceMs >= GM_ABSENT_GRACE_MS
}

/** Whether a chat message ({ authorId, whisper }) is whispered to the persona by someone else, a person. */
export function isAddressedTo(message, selfId) {
  if (!message?.authorId || message.authorId === selfId || isPlatformUser(message.authorId)) return false
  return Array.isArray(message.whisper) && message.whisper.includes(selfId)
}

/** Whether a message addressed to the persona ({ authorId, authorRole, whisper }) comes from a GM of the world. */
export function isGmRequest(message, selfId) {
  return isAddressedTo(message, selfId) && Number(message.authorRole) >= ASSISTANT_ROLE
}

/** How many of the whispers that reached the world while the driver joined, before its page listened to chat, it takes up. */
export const CATCH_UP_LIMIT = 3

/**
 * Of the whispers that reached the world while the driver joined (`found`, each as the chat hook hands one over, with its
 * `timestamp`), the ones it takes up: a GM's, to it, not relayed already (`relayed`, by message id), oldest first, at most
 * CATCH_UP_LIMIT.
 */
export function catchUpWhispers(found, selfId, relayed) {
  return found
    .filter((m) => isGmRequest(m, selfId) && !relayed.has(m.messageId))
    .sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
    .slice(0, CATCH_UP_LIMIT)
}

/**
 * Whom a persona's message is whispered to: the GM who spoke to it (null when none did) and the world's other GMs
 * (`gmIds`), people only. Never the service-GM, the persona itself or another persona.
 */
export function personaRecipients(speakerUserId, gmIds) {
  return [...new Set([speakerUserId, ...gmIds])].filter((id) => id && !isPlatformUser(id))
}

/** The commands a GM whispers that the driver runs itself, without core: undo the last turn, hold or resume its combatants. */
export const DRIVER_COMMANDS = ['undo', 'hold', 'resume']

/** The driver command a message's text is (`undo`, `hold`, `resume`), alone on its line; or null for anything else. */
export function commandOf(text) {
  const match = /^\/([a-z]+)$/.exec(String(text).trim().toLowerCase())
  return match && DRIVER_COMMANDS.includes(match[1]) ? match[1] : null
}

export function idleExpired(lastActivityMs, nowMs, idleMs) {
  return nowMs - lastActivityMs >= idleMs
}

/**
 * What an answer from core's courier means for the driver: `ok`; `leave` when its token, seat or world is gone;
 * `hold` when no GM is in the world for it; `fault` for a throttle, an error or no answer (`status` null), which the
 * driver counts and never resends.
 */
export function courierVerdict(status) {
  if (status === null) return 'fault'
  if (status >= 200 && status < 300) return 'ok'
  if (status === 401 || status === 403 || status === 410) return 'leave'
  if (status === 409) return 'hold'
  return 'fault'
}
