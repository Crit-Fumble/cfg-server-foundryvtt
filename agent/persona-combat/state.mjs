/**
 * What a persona's model reads on the turn of a combatant a GM handed it: the fight's state, read in the world's page as
 * the persona's Foundry user. It is the shape cfg-core-server's courier takes for a combat turn (`CombatState`): the
 * combatant's own sheet and actions, and the visible tokens of its scene, nearest first, with distance and cover.
 *
 * A player's character goes by its name, the screen name of the player who owns it (a non-GM user with owner
 * permission, the one whose character it is first) and the Foundry ids of every such owner, with the game state every
 * token carries and nothing else of its sheet. Core replaces the name and drops the screen name unless every owner let
 * personas read their characters. The page also answers the turn's context for the driver alone: each token's name as the model and the GMs read
 * it, a player's character's with its player's after it ("Mira (Kara)").
 */

/** The most tokens the model reads: the nearest. */
export const MAX_NEARBY = 30
/** The most actions of a sheet the model reads. */
export const MAX_ACTIONS = 40
/** The most numbers of an actor's system data the page reads as speeds, and the most it looks through to find them. */
export const MAX_SPEED_FIELDS = 40
export const MAX_SPEED_VISITS = 2000

/**
 * In the page: the fight's state on the turn of `combatantId`, or `{ skip }` saying why the persona takes no turn: it
 * passed, the combatant is no longer the persona's, it has no token, it is defeated, it is a player's character, or
 * every combatant still up is the persona's, so the fight would only go round on the persona's model.
 *
 * In a system other than dnd5e the speed is left null, and `speedFields` lists each number of the actor's system data
 * whose path has a key matching `speedKey` (a RegExp source), for the driver to choose from (persona-combat/movement.mjs).
 */
