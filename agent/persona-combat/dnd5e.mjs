/**
 * The dnd5e system's own tools on a turn a persona runs (persona-combat.mjs): mark targets, and use an item through the
 * system's activities, so every attack, save and damage roll is the system's, from the combatant's sheet. An attack is
 * rolled against each marked target's AC, and its damage rolled and applied to each target it hits; a damage or healing
 * roll with no attack is applied to each marked target. The system applies it (`applyDamage`), resistances and temporary
 * hit points included. A save's damage waits for the targets' saves, and the GM applies it from the chat card.
 *
 * Undoing a use deletes the chat cards it posted, puts back what it spent (uses, slots, ammunition) on the actor and its
 * items, and puts back each target's hit points, a player's character's included, while nothing has changed them since.
 * A use that fails partway, from the system or a module of the world, is undone the same way as far as it went.
 */
import { MODULE_ID } from '../persona-chat.mjs'
import { selfName } from './common.mjs'

/** Names as one phrase: "A", "A and B", "A, B and C". */
const listText = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** Damage a target took, with its types: "5 slashing damage", "7 damage (fire and cold)", "no damage". */
function damageText(amount, types) {
  if (amount === 0) return 'no damage'
  const kinds = types.filter((t) => t !== 'healing' && t !== 'temphp')
  if (kinds.length === 1) return `${amount} ${kinds[0]} damage`
  return kinds.length > 1 ? `${amount} damage (${listText(kinds)})` : `${amount} damage`
}

/**
 * A use of an item as sentences for the GMs, one per target where the use touched each on its own ("Goblin 2 attacked
 * Mira (Kara) with its Scimitar: hit, 5 slashing damage"), each with the token it is about (null for the use as a whole).
 * `combat` is the turn's context, which names each token; `marked` is the turn's marked targets.
 * @returns {{ said: string, tokenId: string|null }[]}
 */
export function useSentences(combat, { item, itemType, activity, rolls }, marked) {
  const self = selfName(combat)
  const nameOf = (id) => (id === combat.tokenId ? 'itself' : (combat.names[id] ?? 'a token'))
  const thing = activity && activity !== item ? `${item} (${activity})` : item
  const spell = itemType === 'spell'
  const verb = spell ? 'cast' : 'used'
  const attack = rolls.find((r) => r.kind === 'attack')
  const save = rolls.find((r) => r.kind === 'save')
  const amount = rolls.find((r) => r.kind === 'damage' || r.kind === 'healing')
  const taken = (id) => amount?.applied?.find((a) => a.tokenId === id) ?? null
  if (attack) {
    if (attack.hits.length === 0) return [{ said: `${self} ${spell ? `cast ${thing}` : `attacked with its ${thing}`} at no target`, tokenId: null }]
    return attack.hits.map((h) => {
      const took = h.hit ? taken(h.tokenId) : null
      const outcome = h.hit ? `${attack.critical ? 'critical hit' : 'hit'}${took ? `, ${damageText(took.amount, amount.types)}` : ''}` : 'miss'
      const how = spell ? `cast ${thing} at ${nameOf(h.tokenId)}` : `attacked ${nameOf(h.tokenId)} with its ${thing}`
      return { said: `${self} ${how}: ${outcome}`, tokenId: h.tokenId }
    })
  }
  if (save) {
    const on = marked.length > 0 ? ` on ${listText(marked.map(nameOf))}` : ''
    const dc = `DC ${save.dc ?? '?'} ${save.abilities.join('/').toUpperCase()} save`
    const left = amount ? `, ${damageText(amount.total, amount.types)} for the GM to apply` : ''
    return [{ said: `${self} ${verb} ${thing}${on}: ${dc}${left}`, tokenId: null }]
  }
  if (amount?.applied?.length > 0) {
    return amount.applied.map((a) => {
      const what = amount.kind === 'healing' ? `regained ${a.amount} hit point${a.amount === 1 ? '' : 's'}` : damageText(a.amount, amount.types)
      return { said: `${self} ${verb} ${thing} on ${nameOf(a.tokenId)}: ${what}`, tokenId: a.tokenId }
    })
  }
  if (amount) return [{ said: `${self} ${verb} ${thing}: ${amount.total} ${amount.kind}, on the chat card for the GM to apply`, tokenId: null }]
  return [{ said: `${self} ${verb} ${thing}`, tokenId: null }]
}

