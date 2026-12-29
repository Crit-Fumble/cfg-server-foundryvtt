/**
 * services/voice-call.js: the world's call, in a hidden frame of its own host.
 *
 * `cfg-voice` on this server's own host sends the frame on to that host with the member's pass, which this page never
 * sees: the call, the microphone and the sound are the frame's. This page only sends it orders (join, open or close the
 * microphone, how loud each person is, which devices, leave) and is told who is in the call and who speaks. The frame joins
 * only when this page says so, so a frame of the same address elsewhere in the game takes nobody's call.
 */

'use strict'

const ASK_ROUTE = 'cfg-voice.json'
const FRAME_ROUTE = 'cfg-voice'
const VERSION = 1
const PROTOCOL = 1
const JOIN_MS = 20_000
const DEVICES_MS = 5_000

/**
 * The running world's call: a name that tells one call from another (`call`), the frame's origin, and that of /channels
 * (`page`), or null from a platform that names none. Null when the world has no call: on a server with no platform around it
 * (404), and for an answer of a version this module does not know. Throws when the platform could not say, so a player is
 * not quietly put on another voice than the rest of the table.
 */
export async function worldCall() {
  // scan-ok fetch-url: a constant path under this page's own route prefix, so always this server's own origin.
  const res = await fetch(foundry.utils.getRoute(ASK_ROUTE), { cache: 'no-store', credentials: 'same-origin' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${ASK_ROUTE} answered ${res.status}`)
  const { version, call, frame, page } = (await res.json()) ?? {}
  const known = version === VERSION && typeof call === 'string' && typeof frame === 'string'
  return known ? { call, frame, page: typeof page === 'string' ? page : null } : null
}

export class VoiceCall {
  /** `heard` maps what the frame says (people, speaking, microphone, voice, sound, left) to a handler. */
  constructor(origin, heard) {
    this.origin = origin
    this.heard = heard
    this.element = null
    this.asks = new Map()
    this.settle = () => {}
    this.listen = (event) => this.#receive(event)
  }

  /** Resolves `{ joined: true }`, or `{ joined: false, reason }`. */
  join() {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle({ joined: false, reason: 'unavailable' }), JOIN_MS)
      this.settle = (answer) => {
        clearTimeout(timer)
        this.settle = () => {}
        if (!answer.joined) this.close()
        resolve(answer)
      }
      window.addEventListener('message', this.listen)
      const frame = document.createElement('iframe')
      frame.id = 'cfg-voice-frame'
      frame.title = 'Crit-Fumble voice'
      frame.tabIndex = -1
      frame.setAttribute('aria-hidden', 'true')
      // 'self' as well: the frame starts at this server's address, and Firefox gives nothing to a frame sent on from an
      // address the line does not name.
      const both = `'self' ${this.origin}`
      frame.allow = `microphone ${both}; autoplay ${both}; speaker-selection ${both}`
      frame.style.cssText = 'position:fixed;width:1px;height:1px;left:0;bottom:0;border:0;opacity:0;pointer-events:none'
      frame.src = foundry.utils.getRoute(FRAME_ROUTE)
      document.body.append(frame)
      this.element = frame
    })
  }

  send(type, data = {}) {
    this.element?.contentWindow?.postMessage({ cfgVoice: PROTOCOL, type, ...data }, this.origin)
  }

  /** The devices as the frame's host names them: a browser gives each site its own ids. */
  devices() {
    const ask = foundry.utils.randomID()
    return new Promise((resolve) => {
      const done = (list) => {
        clearTimeout(timer)
        this.asks.delete(ask)
        resolve(list)
      }
      const timer = setTimeout(() => done({ microphones: {}, speakers: {} }), DEVICES_MS)
      this.asks.set(ask, done)
      this.send('devices', { ask })
    })
  }

  close() {
    this.settle({ joined: false, reason: 'closed' })
    window.removeEventListener('message', this.listen)
    this.element?.remove()
    this.element = null
  }

  #receive(event) {
    if (!this.element || event.source !== this.element.contentWindow || event.origin !== this.origin) return
    const { cfgVoice, type, ...data } = event.data ?? {}
    if (cfgVoice !== PROTOCOL) return
    if (type === 'ready') this.send('join')
    else if (type === 'joined') this.settle({ joined: true })
    else if (type === 'refused') this.settle({ joined: false, reason: data.reason })
    else if (type === 'devices') this.asks.get(data.ask)?.(data)
    else if (Object.hasOwn(this.heard, type)) this.heard[type](data)
  }
}
