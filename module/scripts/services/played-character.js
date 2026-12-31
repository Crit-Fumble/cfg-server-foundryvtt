/**
 * services/played-character.js — a player's own character, sent to the platform so they can read its sheet there while
 * this server is stopped.
 *
 * A game system works out most of a sheet's numbers in the browser alone, and Foundry saves none of them. So a player's
 * page sends what it shows of the one character that player plays, and nothing else of the world, to
 * `cfg-character.json` on this server's own host. The platform keeps it on that player's own sheet, by the sign-in the
 * browser already sends. Nothing is written into the world, and nothing comes back.
 *
 * Its cost: a request of about 20 KB once the page is ready, and one after the character changes, at most every 30 s.
 * With no change there is no request, no timer and no work. A GM's page, a guest's, and that of a player with no
 * character send nothing, and one tab per browser sends (services/tab-lock.js).
 */

'use strict'

import { actorValues } from './sheet-values.js'
import { tabTurn } from './tab-lock.js'

const ROUTE = 'cfg-character.json'
const VERSION = 1
const FLAGS = 'crit-fumble-core'

/** The changes of one turn come one after another: this long after the first, they go together. */
export const SETTLE_MS = 3_000
export const EVERY_MS = 30_000
/** After this many requests in a row with no answer, it waits for the next change. */
export const TRIES = 3

const isMember = (user) => Boolean(user?.flags?.[FLAGS]?.coreUserId || user?.flags?.[FLAGS]?.platformUserId)

/** Whether a document is the actor, or on it: an item, an effect, or an effect of an item. */
function isOn(doc, actor) {
  for (let at = doc; at; at = at.parent) if (at === actor) return true
  return false
}

async function zip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(stream).blob()
}

/** `sent`; `again` for no answer, or one that may change; `stop` for one that will not. */
async function post(text) {
  try {
    const body = await zip(text)
    const headers = { 'content-type': 'application/gzip' }
    // scan-ok fetch-url: a constant path under this page's own route prefix, so always this server's own origin.
    const res = await fetch(foundry.utils.getRoute(ROUTE), { method: 'POST', body, headers, cache: 'no-store', credentials: 'same-origin' })
    if (res.ok) return 'sent'
    return res.status === 429 || res.status >= 500 ? 'again' : 'stop'
  } catch {
    return 'again'
  }
}

function watch() {
  let timer = null
  let isSending = false
  let isChanged = false
  let isStopped = false
  let failures = 0
  let lastAt = -Infinity
  let lastSent = null

  /** Sends the character as it is now, unless the platform has it so already. */
  async function send() {
    const actor = game.user.character
    // A page cut off from its world shows what it last had. It sends once it is back.
    if (!actor || game.socket?.connected === false) return 'sent'
    const text = JSON.stringify({ version: VERSION, world: game.world.id, actor: await actorValues(actor) })
    if (text === lastSent) return 'sent'
    lastAt = Date.now()
    const answer = await post(text)
    if (answer === 'sent') lastSent = text
    return answer
  }

  function soon() {
    isChanged = true
    if (isStopped || isSending || timer !== null) return
    timer = setTimeout(run, Math.max(SETTLE_MS, lastAt + EVERY_MS - Date.now()))
  }

  async function run() {
    timer = null
    isSending = true
    isChanged = false
    const answer = await send().catch((err) => {
      console.warn('CFG Core | could not read your character for its sheet on the platform:', err?.message || err)
      return 'unread'
    })
    isSending = false
    isStopped = answer === 'stop'
    failures = answer === 'again' ? failures + 1 : 0
    if (isChanged || (answer === 'again' && failures < TRIES)) soon()
  }

  const again = () => {
    failures = 0
    soon()
  }
  const onChange = (doc) => {
    if (game.user.character && isOn(doc, game.user.character)) again()
  }
  for (const verb of ['create', 'update', 'delete']) for (const name of ['Item', 'ActiveEffect']) Hooks.on(`${verb}${name}`, onChange)
  Hooks.on('updateActor', onChange)
  game.socket?.on('connect', again)
  Hooks.on('updateUser', (user, changes) => {
    if (user === game.user && 'character' in changes) again()
  })
  soon()
}

/** Sends the character this page's player plays, now and after each change to it. Called once, when Foundry is ready. */
export function sendPlayedCharacter() {
  if (game.user?.isGM || !isMember(game.user) || typeof CompressionStream !== 'function') return
  tabTurn(`${game.world?.id}:${game.user.id}:character`).then(watch)
}
