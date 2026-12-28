/**
 * What the service-GM driver does with one item of the platform's queue: create a reserved
 * user, or write a password to a user that already exists. `driver.mjs` runs these in the
 * world's page as its Gamemaster; `drain.test.mjs` runs them against a stand-in for Foundry.
 *
 * An item's `action` says which (an item with none is a create, as the queue sent before it
 * carried re-asserts). The confirm names the same action, and is sent only once Foundry holds
 * the change: a re-assert of a user that is gone confirms nothing.
 */

/** The module id the created users are flagged under; the e2e suites look for it. */
export const MODULE_ID = 'crit-fumble-core'

const QUEUE_ACTIONS = ['create', 'reassert-password']

/**
 * In the page: create one reserved user with the platform's id and password, or find it
 * already there. Foundry enforces unique names, so a name a native user already holds gets a
 * suffix; the id and password are what sign-in needs. A member's user also names their account
 * and has their picture, as core writes on the users of a world before it starts.
 */
export function createReservedUser({ p, moduleId }) {
  const game = globalThis.game
  if (game.users.get(p.nativeUserId)) return { created: false }
  let name = p.foundryUsername
  if (game.users.some((u) => u.name === name)) name = `${name} [${p.nativeUserId.slice(0, 4)}]`.slice(0, 32)
  const { id: coreUserId, avatar } = p.member ?? {}
  return globalThis.User.create(
    {
      _id: p.nativeUserId,
      name,
      role: p.role,
      // Raw: Foundry hashes it on create, so the platform's /join with the same password validates.
      password: p.password,
      ...(avatar ? { avatar } : {}),
      flags: {
        [moduleId]: { cfgRuntimeProvisioned: true, provisionedAt: Date.now(), ...(coreUserId ? { coreUserId } : {}), ...(avatar ? { avatarGiven: true } : {}) },
      },
    },
    { keepId: true },
  ).then((user) => {
    if (!user) throw new Error('User.create returned null')
    return { created: true }
  })
}

/**
 * In the page: set an existing user's password and nothing else. `diff: false` sends the
 * change even when the page's copy of the user already shows that value, since Foundry keeps
 * only a hash and the page's copy cannot say what it is.
 */
export function reassertUserPassword({ p }) {
  const user = globalThis.game.users.get(p.nativeUserId)
  if (!user) return { updated: false }
  return user.update({ password: p.password }, { diff: false }).then((updated) => {
    if (!updated) throw new Error('User#update returned nothing')
    return { updated: true }
  })
}

/**
 * Apply one queue item and confirm it to core. `changed` is whether Foundry's users changed;
 * `line` is for the log. Throws when the item is malformed or Foundry or core refused, so the
 * next pass tries it again.
 *
 * @param {object} p the queue item
 * @param {{ inPage: (fn: Function, arg: object) => Promise<any>, confirm: (body: object) => Promise<unknown> }} io
 * @returns {Promise<{ changed: boolean, line: string }>}
 */
export async function drainItem(p, { inPage, confirm }) {
  const action = p?.action ?? 'create'
  if (!QUEUE_ACTIONS.includes(action) || !p?.nativeUserId || !p?.password) throw new Error('malformed provision')
  if (action === 'reassert-password') {
    const out = await inPage(reassertUserPassword, { p })
    if (!out.updated) return { changed: false, line: `seat ${p.nativeUserId} has no user in this world; nothing set or confirmed` }
    await confirm({ nativeUserId: p.nativeUserId, action })
    return { changed: true, line: `seat ${p.nativeUserId} password set and confirmed` }
  }
  if (!p.foundryUsername) throw new Error('malformed provision')
  const out = await inPage(createReservedUser, { p, moduleId: MODULE_ID })
  await confirm({ nativeUserId: p.nativeUserId, action })
  return { changed: out.created, line: `seat ${p.nativeUserId} ${out.created ? 'created' : 'already present'} and confirmed` }
}