/** In the page: the persona's targets on the canvas, for the system's own chat cards; tokens of the scene alone, each once. */
export function markTargetsInPage({ sceneId, tokenIds }) {
  const scene = globalThis.game.scenes.get(sceneId)
  const found = [...new Set(tokenIds)].filter((id) => scene?.tokens.get(id)?.actor)
  const canvas = globalThis.canvas
  let marked = false
  if (canvas?.ready === true && canvas.scene?.id === sceneId) {
    if (typeof canvas.tokens?.setTargets === 'function') canvas.tokens.setTargets(found, { mode: 'replace' })
    else globalThis.game.user.updateTokenTargets(found)
    marked = true
  }
  return { found, marked }
}

/**
 * In the page: an item of the combatant used through one of its dnd5e activities, as the system does it, with its rolls:
 * an attack against each target's AC, then its damage on a hit, applied to each target hit; a save's DC and its damage,
 * left for the GM; a damage or healing roll, applied to each target. Each roll applied says what each target took.
 * When a step fails, `failed` says why, and the rest of the answer holds what the use had changed by then. It throws
 * when that is nothing.
 */
export async function useItemInPage({ sceneId, tokenId, itemId, activityId, targetIds, scope, persona }) {
  const game = globalThis.game
  const scene = game.scenes.get(sceneId)
  const actor = scene?.tokens.get(tokenId)?.actor
  if (!actor) return { error: 'Your combatant’s token is gone.' }
  const item = actor.items.get(itemId)
  if (!item) return { error: 'Your combatant has no item with that id.' }
  const activities = item.system?.activities
  const all = Array.from(activities?.contents ?? activities?.values?.() ?? [])
  const activity = activityId ? activities?.get(activityId) : all[0]
  if (!activity) return { error: activityId ? 'That item has no activity with that id.' : 'The system has no way to use that item.' }

  const flatten = (value, path, out) => {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) flatten(v, `${path}.${k}`, out)
    } else out[path] = value === undefined ? null : value
    return out
  }
  const sourceOf = (doc) => flatten((typeof doc.toObject === 'function' ? doc.toObject() : doc).system ?? {}, 'system', {})
  const snapshot = () => ({
    actor: sourceOf(actor),
    items: Object.fromEntries(Array.from(actor.items.contents ?? actor.items).map((i) => [i.id, { uuid: i.uuid, system: sourceOf(i) }])),
  })
  const diff = (uuid, before, after) => {
    const changed = { uuid, before: {}, after: {} }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue
      changed.before[key] = before[key] ?? null
      changed.after[key] = after[key] ?? null
    }
    return Object.keys(changed.before).length > 0 ? changed : null
  }

  const was = snapshot()
  const seen = new Set(game.messages.keys())
  const flags = { [scope]: { persona } }
  let failure = null
  /** Runs a step that may fail, and keeps the first failure: what the steps before it changed must still reach `/undo`. */
  const attempt = async (step) => {
    try {
      return await step()
    } catch (err) {
      failure ??= err
      return null
    }
  }
  const used = await attempt(() => activity.use({}, { configure: false }, { create: true, data: { flags } }))
  if (!used && !failure) return { error: 'The system did not use it: it may have no uses, slots or ammunition left, or need a choice made by hand.' }

  const rolls = []
  const toApply = []
  const total = (list) => list.reduce((sum, r) => sum + (Number(r.total) || 0), 0)
  const formula = (list) => list.map((r) => r.formula).filter(Boolean).join(' + ')
  /** `onto`: the tokens it is applied to, or null for a save's damage, which waits for the targets' saves. */
  const rollDamage = async (kind, isCritical, onto) => {
    if (typeof activity.rollDamage !== 'function') return
    const damage = await activity.rollDamage({ isCritical }, { configure: false }, { data: { flags } })
    if (!damage?.length) return
    const types = [...new Set(damage.map((r) => r.options?.type).filter(Boolean))]
    const roll = { kind, total: total(damage), formula: formula(damage), critical: isCritical, types }
    rolls.push(roll)
    if (onto === null) return
    const healingType = (type) => (type === 'healing' || type === 'temphp' ? type : 'healing')
    const damages = damage.map((r) => ({
      value: Number(r.total) || 0,
      type: kind === 'healing' ? healingType(r.options?.type) : r.options?.type,
      properties: new Set(r.options?.properties ?? []),
    }))
    toApply.push({ roll, onto, damages })
  }
  const rollUse = async () => {
    if (activity.type === 'attack') {
      const [attack] = (await activity.rollAttack({}, { configure: false }, { data: { flags } })) ?? []
      if (!attack) return
      const critical = attack.isCritical === true
      const fumble = attack.isFumble === true
      const hits = targetIds.map((id) => {
        const ac = scene.tokens.get(id)?.actor?.system?.attributes?.ac?.value
        const known = typeof ac === 'number' && Number.isFinite(ac)
        return { tokenId: id, ac: known ? ac : null, hit: !fumble && (critical || (known && attack.total >= ac)) }
      })
      rolls.push({ kind: 'attack', total: attack.total, critical, fumble, hits })
      const hit = hits.filter((h) => h.hit).map((h) => h.tokenId)
      if (hit.length > 0) await rollDamage('damage', critical, hit)
    } else if (activity.type === 'save') {
      rolls.push({ kind: 'save', dc: activity.save?.dc?.value ?? null, abilities: [...(activity.save?.ability ?? [])] })
      if (activity.damage?.parts?.length) await rollDamage('damage', false, null)
    } else if (activity.type === 'damage' || activity.type === 'heal') {
      await rollDamage(activity.type === 'heal' ? 'healing' : 'damage', false, targetIds)
    }
  }
  if (used) await attempt(rollUse)

  const now = snapshot()
  const restores = [diff(actor.uuid, was.actor, now.actor)]
  for (const [id, after] of Object.entries(now.items)) restores.push(diff(after.uuid, was.items[id]?.system ?? {}, after.system))

  const hpOf = (a) => (Number(a.system?.attributes?.hp?.value) || 0) + (Number(a.system?.attributes?.hp?.temp) || 0)
  const targetRestores = {}
  for (const { roll, onto, damages } of toApply) {
    roll.applied = []
    for (const id of onto) {
      const target = scene.tokens.get(id)?.actor
      if (typeof target?.applyDamage !== 'function') continue
      const [before, hpBefore] = [sourceOf(target), hpOf(target)]
      const landed = await attempt(async () => {
        await target.applyDamage(damages)
        return true
      })
      const restore = diff(target.uuid, before, sourceOf(target))
      if (restore) targetRestores[id] = restore
      if (landed || restore) roll.applied.push({ tokenId: id, amount: Math.abs(hpOf(target) - hpBefore) })
    }
  }
  const posted = game.messages.contents.filter((m) => !seen.has(m.id) && (m.author?.id ?? m.user?.id) === game.user.id)
  for (const m of posted) {
    if (m.flags?.[scope]?.persona?.turnId !== persona.turnId) await attempt(() => m.update({ [`flags.${scope}.persona`]: persona }))
  }
  if (failure && posted.length === 0 && !restores.some(Boolean) && Object.keys(targetRestores).length === 0) throw failure
  // The system names an item's one activity by its kind ("Attack"): the item's name says which use it was.
  const what = { item: item.name, itemType: item.type ?? null, activity: all.length > 1 ? activity.name || null : null, rolls }
  const failed = failure ? String(failure.message ?? failure).split('\n')[0].slice(0, 300) : null
  return { ...what, failed, restores: restores.filter(Boolean), targetRestores, messages: posted.map((m) => m.uuid) }
}