export async function combatStateInPage({ combatId, combatantId, scope, selfId, maxTokens, maxActions, speedKey, limits }) {
  const game = globalThis.game
  const combat = game.combats.get(combatId)
  const me = combat?.combatant
  if (!combat?.started || !me || me.id !== combatantId) return { skip: 'its turn has passed' }
  if (me.flags?.[scope]?.assignedTo !== selfId) return { skip: 'it is no longer mine to run' }
  const token = me.token
  const actor = me.actor
  if (!token?.parent || !actor) return { skip: 'it has no token on a scene' }
  if (actor.hasPlayerOwner) return { skip: 'it is a player’s character' }
  if (me.defeated) return { skip: 'it is defeated' }
  const fighters = Array.from(combat.combatants.contents ?? combat.combatants)
  if (!fighters.some((c) => !c.defeated && c.flags?.[scope]?.assignedTo !== selfId)) return { skip: 'no one else is left in the fight' }

  const scene = token.parent
  const canvas = globalThis.canvas
  if (canvas && canvas.scene?.id !== scene.id && typeof scene.view === 'function') await scene.view()
  const sight = globalThis.CONFIG?.Canvas?.polygonBackends?.sight
  const walls = canvas?.ready === true && canvas.scene?.id === scene.id && typeof sight?.testCollision === 'function'
  const dnd5e = game.system.id === 'dnd5e'
  const size = scene.grid.size
  const dims = scene.dimensions
  const units = String(scene.grid.units ?? '').slice(0, 16)

  const valueAt = (obj, path) => String(path).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj)
  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const hpPath = game.system.primaryTokenAttribute || 'attributes.hp'
  const hpOf = (a) => {
    const hp = valueAt(a?.system, hpPath)
    return finite(hp?.value) !== null && finite(hp?.max) !== null ? { value: Math.round(hp.value), max: Math.round(hp.max) } : null
  }
  const band = (hp) => {
    if (!hp || hp.max <= 0) return null
    if (hp.value <= 0) return 'down'
    if (hp.value * 2 <= hp.max) return 'bloodied'
    return hp.value < hp.max ? 'hurt' : 'unhurt'
  }
  const acOf = (a) => {
    const ac = dnd5e ? finite(a?.system?.attributes?.ac?.value) : null
    return ac === null ? null : Math.max(0, Math.round(ac))
  }
  const statusesOf = (a) => [...(a?.statuses ?? [])].filter((s) => /^[a-z][a-z0-9-]{0,39}$/.test(String(s))).slice(0, 20)
  const center = (t) => ({ x: t.x + ((t.width ?? 1) * size) / 2, y: t.y + ((t.height ?? 1) * size) / 2 })
  const squareOf = (t) => ({ column: Math.floor((t.x - dims.sceneX) / size), row: Math.floor((t.y - dims.sceneY) / size) })
  const distanceTo = (t) => Math.round(scene.grid.measurePath([center(token), center(t)]).distance * 10) / 10
  const coverOf = (t) => {
    if (!walls) return 'unknown'
    const from = center(token)
    const [w, h] = [(t.width ?? 1) * size, (t.height ?? 1) * size]
    const inset = Math.max(1, size / 10)
    const corners = [
      [inset, inset],
      [w - inset, inset],
      [inset, h - inset],
      [w - inset, h - inset],
    ]
    const points = [center(t), ...corners.map(([dx, dy]) => ({ x: t.x + dx, y: t.y + dy }))]
    const blocked = points.filter((p) => sight.testCollision(from, p, { type: 'sight', mode: 'any' })).length
    if (blocked === 0) return 'none'
    return blocked === points.length ? 'total' : 'partial'
  }
  const sideOf = (t) => {
    if (t.disposition === 0 || token.disposition === 0 || t.disposition === -2 || token.disposition === -2) return 'neutral'
    return t.disposition === token.disposition ? 'ally' : 'enemy'
  }

  const users = Array.from(game.users.contents ?? game.users)
  const playerOf = (a) => {
    const owners = users.filter((u) => !u.isGM && a.testUserPermission?.(u, 'OWNER') === true)
    owners.sort((x, y) => Number(y.character?.id === a.id) - Number(x.character?.id === a.id) || String(x.id).localeCompare(String(y.id)))
    return owners.length > 0 ? String(owners[0].name).trim().slice(0, 120) || null : null
  }
  const ownersOf = (a) =>
    users
      .filter((u) => !u.isGM && a.testUserPermission?.(u, 'OWNER') === true)
      .map((u) => u.id)
      .sort()
  const sceneTokens = Array.from(scene.tokens.contents ?? scene.tokens)
  const defeated = new Set(fighters.filter((c) => c.defeated).map((c) => c.tokenId ?? c.token?.id))
  const names = { [token.id]: token.name || actor.name }
  const tokens = sceneTokens
    .filter((t) => t.id !== token.id && t.actor && !t.hidden)
    .map((t) => {
      const facts = {
        tokenId: t.id,
        side: sideOf(t),
        distance: distanceTo(t),
        square: squareOf(t),
        cover: coverOf(t),
        hp: band(hpOf(t.actor)),
        ac: acOf(t.actor),
        conditions: statusesOf(t.actor),
        defeated: defeated.has(t.id) || t.actor.statuses?.has?.('dead') === true,
      }
      const name = String(t.name || t.actor.name || 'Unnamed').trim().slice(0, 120) || 'Unnamed'
      names[t.id] = name
      if (!t.actor.hasPlayerOwner) return { pc: false, name, ...facts }
      const player = playerOf(t.actor)
      if (player) names[t.id] = `${name} (${player})`
      return { pc: true, name, player, owners: ownersOf(t.actor), ...facts }
    })
    .sort((a, b) => a.distance - b.distance || a.tokenId.localeCompare(b.tokenId))
    .slice(0, maxTokens)

  const rangeOf = (r) => {
    if (!r) return null
    const u = r.units ?? units
    if (finite(r.reach)) return `reach ${r.reach} ${u}`
    if (finite(r.value)) return `range ${r.value}${finite(r.long) ? `/${r.long}` : ''} ${u}`
    return null
  }
  const usesOf = (uses) => (finite(uses?.max) ? `${finite(uses.value) ?? uses.max - (uses.spent ?? 0)} of ${uses.max} uses left` : null)
  const dnd5eActions = () => {
    const out = []
    for (const item of Array.from(actor.items.contents ?? actor.items)) {
      const activities = Array.from(item.system?.activities?.contents ?? item.system?.activities?.values?.() ?? [])
      for (const activity of activities) {
        const activation = activity.activation?.type ?? null
        if (activation !== 'action' && activation !== 'bonus') continue
        const save = activity.save?.dc?.value ? `DC ${activity.save.dc.value} ${[...(activity.save.ability ?? [])].join('/').toUpperCase()} save` : null
        const damage = (activity.labels?.damage ?? []).map((d) => d.label ?? [d.formula, d.damageType].filter(Boolean).join(' ')).filter(Boolean)
        const summary = [
          activity.labels?.toHit ? `${activity.labels.toHit} to hit` : null,
          save,
          rangeOf(activity.range?.value || activity.range?.reach ? activity.range : item.system?.range),
          damage.join(' + ') || null,
          item.type === 'spell' ? (item.system?.level ? `level ${item.system.level} spell` : 'cantrip') : null,
          usesOf(activity.uses) ?? usesOf(item.system?.uses),
        ].filter(Boolean)
        const name = activities.length > 1 ? `${item.name}: ${activity.name || activity.type}` : item.name
        out.push({
          itemId: item.id,
          activityId: activity.id,
          name: String(name).slice(0, 120),
          kind: String(item.type).slice(0, 40),
          activation,
          summary: summary.join(', ').slice(0, 240),
        })
      }
    }
    return out
  }
  const DICE = /^\s*\d*d\d+(\s*[+-]\s*\d+)?\s*$/i
  const genericActions = () =>
    Array.from(actor.items.contents ?? actor.items).map((item) => {
      const formulas = Object.entries(item.system ?? {})
        .filter(([, v]) => typeof v === 'string' && v.length <= 40 && DICE.test(v))
        .slice(0, 3)
        .map(([k, v]) => `${k} ${v.trim()}`)
      const kind = String(item.type ?? 'item').slice(0, 40)
      return { itemId: item.id, name: String(item.name).slice(0, 120), kind, activation: null, summary: formulas.join(', ') }
    })
  const slots = () =>
    Object.entries(actor.system?.spells ?? {})
      .filter(([, s]) => finite(s?.max) > 0)
      .map(([key, s]) => `${key === 'pact' ? 'pact' : `level ${key.replace(/^spell/, '')}`} spell slots: ${s.value ?? 0} of ${s.max}`)
      .slice(0, 20)

  const speedFields = () => {
    const isSpeedKey = new RegExp(speedKey, 'i')
    const NUMERIC = /^\d{1,5}(\.\d{1,3})?$/
    const out = []
    const seen = new WeakSet()
    let visits = 0
    const walk = (node, path) => {
      if (path.length > 5 || seen.has(node) || ++visits > limits.visits) return
      seen.add(node)
      for (const [key, value] of Object.entries(node)) {
        const at = [...path, key]
        const number = typeof value === 'string' && NUMERIC.test(value.trim()) ? Number(value) : value
        if (typeof number === 'number') {
          if (out.length < limits.fields && at.some((k) => isSpeedKey.test(k))) out.push({ path: at.join('.'), value: number })
        } else if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Set) && !(value instanceof Map) && !value.documentName) {
          walk(value, at)
        }
      }
    }
    if (actor.system && typeof actor.system === 'object') walk(actor.system, [])
    return out
  }

  const speed = dnd5e ? finite(Number(actor.system?.attributes?.movement?.walk)) : null
  const state = {
    round: combat.round,
    units,
    squareDistance: scene.grid.distance,
    walls,
    self: {
      tokenId: token.id,
      name: String(token.name || actor.name).trim().slice(0, 120) || 'Unnamed',
      square: squareOf(token),
      hp: hpOf(actor),
      ac: acOf(actor),
      speed,
      conditions: statusesOf(actor),
      resources: dnd5e ? slots() : [],
      actions: (dnd5e ? dnd5eActions() : genericActions()).slice(0, maxActions),
    },
    tokens,
  }
  const squareDistance = scene.grid.distance
  const context = { combatId, combatantId, sceneId: scene.id, tokenId: token.id, speed: speed ?? 0, units, squareDistance, names }
  return { systemId: game.system.id, state, context, speedFields: dnd5e ? null : speedFields() }
}
