#!/usr/bin/env node
/**
 * A bot persona's driver: a long-lived headless client the platform starts beside a Foundry container when a GM of the
 * world brings the persona in. It signs in as the persona's own Foundry user. Each message a GM whispers to it becomes a
 * turn (persona-turn.mjs): relayed to the platform's persona courier from this process, never from the page, its tool
 * calls run in the world and its reply posted there. So is each turn of a combatant a GM handed the persona
 * (persona-combat.mjs). A whispered `/undo` undoes the persona's last turn that changed the world, `/hold` and
 * `/resume` pause and restart its combatants, and a distance answers its question of how far a combatant moves, here
 * alone. The model and its key stay with the platform. Its Foundry user shows as active a few seconds before its page
 * listens to chat, so once it listens it takes up the whispers that reached the world since it began signing in
 * (catchUpWhispers), each message only once.
 *
 * It acts only while a human GM (an Assistant or a Gamemaster) is connected, and only for a GM's whisper or a combatant a
 * GM handed it (persona-rules.mjs), and the platform checks again. It leaves at the first heartbeat that finds no human GM
 * in the world and none back GM_ABSENT_GRACE_MS later, after IDLE_MS with nothing whispered to it and no turn of its
 * combatants, when the courier says its token, seat or world is gone, or after MAX_MISSED_BEATS heartbeats with its
 * world's socket down or the courier silent. It never POSTs /quit
 * (that stops the world for everyone); it closes its browser. It logs ids and counts, never what was said or found.
 *
 * Config is the launcher's env. CORE_API_KEY is a token for the courier routes alone.
 */
import { joinWorld, launchDriverBrowser } from './foundry-join.mjs'
import { MODULE_ID, whispersSinceInPage } from './persona-chat.mjs'
import { combatRunner, forwardCombatTurnsInPage } from './persona-combat.mjs'
import {
  GM_ABSENT_GRACE_MS,
  catchUpWhispers,
  commandOf,
  courierVerdict,
  gmAbsentSince,
  gmGone,
  humanGmActive,
  idleExpired,
  isGmRequest,
} from './persona-rules.mjs'
import { runPersonaTurn, undoLastTurn } from './persona-turn.mjs'

const env = (k, d) => process.env[k] ?? d
const FOUNDRY_URL = env('FOUNDRY_URL', '').replace(/\/$/, '')
const USERID = env('PERSONA_USERID')
const PASSWORD = env('PERSONA_PASSWORD')
const CORE_API_URL = env('CORE_API_URL', '').replace(/\/$/, '')
const CORE_API_KEY = env('CORE_API_KEY', '')
const IDLE_MS = Number(env('IDLE_MS', String(20 * 60_000)))
const HEARTBEAT_MS = Number(env('HEARTBEAT_MS', '60000'))
const REQUEST_TIMEOUT_MS = 20_000
/** A turn's courier call waits on the persona's model, which the platform gives a minute and one retry. */
const TURN_REQUEST_TIMEOUT_MS = 150_000
const MAX_MISSED_BEATS = 5

if (!FOUNDRY_URL || !USERID || !PASSWORD || !CORE_API_URL || !CORE_API_KEY || !(IDLE_MS > 0) || !(HEARTBEAT_MS > 0)) {
  console.error('persona driver: missing env (need FOUNDRY_URL, PERSONA_USERID, PERSONA_PASSWORD, CORE_API_URL, CORE_API_KEY)')
  process.exit(2)
}

