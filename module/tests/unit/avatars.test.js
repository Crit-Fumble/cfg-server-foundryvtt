/**
 * services/avatars.js — how a guest sees the players who have a platform picture.
 */

import { drawCharactersForGuests } from '../../scripts/services/avatars.js'

const UNSET = 'icons/svg/mystery-man.svg'

/** Foundry's own rule for a user's picture: the one it has, its character's, or the plain one. */
function drawnBy(viewerFlags, source) {
  class User {
    prepareDerivedData() {
      this.avatar = this.avatar || this.character?.img || UNSET
    }
  }
  globalThis.CONST = { ...globalThis.CONST, DEFAULT_TOKEN: UNSET }
  globalThis.CONFIG = { ...globalThis.CONFIG, User: { documentClass: User } }
  globalThis.game = { userId: 'me', data: { users: [{ _id: 'other', flags: { 'crit-fumble-core': { coreUserId: 'm-1' } } }, { _id: 'me', flags: viewerFlags }] } }
  drawCharactersForGuests()
  const user = Object.assign(new User(), source)
  user.prepareDerivedData()
  return user.avatar
}

const PLATFORM = 'cfg-avatars/m-1.webp'
const character = { img: 'worlds/w/hero.webp' }

describe('drawCharactersForGuests', () => {
  it.each([
    ['their character', { avatar: PLATFORM, character }, character.img],
    ['the plain picture with no character', { avatar: PLATFORM }, UNSET],
    ['a picture chosen in Foundry', { avatar: 'worlds/w/me.webp', character }, 'worlds/w/me.webp'],
  ])('a guest sees a player as %s', (_as, source, seen) => {
    expect(drawnBy({}, source)).toBe(seen)
  })

  it.each([['coreUserId'], ['platformUserId']])('a member (%s) sees the platform picture', (key) => {
    expect(drawnBy({ 'crit-fumble-core': { [key]: 'm-9' } }, { avatar: PLATFORM, character })).toBe(PLATFORM)
  })
})