/** A use's rolls as the model reads them, each target by its name. */
export function rollsText(rolls, labelOf) {
  return rolls.map((r) => {
    if (r.kind === 'attack') {
      const lead = `Attack roll ${r.total}${r.critical ? ' (a critical)' : ''}${r.fumble ? ' (a natural 1)' : ''}`
      if (r.hits.length === 0) return `${lead}, with no target marked.`
      const each = r.hits.map((h) => `${labelOf(h.tokenId)} at AC ${h.ac ?? 'unknown'}: ${h.hit ? 'a hit' : 'a miss'}`)
      return `${lead} against ${each.join('; ')}.`
    }
    if (r.kind === 'save') return `A DC ${r.dc ?? '?'} ${r.abilities.join('/').toUpperCase()} save for the targets, from the chat card.`
    const lead = `${r.kind === 'healing' ? 'Healing' : 'Damage'} ${r.total} (${r.formula})`
    if (!r.applied) return `${lead}, on the chat card for the GM to apply once the targets have saved.`
    if (r.applied.length === 0) return `${lead}, with no target it could be applied to; the GM can apply it from the chat card.`
    const verb = r.kind === 'healing' ? 'regained' : 'took'
    return `${lead}: ${r.applied.map((a) => `${labelOf(a.tokenId)} ${verb} ${a.amount}`).join('; ')}.`
  })
}

