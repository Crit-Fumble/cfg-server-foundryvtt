/**
 * `/undo`: a GM whispers it to the persona, and the driver undoes the persona's latest turn that changed the world, without
 * core and without a model. The turn's reply in the world's chat holds what undoing it takes (persona-turn.mjs). A step
 * that names the values it left (`after`) runs only while the document still holds them; any other runs only on a
 * document that still carries that turn's stamp. So what was removed or changed since is left as it is.
 *
 * Each kind of document gets back only what a tool changes on it: a scene its grid and stamp, a token its place, a fight
 * its turn and round, a combatant who runs it, an actor or item what using an item spent or a hit took. Each step names
 * its change, a sentence the GM read in the reply, so the persona answers with the same sentences: the changes it undid,
 * and the ones it left.
 */

/** In the page: undo the persona's latest turn with changes not yet undone, and mark its reply undone. */
export async function undoLastTurnInPage({ scope }) {
  const game = globalThis.game
  const selfId = game.user.id
  const stampKey = `flags.${scope}.persona`
  const restorable = {
    Scene: (key) => ['grid.type', 'grid.size', 'grid.distance', 'grid.units', stampKey].includes(key) || key.startsWith(`${stampKey}.`),
    Token: (key) => key === 'x' || key === 'y',
    Combat: (key) => key === 'turn' || key === 'round',
    Combatant: (key) => key === `flags.${scope}.assignedTo`,
    Actor: (key) => key.startsWith('system.'),
    Item: (key) => key.startsWith('system.'),
  }
  const valueAt = (doc, key) => {
    const source = typeof doc.toObject === 'function' ? doc.toObject() : doc
    return key.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), source) ?? null
  }
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  // The reply's flags hold each dotted key of a step expanded into nested objects, as Foundry stores flags: back to keys.
  const keysOf = (values, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(values ?? {})) {
      const key = prefix ? `${prefix}.${k}` : k
      if (v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0) keysOf(v, key, out)
      else out[key] = v
    }
    return out
  }
  const card = game.messages.contents
    .filter((m) => (m.author?.id ?? m.user?.id) === selfId)
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    .find((m) => {
      const flags = m.flags?.[scope]
      return Array.isArray(flags?.undo) && flags.undo.length > 0 && !flags.undone
    })
  if (!card) return { found: false }

  const turnId = card.flags[scope].persona?.turnId
  const steps = card.flags[scope].undo
  const changes = Array.isArray(card.flags[scope].changes) ? card.flags[scope].changes : []
  // A change counts as undone when undo touched any of its documents; one whose documents were all removed or changed since is left.
  const touched = new Set()
  for (const step of [...steps].reverse()) {
    const doc = await globalThis.fromUuid(step.uuid)
    if (!doc || !['delete', 'restore'].includes(step.op) || (step.op === 'delete' && step.after)) continue
    const allowed = restorable[doc.documentName] ?? (() => false)
    const unchanged = step.after
      ? Object.entries(keysOf(step.after)).every(([key, value]) => allowed(key) && same(valueAt(doc, key), value))
      : !!turnId && doc.flags?.[scope]?.persona?.turnId === turnId
    if (!unchanged) continue
    if (step.op === 'delete') await doc.delete()
    else await doc.update(Object.fromEntries(Object.entries(keysOf(step.before)).filter(([key]) => allowed(key))))
    touched.add(step.change)
  }
  await card.update({ [`flags.${scope}.undone`]: true })
  const order = [...new Set(steps.map((step) => step.change))]
  const said = (change) => String(changes[change] ?? 'A change from my last turn')
  return { found: true, turnId, undone: order.filter((c) => touched.has(c)).map(said), left: order.filter((c) => !touched.has(c)).map(said) }
}

/** What the persona says after an undo: one line for each change of the turn. */
export function undoText(result) {
  if (!result.found) return 'I have no changes left to undo.'
  return [...result.undone.map((said) => `Undone: ${said}`), ...result.left.map((said) => `Left as it is: ${said}`)].join('\n')
}
