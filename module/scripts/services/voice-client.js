/**
 * services/voice-client.js: Foundry's own voice, on the world's call on the platform.
 *
 * Foundry runs its Audio/Video through one client class. This one keeps the class Foundry (or another module) had for a
 * world with no call on the platform and for a world set to video, and otherwise puts the call in a hidden frame
 * (services/voice-call.js). Everything a player uses stays Foundry's: Configure Audio/Video, push to talk, mute, each
 * person's volume, who may speak, and the dock. Opened inside /channels, the game leaves voice to the page around it.
 *
 * The world's call can change while it is open, and whoever opens the game next is in the new one. So each player's page
 * asks again when someone comes, or when the platform takes the player out of the call, and moves with the table. A
 * player who is refused keeps a way to try again, and is tried again once the world's voice is somewhere else.
 */

'use strict'

import { VoiceCall, worldCall } from './voice-call.js'
import { drawJoin, offerJoin, withdrawJoin } from '../views/voice-join.js'
import { drawOthers, othersSpeaking, showOthers } from '../views/voice-others.js'

const FLAGS = 'crit-fumble-core'
const AUDIO_ONLY = 1
/** The platform could not say whether the world has a call. */
const UNKNOWN = Symbol('unknown')
/** What Foundry stores for a player who chose no microphone. */
const NO_DEVICE = 'disabled'

const REFUSED = {
  'no-call': 'This world has no voice right now.',
  guest: 'You need a Crit-Fumble account to join this world’s voice.',
  'no-access': 'You can’t join this world’s voice. Ask your GM to let you in.',
  off: 'Voice isn’t on for this world.',
  unavailable: 'Voice isn’t available right now.',
}
const LEFT = {
  moved: 'Your call moved to another tab or device.',
  removed: 'You were disconnected from the call.',
  closed: 'The call was closed.',
  ended: 'The call ended.',
}

const memberOf = (user) => user.flags?.[FLAGS]?.coreUserId ?? user.flags?.[FLAGS]?.platformUserId ?? null

