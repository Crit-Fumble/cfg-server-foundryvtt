/**
 * The dnd5e system's part of the Foundry stand-in (foundry-stand-in.test-helper.mjs), for the combat tests: an item's
 * activities and an actor's `applyDamage` as dnd5e's behave. Using an activity spends a use when it has uses, and posts
 * its card with the message data it is given; an attack and its damage roll the totals the test scripts, and their
 * messages carry no flags of their own. Damage comes off temporary hit points first; healing adds up to the maximum.
 */
import { Collection } from '../foundry-stand-in.test-helper.mjs'

/**
 * Gives `item` the activities `specs` describe: `{ id, name?, type, activation?, toHit?, damage?, save?, uses? }`.
 * `script.attacks` and `script.damages` are the rolls' answers, taken in order (`{ total, formula?, isCritical?, isFumble? }`);
 * a damage roll's type is its activity's first damage type.
 */
export function giveActivities(item, specs, script) {
  const post = (content, data = {}) => globalThis.ChatMessage.create({ content, ...data })
  item.system.activities = new Collection(
    specs.map((spec) => [
      spec.id,
      {
        id: spec.id,
        name: spec.name ?? '',
        type: spec.type,
        activation: { type: spec.activation ?? 'action' },
        labels: {
          toHit: spec.toHit ?? null,
          damage: (spec.damage ?? []).map((d) => ({ formula: d.formula, damageType: d.damageType, label: `${d.formula} ${d.damageType}` })),
        },
        save: spec.save ?? null,
        damage: { parts: spec.damage ?? [] },
        range: null,
        async use(_usage, _dialog, message) {
          const uses = item.system.uses
          if (uses?.max) {
            if (uses.spent >= uses.max) return undefined
            await item.update({ 'system.uses.spent': uses.spent + 1 })
          }
          return { message: await post(`${item.name} card`, message?.data) }
        },
        async rollAttack(_config, _dialog, message) {
          const roll = script.attacks.shift()
          await post('attack roll', message?.data)
          return roll ? [roll] : null
        },
        async rollDamage() {
          const roll = script.damages.shift()
          await post('damage roll')
          return roll ? [{ ...roll, options: { type: spec.damage?.[0]?.damageType } }] : null
        },
      },
    ]),
  )
  return item
}

/** Gives `actor` dnd5e's `applyDamage`, for damage descriptions (`{ value, type }`): the healing type heals. */
export function giveApplyDamage(actor) {
  actor.applyDamage = async (damages) => {
    const hp = actor.system.attributes.hp
    const amount = damages.reduce((sum, d) => sum + (d.type === 'healing' ? -d.value : d.value), 0)
    const temp = hp.temp ?? 0
    const fromTemp = amount > 0 ? Math.min(temp, amount) : 0
    const value = Math.min(hp.max, Math.max(0, hp.value - (amount - fromTemp)))
    await actor.update({ 'system.attributes.hp.temp': temp - fromTemp, 'system.attributes.hp.value': value })
    return actor
  }
  return actor
}
