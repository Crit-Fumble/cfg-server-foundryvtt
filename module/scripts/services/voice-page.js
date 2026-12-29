/**
 * services/voice-page.js: voice for a game that is open inside /channels, where the page around it has the player's call:
 * the microphone, the sound, their Voice settings, and who may speak. The page says who is in the call, and Foundry's dock
 * shows them. What the player does in Foundry goes to the page: mute, mute everyone, each person's volume, push to talk.
 *
 * Foundry's buttons work from its own saved settings, so the page's Mute and Deafen are kept there too, and both always say
 * the same. A GM who blocks a player's audio mutes them there, and again each time they unmute while they play here.
 *
 * Any module in this page can send what this sends. So nothing here joins a call or opens a camera, and the page takes only
 * the orders named here.
 */

'use strict'

import { CallPeople } from './voice-people.js'

const PROTOCOL = 1
const PUSH_TO_TALK = 'ptt'
const SETTINGS = 'rtcClientSettings'
/** The one device in Foundry's lists: the page's are chosen there. */
const CHOSEN_THERE = 'Set in Crit-Fumble’s Voice settings'
const NO_DEVICE = 'disabled'

/** Whether the game is open inside /channels: Foundry's pages let no other site frame them. */
export const inChannels = () => window.self !== window.top

const tell = (page, type, data) => window.parent.postMessage({ cfgVoice: PROTOCOL, type, ...data }, page)

/**
 * Foundry's dock shows nobody of the page's call, so the page does. It says only that, so it goes to whichever page is
 * around the game, whose address the platform may not have said.
 */
export const tellNoDock = () => {
  if (inChannels()) tell('*', 'dock', { shown: false })
}

/** A GM said so for this user. What a role may do by itself is not asked: Foundry's own lets no plain player speak. */
const isBlocked = (user) => user.permissions?.BROADCAST_AUDIO === false

/**
 * /channels brings a game back into its page from a window of its own, and asks the game there about the call first, so the
 * player stays in it as they are. `held` is what this game's client answers, or null when it holds no call. Any other site
 * that asks is told there is none.
 */
export function answerPage({ source, origin, data }, { held = null, page = null } = {}) {
  if (data?.cfgVoice !== PROTOCOL || data.type !== 'ask') return
  source.postMessage({ cfgVoice: PROTOCOL, type: 'held', me: origin === page ? held : null }, origin)
}

export class PageVoice {
  #page
  #master
  #settings
  #people
  /** The player in the call, `{ muted, deafened, canSpeak }`; null while they are not in it. */
  #me = null
  /** Who the page last said is in the call. */
  #listed = ''
  #listen = (event) => this.#receive(event)
  /** The game leaves its page, for another or to load again: the page lets go of the player's key and shows the call. */
  #gone = () => tell(this.#page, 'dock', { shown: false })

  /** `page` is the origin of /channels, as the platform names it. */
  constructor(master, settings, page) {
    this.#page = page
    this.#master = master
    this.#settings = settings
    this.#people = new CallPeople({ master, settings, isIn: () => this.#me !== null })
  }

  async initialize() {}

  /** Connected whether or not the player is in the call: they join and leave it in the page. */
  async connect() {
    window.addEventListener('message', this.#listen)
    window.addEventListener('pagehide', this.#gone)
    this.#settings.getUser = (id) => this.#userSettings(id)
    tell(this.#page, 'dock', { shown: true })
    this.#tellVolumes()
    return true
  }

  async disconnect() {
    window.removeEventListener('message', this.#listen)
    window.removeEventListener('pagehide', this.#gone)
    delete this.#settings.getUser
    this.#hear({ me: null, people: [] })
    this.#gone()
    return true
  }

  /** Foundry's icons, its Mute and its push to talk ask here whether a user may speak: for the player, the call says it too. */
  #userSettings(id) {
    const own = Object.getPrototypeOf(this.#settings).getUser.call(this.#settings, id)
    if (own) own.canBroadcastAudio = !isBlocked(game.users.get(id)) && !(id === game.user.id && this.#me?.canSpeak === false)
    return own
  }

  #receive({ source, origin, data }) {
    if (source !== window.parent || origin !== this.#page || data?.cfgVoice !== PROTOCOL || data.type !== 'call') return
    this.#hear(data)
  }

  #hear({ me, people }) {
    const before = this.#me
    this.#me = me
    const listed = JSON.stringify([me !== null, ...people.map((p) => [p.id, p.name])])
    if (listed !== this.#listed) {
      this.#listed = listed
      this.#people.set(people)
    }
    this.#people.speaking(new Set(people.filter((p) => p.speaking).map((p) => p.id)), { mine: true })
    if (me && ['muted', 'deafened', 'canSpeak'].some((said) => me[said] !== before?.[said])) this.#keep(me)
    this.#heedGm()
  }

  /**
   * ⛔ Saved at once, past Foundry's own wait: Foundry reads its settings back a moment after any change, and would take an
   * older Mute for one the player had just pressed.
   */
  #keep({ muted, deafened, canSpeak }) {
    const { client } = this.#settings
    // Muted for having no say in this call is not the player's own Mute, which Foundry keeps for their next one.
    if (canSpeak) (client.users[game.user.id] ??= {}).muted = muted
    client.muteAll = deafened
    void game.settings.set('core', SETTINGS, client)
    game.user.broadcastActivity({ av: { muted } })
    this.#master.render()
  }

  #heedGm() {
    if (this.#me?.muted === false && isBlocked(game.user)) tell(this.#page, 'mute', { on: true })
  }

  #tellVolumes() {
    tell(this.#page, 'volumes', { volumes: this.#people.volumes() })
  }

  onSettingsChanged(changed) {
    const keys = Object.keys(foundry.utils.flattenObject(changed))
    const { muteAll, users } = this.#settings.client
    const muted = users[game.user.id]?.muted === true
    if (this.#me && muted !== this.#me.muted && keys.includes(`client.users.${game.user.id}.muted`)) tell(this.#page, 'mute', { on: muted })
    if (this.#me && muteAll !== this.#me.deafened && keys.includes('client.muteAll')) tell(this.#page, 'deafen', { on: muteAll })
    if (keys.some((k) => k.startsWith('client.users.'))) this.#tellVolumes()
    if (keys.includes('client.muteAll')) this.#master.render()
  }

  /** Foundry calls this when a GM changes whether the player may speak. */
  async updateLocalStream() {
    this.#heedGm()
  }

  /** Foundry's other ways of talking open the microphone by themselves, which here is the page's to do. */
  toggleBroadcast(broadcast) {
    if (this.#settings.client.voice.mode === PUSH_TO_TALK) tell(this.#page, 'talk', { on: !!broadcast })
  }

  userConnected() {
    this.#people.draw()
  }

  getConnectedUsers() {
    return this.#people.users()
  }

  isAudioEnabled() {
    return this.#me?.muted === false
  }

  async getAudioSources() {
    return this.#chosenThere('audioSrc')
  }

  async getAudioSinks() {
    return this.#chosenThere('audioSink')
  }

  /** Under the id Foundry has saved, or saving its settings here would lose the player's choice for other games. */
  #chosenThere(device) {
    const saved = this.#settings.client[device]
    return { [saved && saved !== NO_DEVICE ? saved : 'default']: CHOSEN_THERE }
  }

  isVideoEnabled() {
    return false
  }

  getMediaStreamForUser() {
    return null
  }

  getLevelsStreamForUser() {
    return null
  }

  toggleAudio() {}
  toggleVideo() {}
  async setUserVideo() {}
}
