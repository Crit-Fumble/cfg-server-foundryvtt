/**
 * services/avatars.js — a member's platform picture in Foundry: `cfg-avatars/<member>.webp` on this server's own host,
 * which the platform answers with the picture their account shows now. core-server writes it to the users of a world.
 */

'use strict'

const FOLDER = 'cfg-avatars'
const FLAGS = 'crit-fumble-core'

export const avatarOf = (memberId) => `${FOLDER}/${encodeURIComponent(memberId)}.webp`

/** Whether `path` is a member's platform picture, or the folder of them, which holds no files to browse. */
export const isPlatformAvatar = (path) => path === FOLDER || Boolean(path?.startsWith(`${FOLDER}/`))

/**
 * The platform shows a guest no member's picture. Foundry then draws the users who have one as it draws any user with
 * none: by their character. It runs once Foundry's user class is final and before the world's users are made.
 */
export function drawCharactersForGuests() {
  const me = game.data.users?.find((user) => user._id === game.userId)
  if (me?.flags?.[FLAGS]?.coreUserId || me?.flags?.[FLAGS]?.platformUserId) return
  const user = CONFIG.User.documentClass.prototype
  const prepare = user.prepareDerivedData
  user.prepareDerivedData = function (...args) {
    prepare.apply(this, args)
    if (isPlatformAvatar(this.avatar)) this.avatar = this.character?.img || CONST.DEFAULT_TOKEN
  }
}
