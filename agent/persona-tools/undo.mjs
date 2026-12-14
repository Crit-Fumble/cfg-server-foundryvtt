/**
 * `/undo`: a GM whispers it to the persona, and the driver undoes the persona's latest turn that changed the world, without
 * core and without a model. The turn's reply in the world's chat holds what undoing it takes (persona-turn.mjs); each step
 * runs only on a document that still carries that turn's stamp, so what was removed or changed since is left as it is.
 * A scene gets back only the grid fields and stamp a write tool changed. Each step names its change, a sentence the GM read
 * in the reply, so the persona answers with the same sentences: the changes it undid, and the ones it left.
 */

/** In the page: undo the persona's latest turn with changes not yet undone, and mark its reply undone. */
export async function undoLastTurnInPage({ scope }) {
  const game = globalThis.game
  const selfId = game.user.id
  const restorable = new Set(['grid.type', 'grid.size', 'grid.distance', 'grid.units', `flags.${scope}.persona`])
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
    if (!doc || !turnId || doc.flags?.[scope]?.persona?.turnId !== turnId || !['delete', 'restore'].includes(step.op)) continue
    if (step.op === 'delete') await doc.delete()
    else await doc.update(Object.fromEntries(Object.entries(step.before ?? {}).filter(([key]) => restorable.has(key))))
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
