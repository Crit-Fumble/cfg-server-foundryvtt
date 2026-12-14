/**
 * What a bot persona posts in its world's chat: its reply to a GM, with what it changed and how to undo it, as a message
 * whispered to the GM who asked and the world's other human GMs, never to a platform user (persona-rules.mjs). Every
 * message carries the AI label. The reply's body is the
 * HTML core's courier sends, which core's safe renderer built and which is posted as it came; everything the driver
 * writes itself (its own lines, the changes, the AI label) is escaped, so it reaches the page as text.
 *
 * The message's flags under MODULE_ID hold the turn's stamp and, for a turn that changed the world, what undoing it
 * takes (persona-tools/undo.mjs). The world is the only place that is kept.
 */
import { personaRecipients } from './persona-rules.mjs'

/** The module id the persona's messages and changes are flagged under. */
export const MODULE_ID = 'crit-fumble-core'

/** The line under every persona message: it was written by an AI, not a person. */
export const AI_LABEL = 'AI · an automated reply from a bot persona, not a person'

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text as HTML text: each character HTML gives a meaning becomes its entity, so nothing in it is markup. */
export function escapeHtml(text) {
  // scan-ok html-regex: one pass maps each of five single characters to its entity; it takes nothing apart.
  return String(text).replace(/[&<>"']/g, (c) => ESCAPES[c])
}

/** Plain text as HTML paragraphs: a blank line starts a paragraph, a single newline breaks a line. */
export function paragraphsHtml(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

/**
 * A persona message's HTML: its body, the changes its turn made (each a line of text), a pointer to /undo when they can
 * be undone, and the AI label. The body is `replyHtml`, core's HTML for a reply, when there is one, and `text` as
 * paragraphs otherwise.
 */
export function personaMessageHtml({ replyHtml = null, text = '', changes = [], undoable = false }) {
  const parts = [typeof replyHtml === 'string' ? replyHtml : paragraphsHtml(text)]
  if (changes.length > 0) parts.push(`<ul>${changes.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>`)
  if (undoable) parts.push('<p>Whisper <code>/undo</code> to me to undo these changes.</p>')
  parts.push(`<p class="cfg-persona-ai-label"><em>${escapeHtml(AI_LABEL)}</em></p>`)
  return parts.join('')
}

/**
 * In the page: the whispers to this user from others that reached the world at or after `since` (this machine's clock),
 * oldest first, in the shape the driver's chat hook hands one over. They are read from the server: a page takes in no
 * document changes until it is ready, so a whisper sent while it loaded is on the server and not in the page's chat. The
 * server stamps a message with its own clock, the driver's: the driver runs beside it, on the same host.
 */
export async function whispersSinceInPage({ since }) {
  const game = globalThis.game
  const self = game.user.id
  const cls = globalThis.ChatMessage.implementation ?? globalThis.ChatMessage
  const index = await cls.database.get(cls, { query: {}, index: true, indexFields: ['_id', 'timestamp', 'author', 'whisper'] })
  const ids = index.filter((m) => m.timestamp >= since && m.author !== self && (m.whisper ?? []).includes(self)).map((m) => m._id)
  if (ids.length === 0) return []
  const text = (html) => new globalThis.DOMParser().parseFromString(String(html ?? ''), 'text/html').body.textContent ?? ''
  const found = await cls.database.get(cls, { query: { _id__in: ids } })
  return found
    .map((doc) => doc.toObject?.() ?? doc)
    .map((m) => ({
      messageId: m._id,
      authorId: m.author,
      authorRole: game.users.get(m.author)?.role ?? null,
      whisper: [...(m.whisper ?? [])],
      content: text(m.content),
      timestamp: m.timestamp,
    }))
    .sort((a, b) => a.timestamp - b.timestamp)
}

/** In the page: the ids of the world's GMs, Assistants included. */
export function worldGmIdsInPage() {
  return globalThis.game.users.filter((u) => u.isGM).map((u) => u.id)
}

/** In the page: post a message as the persona, whispered to `whisper`. */
export function postPersonaMessageInPage({ content, whisper, flags }) {
  return globalThis.ChatMessage.create({ content, whisper, flags }).then((message) => ({ messageId: message?.id ?? null }))
}

/**
 * Posts a message as the persona, whispered to the GM who spoke and the world's other human GMs (`personaRecipients`).
 * With none of them in the world it posts nothing: a message whispered to no one would be public.
 */
export async function postPersonaMessage(io, { content, speakerUserId, flags }) {
  const whisper = personaRecipients(speakerUserId, await io.inPage(worldGmIdsInPage))
  if (whisper.length === 0) return { messageId: null }
  return io.inPage(postPersonaMessageInPage, { content, whisper, flags })
}
