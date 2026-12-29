/**
 * services/voice-people.js: who is in the world's call, as Foundry's dock shows them. A user is drawn while they are in both
 * the call and the game; the others in the call are drawn after them (views/voice-others.js).
 */

'use strict'

import { othersSpeaking, showOthers } from '../views/voice-others.js'

const FLAGS = 'crit-fumble-core'

/** The platform account a Foundry user is a seat of. */
export const memberOf = (user) => user.flags?.[FLAGS]?.coreUserId ?? user.flags?.[FLAGS]?.platformUserId ?? null

export class CallPeople {
  #people = []
  /** The users the dock was last drawn with. */
  #drawn = ''

  /** `isIn` says whether the player themself is in the call. */
  constructor({ master, settings, isIn }) {
    Object.assign(this, { master, settings, isIn })
  }

  /** `people` is everyone in the call, `{ id, name }`, by their platform account. */
  set(people) {
    this.#people = people
    this.draw()
  }

  /** The ids of the users Foundry draws: it draws only users who are here. */
  users() {
    const inCall = new Set(this.#people.map((p) => p.id))
    return game.users.filter((u) => u.active && (u.isSelf ? this.isIn() : inCall.has(memberOf(u)))).map((u) => u.id)
  }

  /** Also for when a user comes to the game or leaves it. */
  draw() {
    const people = this.#people.map((p) => {
      const seats = game.users.filter((u) => memberOf(u) === p.id)
      return { ...p, seat: seats.find((u) => u.active) ?? seats[0] }
    })
    showOthers(people.filter((p) => !p.seat?.active))
    const now = this.users().join()
    if (now === this.#drawn) return
    this.#drawn = now
    this.master.render()
  }

  /** Who speaks, as the call hears it. The player's own outline is Foundry's, which follows their key, unless `mine`. */
  speaking(ids, { mine = false } = {}) {
    for (const id of this.users()) {
      if (id === game.user.id && !mine) continue
      const speaking = ids.has(memberOf(game.users.get(id)))
      ;(this.settings.activity[id] ??= {}).speaking = speaking
      ui.webrtc?.setUserIsSpeaking(id, speaking)
    }
    othersSpeaking(ids)
  }

  /** How loud the player has each member, by account: 0 for one they blocked. */
  volumes() {
    const volumes = {}
    for (const user of game.users) {
      const member = memberOf(user)
      const own = this.settings.client.users[user.id]
      if (member && own) volumes[member] = own.blocked ? 0 : (own.volume ?? 1)
    }
    return volumes
  }
}