/** One POST to the courier: its status and data, or a null status when it did not answer. Never resent. */
async function courier(path, body = {}) {
  const timeout = path.startsWith('turns') ? TURN_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
  try {
    const res = await fetch(`${CORE_API_URL}/api/v1/foundry/persona-driver/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${CORE_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    const json = res.ok ? await res.json().catch(() => null) : null
    return { status: res.status, data: json?.data ?? null }
  } catch {
    return { status: null, data: null }
  }
}

/** In the page, once per document: hand each chat message this user receives to the driver, its content as text. */
function forwardChatMessages() {
  if (globalThis.cfgPersonaHooked) return
  globalThis.cfgPersonaHooked = true
  globalThis.Hooks.on('createChatMessage', (message) => {
    const author = message.author ?? message.user ?? null
    const html = String(message.content ?? '')
    globalThis.cfgPersonaChat({
      messageId: message.id,
      authorId: author?.id ?? null,
      authorRole: author?.role ?? null,
      whisper: Array.from(message.whisper ?? []),
      content: new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '',
    })
  })
}

/** In the page: whether the world's socket is up, and who is connected. */
function worldState() {
  const game = globalThis.game
  return {
    connected: game?.ready === true && game.socket?.connected !== false,
    activeUsers: (game?.users?.filter((u) => u.active) ?? []).map((u) => ({ id: u.id, role: u.role })),
  }
}

let leaving = null
let wake = () => {}
function leave(reason) {
  leaving ??= reason
  wake()
}
const nap = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    wake = () => {
      clearTimeout(timer)
      resolve()
    }
  })
process.on('SIGTERM', () => leave('stopped by the platform'))

let lastActivity = Date.now()
let turns = Promise.resolve()
/** The persona's combatants, once its page is open (persona-combat.mjs). */
let combat = null

/** A GM's whisper: a turn, run while a human GM is in the world. */
async function takeTurn(page, message) {
  lastActivity = Date.now()
  if (!message.content.trim()) return
  const { activeUsers } = await page.evaluate(worldState)
  if (!humanGmActive(activeUsers, USERID)) {
    console.log(`persona driver: message ${message.messageId} held: no human GM in the world`)
    return
  }
  const io = { courier, inPage: (fn, arg) => page.evaluate(fn, arg) }
  const command = commandOf(message.content)
  if (command === 'undo') {
    const undone = await undoLastTurn(message, io)
    lastActivity = Date.now()
    const what = undone.found ? `${undone.undone.length} change(s) undone, ${undone.left.length} left as they are` : 'nothing to undo'
    console.log(`persona driver: message ${message.messageId}: undo, ${what}`)
    return
  }
  if (command === 'hold' || command === 'resume') {
    await combat.setHeld(command === 'hold', message.authorId)
    console.log(`persona driver: message ${message.messageId}: ${command}`)
    return
  }
  const answered = await combat.answer(message)
  if (answered) {
    lastActivity = Date.now()
    console.log(`persona driver: message ${message.messageId}: a GM said how far a combatant moves; its turn: ${answered.turn.verdict}`)
    if (answered.turn.verdict === 'leave') leave(`the courier answered ${answered.turn.status} to a combat turn`)
    return
  }
  const turn = await runPersonaTurn(message, io)
  lastActivity = Date.now()
  console.log(`persona driver: message ${message.messageId}: ${turn.rounds} round(s) of calls, ${turn.posted ? 'answered' : 'no answer posted'}`)
  if (turn.verdict === 'leave') return leave(`the courier answered ${turn.status} to a turn`)
  if (turn.verdict !== 'ok') console.log(`persona driver: message ${message.messageId} ended early (${turn.verdict}, ${turn.status ?? 'no answer'})`)
}

/** The fight reached a combatant the persona runs: its turn, once, while a human GM is in the world and it is not held. */
async function takeCombatTurn(cue) {
  const turn = await combat.take(cue)
  if (turn.verdict === 'seen') return
  lastActivity = Date.now()
  const outcomes = { held: 'held', 'no-gm': 'held: no human GM in the world', asked: 'held until a GM says how far it moves' }
  const said = outcomes[turn.verdict] ?? (turn.skipped ? `skipped, ${turn.skipped}` : `${turn.verdict}${turn.hold ? ', holding' : ''}`)
  console.log(`persona driver: combatant ${cue.combatantId}: ${said}`)
  if (turn.verdict === 'leave') leave(`the courier answered ${turn.status} to a combat turn`)
}

const browser = await launchDriverBrowser()
let code = 0
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  page.on('close', () => leave('its page closed'))
  page.on('crash', () => leave('its page crashed'))
  const gmPresent = async () => humanGmActive((await page.evaluate(worldState)).activeUsers, USERID)
  combat = combatRunner({ courier, inPage: (fn, arg) => page.evaluate(fn, arg) }, { selfId: USERID, gmPresent })
  const relayed = new Set()
  const relay = (message) => {
    if (!isGmRequest(message, USERID) || relayed.has(message.messageId)) return
    relayed.add(message.messageId)
    turns = turns.then(() => takeTurn(page, message)).catch((err) => console.warn(`persona driver: a message failed: ${err?.message ?? err}`))
  }
  await page.exposeFunction('cfgPersonaChat', relay)
  await page.exposeFunction('cfgPersonaCombat', (cue) => {
    turns = turns.then(() => takeCombatTurn(cue)).catch((err) => console.warn(`persona driver: a combat turn failed: ${err?.message ?? err}`))
  })
  const hookAll = async () => {
    await page.evaluate(forwardChatMessages)
    await page.evaluate(forwardCombatTurnsInPage, { scope: MODULE_ID })
  }

  const signingInSince = Date.now()
  await joinWorld(page, { foundryUrl: FOUNDRY_URL, userId: USERID, password: PASSWORD })
  const ready = () => page.waitForFunction((id) => globalThis.game?.ready === true && globalThis.game.user?.id === id, USERID, { timeout: 90_000 })
  await ready()
  await hookAll()
  const sentWhileJoining = await page.evaluate(whispersSinceInPage, { since: signingInSince }).catch((err) => {
    console.warn(`persona driver: could not read the whispers sent while it joined: ${err?.message ?? err}`)
    return []
  })
  const caught = catchUpWhispers(sentWhileJoining, USERID, relayed)
  for (const message of caught) relay(message)
  if (caught.length > 0) console.log(`persona driver: takes up ${caught.length} whisper(s) sent while it joined`)
  // A world that reloads its clients (a setting that asks for it) gets the hooks again once it is ready.
  page.on('load', () => {
    ready()
      .then(hookAll)
      .catch(() => {})
  })
  console.log(`persona driver: ${USERID} is in the world`)

  let missed = 0
  let gmAbsent = null
  while (!leaving) {
    if (idleExpired(lastActivity, Date.now(), IDLE_MS)) {
      leave('nothing was whispered to it and none of its combatants had a turn')
      break
    }
    const state = await page.evaluate(worldState).catch(() => ({ connected: false, activeUsers: [] }))
    gmAbsent = gmAbsentSince(gmAbsent, state, USERID, Date.now())
    if (gmGone(gmAbsent, Date.now())) {
      leave('no human GM is in the world')
      break
    }
    const { status } = await courier('heartbeat')
    const verdict = courierVerdict(status)
    if (verdict === 'leave') {
      leave(`the courier answered ${status} to its heartbeat`)
      break
    }
    missed = verdict === 'ok' && state.connected ? 0 : missed + 1
    if (missed >= MAX_MISSED_BEATS) leave('its world or the courier stopped answering')
    else await nap(gmAbsent === null ? HEARTBEAT_MS : GM_ABSENT_GRACE_MS)
  }
} catch (err) {
  console.error('persona driver failed:', err?.message ?? err)
  code = 1
} finally {
  await turns.catch(() => {})
  console.log(`persona driver: ${USERID} leaves: ${leaving ?? 'it failed'}`)
  await browser.close().catch(() => {})
}
process.exit(code)