/** The dnd5e system's own tools: `(input, turn, io) => { ok, content, undo?, changes? }`. */
export const DND5E_TOOLS = {
  async target({ tokenIds }, turn, io) {
    const combat = turn.combat
    const asked = (Array.isArray(tokenIds) ? tokenIds : []).map(String)
    const result = await io.inPage(markTargetsInPage, { sceneId: combat.sceneId, tokenIds: asked })
    combat.targets = result.found
    const missing = asked.filter((id) => !result.found.includes(id))
    const named = result.found.map((id) => combat.names[id] ?? id)
    const parts = [named.length > 0 ? `Marked ${named.join(', ')}.` : 'No target is marked.']
    if (missing.length > 0) parts.push(`No token on the scene has the id ${missing.join(', ')}.`)
    if (!result.marked && named.length > 0) parts.push('The chat card will not show them, but each attack is still judged against them.')
    return { ok: missing.length === 0, content: parts.join(' ') }
  },

  async use_item({ itemId, activityId }, turn, io) {
    const combat = turn.combat
    const asked = { sceneId: combat.sceneId, tokenId: combat.tokenId, itemId: String(itemId), targetIds: combat.targets, scope: MODULE_ID, persona: turn.stamp }
    if (activityId !== undefined) asked.activityId = String(activityId)
    const result = await io.inPage(useItemInPage, asked)
    if (result.error) return { ok: false, content: result.error }
    const used = result.activity && result.activity !== result.item ? `${result.item} (${result.activity})` : result.item
    const rolled = rollsText(result.rolls, (id) => combat.names[id] ?? id)
    const sentences = useSentences(combat, result, combat.targets)
    const shared = [...result.messages.map((uuid) => ({ op: 'delete', uuid })), ...result.restores.map((r) => ({ op: 'restore', ...r }))]
    const own = (tokenId) => (tokenId && result.targetRestores[tokenId] ? [{ op: 'restore', ...result.targetRestores[tokenId] }] : [])
    const told = new Set(sentences.map((s) => s.tokenId))
    const untold = Object.keys(result.targetRestores).filter((id) => !told.has(id)).flatMap(own)
    // Each step undoes one of the use's sentences (`change`): what the use spent and posted goes with the first.
    const undo = sentences.flatMap((s, i) => [...(i === 0 ? [...shared, ...untold] : []), ...own(s.tokenId)].map((step) => ({ ...step, change: i })))
    const changes = sentences.map((s) => s.said)
    if (!result.failed) return { ok: true, content: [`Used ${used}.`, ...rolled].join(' '), undo, changes }
    const stopped = `The system stopped partway through ${used}`
    const rest = 'What it did first stands, and the GM finishes the rest, so do not use it again this turn.'
    // The last line has no step of its own, so `/undo` neither undoes it nor names it as left.
    changes.push(`${stopped}, so the rest is the GM’s to finish`)
    return { ok: false, content: [`${stopped}: ${result.failed}. ${rest}`, ...rolled].join(' '), undo, changes }
  },
}
