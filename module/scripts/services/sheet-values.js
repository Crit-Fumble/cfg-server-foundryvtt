/**
 * services/sheet-values.js — what this page's game system worked out for an actor, as plain values.
 *
 * It knows no game system. It copies the actor's `system` and `labels`, and those of each thing on it, under the names
 * the system gives them, and turns the commands in a text (`[[/save dex 15]]`) into the words the game shows for them.
 * It changes nothing, rolls no dice and asks the server for nothing: a link to a document of a compendium takes its name
 * from the index the page already has.
 *
 * The work is cut into pieces, each waiting for a moment the browser has free, so no frame of play waits on it.
 */

'use strict'

const DEPTH_MAX = 8
/** What one piece may still need, in ms, when the browser says how long it is free. */
const PIECE_MS = 3
/** A page that is never free, as while a scene animates, goes on after this long. */
const WAIT_MAX_MS = 500

/** `@UUID[Item.x]{Rope}`: Foundry would ask its server for each one in a compendium as it draws the text. */
const LINK = /@(?:UUID|Embed|Compendium|Actor|Item|JournalEntry|RollTable|Macro)\[([^\]]{1,500})\](?:\{([^}]{1,500})\})?/g
/** `&Reference[prone]{Prone}`: a link to a rule, whose page a system would ask the server for. */
const RULE_LINK = /&(?:amp;)?[A-Z][A-Za-z]{1,39}\[([^\]|]{1,200})[^\]]{0,200}\](?:\{([^}]{1,200})\})?/g
/** `[[2d6]]` or `[[2d6[fire]]]`, which Foundry rolls as it draws the text. */
const ROLLED = /\[\[(?!\/)((?:[^[\]]|\[[^[\]]{0,60}\]){1,200})\]\](?:\{([^}]{1,200})\})?/g
const HAS_TAGS = /<\/?[a-z]/i
const COMMAND = /\[\[|@[A-Za-z]{1,40}\[/

const isEmpty = (value) => value === undefined || value === null || value === '' || (typeof value === 'object' && Object.keys(value).length === 0)

/** An object's own fields. A getter among them is a field's old name, which a system warns about whenever it is read. */
const fieldsOf = (value) =>
  Object.entries(Object.getOwnPropertyDescriptors(value))
    .filter(([key, field]) => field.enumerable && 'value' in field && !key.startsWith('_'))
    .map(([key, field]) => [key, field.value])

/** `value` with no class, no private field, nothing empty and no other document in it; undefined when nothing is left. */
export function plain(value, depth = 0, within = []) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' || typeof value === 'boolean') return value === '' ? undefined : value
  if (typeof value !== 'object' || value === null || depth > DEPTH_MAX || within.includes(value)) return undefined
  if (value instanceof foundry.abstract.Document) return undefined
  const inner = [...within, value]
  const copy = (v) => plain(v, depth + 1, inner)
  let out
  if (Array.isArray(value) || value instanceof Set) {
    out = [...value].map(copy).filter((v) => v !== undefined)
  } else {
    // A Foundry Collection is a Map that iterates its values alone.
    const entries = value instanceof Map ? [...value.entries()] : fieldsOf(value)
    out = Object.fromEntries(entries.map(([k, v]) => [k, copy(v)]).filter(([, v]) => v !== undefined))
  }
  return isEmpty(out) ? undefined : out
}

/** The next moment the browser has free. */
function idle() {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(resolve, { timeout: WAIT_MAX_MS })
    else setTimeout(() => resolve({ timeRemaining: () => 0 }), 50)
  })
}

/** A rule's name in its link, less what kind of rule it is and how it is drawn: `condition=blinded`, `Charmed apply=false`. */
const ruleName = (typed) => typed.replace(/^[a-z]{1,40}=/i, '').replace(/ [a-z]{1,40}=.{0,200}$/i, '')

/** What a roll rolls, when dice decide it: its result would be another one each time. Undefined for one that is only a sum. */
function diceOf(formula, rollData) {
  try {
    const roll = new foundry.dice.Roll(formula, rollData)
    return roll.isDeterministic ? undefined : roll.formula.replace(/\[([^\]]*)\]/g, ' $1')
  } catch {
    return undefined
  }
}

function nameOf(uuid) {
  try {
    return foundry.utils.fromUuidSync(uuid, { strict: false })?.name
  } catch {
    return undefined
  }
}

/** A text with its commands as words. One that cannot be read stays as it was typed, and one with no tags gets none. */
async function asWords(text, doc, rollData) {
  const named = text
    .replace(LINK, (_all, uuid, label) => label ?? nameOf(uuid) ?? '')
    .replace(RULE_LINK, (_all, rule, label) => label ?? ruleName(rule))
    .replace(ROLLED, (all, formula, label) => {
      const dice = diceOf(formula, rollData)
      return dice ? (label ?? dice) : all
    })
  if (!COMMAND.test(named)) return named
  try {
    const options = { relativeTo: doc, rollData, secrets: false, documents: false, embeds: false }
    const drawn = await foundry.applications.ux.TextEditor.implementation.enrichHTML(named, options)
    return HAS_TAGS.test(text) ? drawn : new DOMParser().parseFromString(drawn, 'text/html').body.textContent
  } catch {
    return named
  }
}

/** Each text in the copy that has a command or a link in it, with where it is. */
function* textsIn(copy) {
  for (const [key, value] of Object.entries(copy ?? {})) {
    if (typeof value === 'object') yield* textsIn(value)
    else if (typeof value === 'string' && /\[\[|[@&][\w;]{1,44}\[/.test(value)) yield [copy, key]
  }
}

/** One document's values, with its texts in words. `free` is the moment the browser gave, and the one it gives next is returned. */
async function valuesOf(doc, free) {
  let now = free
  const values = { _id: doc.id, name: doc.name, type: doc.type, labels: plain(doc.labels), system: plain(doc.system) }
  let rollData
  for (const [holder, key] of textsIn(values.system)) {
    if (now.timeRemaining() < PIECE_MS) now = await idle()
    rollData ??= doc.getRollData?.() ?? {}
    holder[key] = await asWords(holder[key], doc, rollData)
  }
  return { values, now }
}

/** When the actor, a thing on it, or an effect of either last changed, by Foundry's server. */
function changedAt(actor) {
  const docs = [actor, ...actor.items].flatMap((doc) => [doc, ...(doc.effects ?? [])])
  return Math.max(0, ...docs.map((doc) => doc._stats?.modifiedTime ?? 0))
}

/** An actor and the things on it. A change made while it is read is later than its `modifiedAt`. */
export async function actorValues(actor) {
  const modifiedAt = changedAt(actor)
  const { values, now } = await valuesOf(actor, await idle())
  let free = now
  const items = []
  for (const item of actor.items) {
    if (free.timeRemaining() < PIECE_MS) free = await idle()
    const read = await valuesOf(item, free)
    free = read.now
    items.push({ ...read.values, sort: item.sort })
  }
  return { ...values, modifiedAt, system: values.system ?? {}, items }
}
