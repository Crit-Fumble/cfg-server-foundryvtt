/**
 * services/voice-client.js: Foundry's own voice, on the world's call on the platform.
 *
 * Foundry runs its Audio/Video through one client class. This one keeps the class Foundry (or another module) had for a
 * world with no call on the platform and for a world set to video, and otherwise puts the call in a hidden frame
 * (services/voice-call.js). Everything a player uses stays Foundry's: Configure Audio/Video, push to talk, mute, each
 * person's volume, who may speak, and the dock. Opened inside /channels, the call is the page's around it, and Foundry's
 * dock shows it (services/voice-page.js).
 *
 * The world's call can change while it is open, and whoever opens the game next is in the new one. So each player's page
 * asks again when someone comes, or when the platform takes the player out of the call, and moves with the table. A
 * player who is refused keeps a way to try again, and is tried again once the world's voice is somewhere else.
 */

'use strict'

import { VoiceCall, worldCall } from './voice-call.js'
import { answerPage, inChannels, PageVoice, tellNoDock } from './voice-page.js'
import { CallPeople } from './voice-people.js'
import { drawJoin, offerJoin, withdrawJoin } from '../views/voice-join.js'
import { drawOthers, showOthers } from '../views/voice-others.js'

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

export function installVoiceClient() {
  const Stock = CONFIG.WebRTC.clientClass
  CONFIG.WebRTC.clientClass = class CfgVoiceClient extends foundry.av.AVClient {
    /** What runs voice in place of this client's own call: Foundry's own client, or the page around the game. */
    #instead = null
    /** The world's call as this page last asked, or UNKNOWN. */
    #world = null
    #call = null
    /** Whether the player is in the call; what ends one still being joined is the join's own answer. */
    #joined = false
    /** The world's call refused the player, or could not be asked about. */
    #out = false
    #people = new CallPeople({ master: this.master, settings: this.settings, isIn: () => this.#call !== null })
    /** Whether the frame holds the microphone; null until it says. */
    #microphone = null
    #open = false
    /** Changes of call run one after another. */
    #following = Promise.resolve()
    /** One is waiting its turn, and answers for everyone who comes before it starts. */
    #willFollow = false

    /** Foundry's own client, when this world uses it. */
    get stock() {
      return this.#instead instanceof Stock ? this.#instead : null
    }

    get isInPage() {
      return this.#instead instanceof PageVoice
    }

    /** The call here, as /channels is told of it (answerPage). `muted` is whoever nobody could hear now, their key aside. */
    get held() {
      if (!this.#call || !this.#joined) return null
      const heard = this.#microphone === true && this.master.canUserShareAudio(game.user.id)
      return { muted: !heard, deafened: this.settings.client.muteAll === true, pushToTalk: this.isVoicePTT }
    }

    get page() {
      return this.#world?.page ?? null
    }

    async initialize() {
      this.#out = false
      showOthers([])
      withdrawJoin()
      const audioOnly = this.settings.world.mode === AUDIO_ONLY
      this.#world = audioOnly ? await worldCall().catch(() => UNKNOWN) : null
      if (!this.#world) this.#instead = this.stock ?? new Stock(this.master, this.settings)
      else if (!inChannels() || !this.#world.page) this.#instead = null
      else if (!this.isInPage) this.#instead = new PageVoice(this.master, this.settings, this.#world.page)
      if (!this.isInPage) tellNoDock()
      await this.#instead?.initialize()
    }

    async connect() {
      if (this.#instead) return this.#instead.connect()
      if (inChannels()) {
        this.#out = true
        return false
      }
      if (this.#world === UNKNOWN) return this.#refused('unavailable')
      this.#call?.close()
      this.#joined = false
      const call = (this.#call = new VoiceCall(this.#world.frame, {
        people: ({ people }) => this.#people.set(people),
        speaking: ({ ids }) => this.#people.speaking(new Set(ids)),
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
      if (this.#instead) return this.#instead.disconnect()
      const had = this.#call !== null
      this.#call?.close()
      this.#call = null
      this.#out = false
      this.#microphone = null
      this.#open = false
      this.#people.set([])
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

    /** A user came to the game or left it. With no call there is nobody to draw, and the way back to one stays. */
    userConnected(came) {
      if (this.#call) this.#people.draw()
      else this.#instead?.userConnected?.(came)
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
      if (!(this.#call || this.stock || this.#out) || this.settings.world.mode !== AUDIO_ONLY) return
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
      this.#call?.send('sound', { deafened: this.settings.client.muteAll, volumes: this.#people.volumes() })
    }

    getConnectedUsers() {
      return this.#instead ? this.#instead.getConnectedUsers() : this.#people.users()
    }

    getMediaStreamForUser(userId) {
      return this.#instead?.getMediaStreamForUser(userId) ?? null
    }

    getLevelsStreamForUser(userId) {
      return this.#instead?.getLevelsStreamForUser(userId) ?? null
    }

    isAudioEnabled() {
      return this.#instead ? this.#instead.isAudioEnabled() : this.#microphone === true
    }

    isVideoEnabled() {
      return this.#instead ? this.#instead.isVideoEnabled() : false
    }

    toggleAudio(enable) {
      if (this.#instead) return this.#instead.toggleAudio(enable)
      if (!this.isVoicePTT) this.toggleBroadcast(enable)
    }

    toggleBroadcast(broadcast) {
      if (this.#instead) return this.#instead.toggleBroadcast(broadcast)
      this.#open = !!broadcast
      this.#sendMicrophone()
    }

    toggleVideo(enable) {
      return this.#instead?.toggleVideo(enable)
    }

    async setUserVideo(userId, videoElement) {
      return this.#instead?.setUserVideo(userId, videoElement)
    }

    async getAudioSources() {
      if (this.#instead) return this.#instead.getAudioSources()
      return this.#call ? (await this.#call.devices()).microphones : super.getAudioSources()
    }

    async getAudioSinks() {
      if (this.#instead) return this.#instead.getAudioSinks()
      return this.#call ? (await this.#call.devices()).speakers : super.getAudioSinks()
    }

    onSettingsChanged(changed) {
      if (this.#instead) return this.#instead.onSettingsChanged(changed)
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
      if (this.#instead) return this.#instead.updateLocalStream()
      this.#restartVoice()
    }
  }

  window.addEventListener('message', (event) => answerPage(event, globalThis.game?.webrtc?.client))
  Hooks.on('renderPlayers', () => drawJoin())
  Hooks.on('renderCameraViews', () => drawOthers())
  Hooks.on('userConnected', (_user, came) => game.webrtc?.client.userConnected?.(came))
  // With voice off in the world, Foundry never starts its client.
  Hooks.once('ready', () => {
    if (!game.webrtc?.mode) tellNoDock()
  })
}