export function installVoiceClient() {
  const Stock = CONFIG.WebRTC.clientClass
  CONFIG.WebRTC.clientClass = class CfgVoiceClient extends foundry.av.AVClient {
    /** Foundry's own client, when this world uses it. */
    #stock = null
    /** The world's call as this page last asked, or UNKNOWN. */
    #world = null
    #call = null
    /** Whether the player is in the call; what ends one still being joined is the join's own answer. */
    #joined = false
    /** The world's call refused the player, or could not be asked about. */
    #out = false
    #people = []
    /** Whether the frame holds the microphone; null until it says. */
    #microphone = null
    #open = false
    /** Changes of call run one after another. */
    #following = Promise.resolve()
    /** One is waiting its turn, and answers for everyone who comes before it starts. */
    #willFollow = false
    /** The users the dock was last drawn with. */
    #drawn = ''

    get stock() {
      return this.#stock
    }

    async initialize() {
      this.#out = false
      showOthers([])
      withdrawJoin()
      const audioOnly = this.settings.world.mode === AUDIO_ONLY
      this.#world = audioOnly ? await worldCall().catch(() => UNKNOWN) : null
      if (this.#world) return void (this.#stock = null)
      this.#stock ??= new Stock(this.master, this.settings)
      await this.#stock.initialize()
    }

    async connect() {
      if (this.#stock) return this.#stock.connect()
      if (window.self !== window.top) return false
      if (this.#world === UNKNOWN) return this.#refused('unavailable')
      this.#call?.close()
      this.#joined = false
      const call = (this.#call = new VoiceCall(this.#world.frame, {
        people: ({ people }) => this.#setPeople(people),
        speaking: ({ ids }) => this.#setSpeaking(new Set(ids)),
        microphone: ({ state }) => this.#setMicrophone(state === 'ready'),
        voice: ({ on }) => this.isVoiceActivated && this.master.broadcast(on),
        sound: ({ blocked }) => blocked && game.audio.unlock.then(() => this.#call?.send('play')),
        left: ({ reason }) => this.#left(reason),
      }))
      const { joined, reason } = await call.join()
      if (this.#call !== call) return false
      if (!joined) {
        this.#call = null
        const moved = await this.#moved()
        if (this.#call) return false
        if (!moved) return this.#refused(reason)
        await this.initialize()
        return this.connect()
      }
      this.#joined = true
      this.#sendDevices()
      this.#sendSound()
      this.#sendMicrophone()
      this.#sendActivity()
      game.audio.unlock.then(() => this.#call?.send('play'))
      return true
    }

    async disconnect() {
      if (this.#stock) return this.#stock.disconnect()
      const had = this.#call !== null
      this.#call?.close()
      this.#call = null
      this.#out = false
      this.#microphone = null
      this.#open = false
      this.#setPeople([])
      return had
    }

    #refused(reason) {
      this.#out = true
      ui.notifications?.warn(REFUSED[reason] ?? REFUSED.unavailable)
      if (reason !== 'guest') this.#offerJoin()
      return false
    }

    #offerJoin() {
      offerJoin(() => this.master.connect())
    }

    async #left(reason) {
      const call = this.#call
      if (!call || !this.#joined) return
      const moved = (reason === 'removed' || reason === 'closed') && (await this.#moved())
      if (this.#call !== call) return
      if (moved) return this.master.connect()
      await this.master.disconnect()
      ui.notifications?.warn(LEFT[reason] ?? LEFT.ended)
      this.#offerJoin()
    }

    #setPeople(people) {
      this.#people = people
      this.#draw()
    }

    /** A user came to the game or left it. With no call there is nobody to draw, and the way back to one stays. */
    userConnected(came) {
      if (this.#call) this.#draw()
      if (came && !this.#willFollow) {
        this.#willFollow = true
        this.#following = this.#following
          .then(() => {
            this.#willFollow = false
            return this.#follow()
          })
          .catch(() => undefined)
      }
      return this.#following
    }

    async #follow() {
      if (!(this.#call || this.#stock || this.#out) || this.settings.world.mode !== AUDIO_ONLY) return
      if (!(await this.#moved())) return
      await this.master.connect()
      // Foundry answers with the join under way when there is one, which may be the old call's.
      if (await this.#moved()) await this.master.connect()
    }

    /** Whether the world's call is another one now, or none, or known at last; not while the platform cannot say. */
    async #moved() {
      const now = await worldCall().catch(() => UNKNOWN)
      return now !== UNKNOWN && (this.#world === UNKNOWN || now?.call !== this.#world?.call)
    }

    /** A user is drawn while they are in both the call and the game; the others in the call are drawn after them. */
    #draw() {
      const people = this.#people.map((p) => {
        const seats = game.users.filter((u) => memberOf(u) === p.id)
        return { ...p, seat: seats.find((u) => u.active) ?? seats[0] }
      })
      showOthers(people.filter((p) => !p.seat?.active))
      const now = this.getConnectedUsers().join()
      if (now === this.#drawn) return
      this.#drawn = now
      this.master.render()
    }

    /** Who speaks, as the call hears it. The player's own outline stays Foundry's, which follows their key. */
    #setSpeaking(ids) {
      for (const id of this.getConnectedUsers()) {
        if (id === game.user.id) continue
        const speaking = ids.has(memberOf(game.users.get(id)))
        ;(this.settings.activity[id] ??= {}).speaking = speaking
        ui.webrtc?.setUserIsSpeaking(id, speaking)
      }
      othersSpeaking(ids)
    }

    /** The frame has the microphone, or has none: refused by the browser, by the call, or given up. */
    #setMicrophone(ready) {
      if (ready === this.#microphone) return
      this.#microphone = ready
      if (ready && this.isVoiceAlways) this.master.broadcast(true)
      game.user.broadcastActivity({ av: { muted: !ready || !this.master.canUserShareAudio(game.user.id) } })
      this.master.render()
    }

    #sendDevices() {
      const { audioSrc, audioSink } = this.settings.client
      this.#call?.send('device', { microphone: audioSrc, speaker: audioSink })
    }

    #sendMicrophone() {
      const { audioSrc } = this.settings.client
      const allowed = this.master.canUserBroadcastAudio(game.user.id) && !!audioSrc && audioSrc !== NO_DEVICE
      this.#call?.send('microphone', { allowed, open: allowed && this.#open })
    }

    /** The microphone starts again as the voice mode has it, and voice activation listens afresh. */
    #restartVoice() {
      this.master.broadcast(this.isVoiceAlways)
      this.#sendActivity()
    }

    #sendActivity() {
      this.#call?.send('activity', { threshold: this.isVoiceActivated ? this.settings.client.voice.activityThreshold : null })
    }

    #sendSound() {
      const { muteAll, users } = this.settings.client
      const volumes = {}
      for (const user of game.users) {
        const member = memberOf(user)
        const own = users[user.id]
        if (member && own) volumes[member] = own.blocked ? 0 : (own.volume ?? 1)
      }
      this.#call?.send('sound', { deafened: muteAll, volumes })
    }

    /** Foundry draws only users who are here: someone in the call from elsewhere is one of the others. */
    getConnectedUsers() {
      if (this.#stock) return this.#stock.getConnectedUsers()
      const inCall = new Set(this.#people.map((p) => p.id))
      return game.users.filter((u) => u.active && (u.isSelf ? this.#call !== null : inCall.has(memberOf(u)))).map((u) => u.id)
    }

    getMediaStreamForUser(userId) {
      return this.#stock?.getMediaStreamForUser(userId) ?? null
    }

    getLevelsStreamForUser(userId) {
      return this.#stock?.getLevelsStreamForUser(userId) ?? null
    }

    isAudioEnabled() {
      return this.#stock ? this.#stock.isAudioEnabled() : this.#microphone === true
    }

    isVideoEnabled() {
      return this.#stock ? this.#stock.isVideoEnabled() : false
    }

    toggleAudio(enable) {
      if (this.#stock) return this.#stock.toggleAudio(enable)
      if (!this.isVoicePTT) this.toggleBroadcast(enable)
    }

    toggleBroadcast(broadcast) {
      if (this.#stock) return this.#stock.toggleBroadcast(broadcast)
      this.#open = !!broadcast
      this.#sendMicrophone()
    }

    toggleVideo(enable) {
      return this.#stock?.toggleVideo(enable)
    }

    async setUserVideo(userId, videoElement) {
      return this.#stock?.setUserVideo(userId, videoElement)
    }

    async getAudioSources() {
      if (this.#stock) return this.#stock.getAudioSources()
      return this.#call ? (await this.#call.devices()).microphones : super.getAudioSources()
    }

    async getAudioSinks() {
      if (this.#stock) return this.#stock.getAudioSinks()
      return this.#call ? (await this.#call.devices()).speakers : super.getAudioSinks()
    }

    onSettingsChanged(changed) {
      if (this.#stock) return this.#stock.onSettingsChanged(changed)
      if (!this.#call) return
      const keys = Object.keys(foundry.utils.flattenObject(changed))
      if (keys.some((k) => k === 'client.audioSrc' || k === 'client.audioSink')) this.#sendDevices()
      if (keys.some((k) => k === 'client.muteAll' || k.startsWith('client.users.'))) this.#sendSound()
      if (keys.some((k) => k.startsWith('client.voice.') || k === 'client.audioSrc' || k === `client.users.${game.user.id}.muted`)) {
        this.#restartVoice()
      }
      if (keys.includes('client.muteAll')) this.master.render()
    }

    /** Foundry calls this when the GM changes whether the player may speak. */
    async updateLocalStream() {
      if (this.#stock) return this.#stock.updateLocalStream()
      this.#restartVoice()
    }
  }

  Hooks.on('renderPlayers', () => drawJoin())
  Hooks.on('renderCameraViews', () => drawOthers())
  Hooks.on('userConnected', (_user, came) => game.webrtc?.client.userConnected?.(came))
}
