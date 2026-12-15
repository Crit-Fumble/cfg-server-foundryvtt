/**
 * The level a GM gives a folder or a journal category: what of it the platform carries out of this world. It is the
 * flag `crit-fumble-core.level`, `"party"` or `"campaign"`; World, the default, is no flag.
 *
 * - core-server reads the flag from the stopped world's files, and these rules are its own: a document takes the level
 *   of its nearest marked folder, and a category its own mark, else its journal's.
 * - Campaign is carried only out of a world a campaign names its source world. A Campaign mark anywhere else, such as
 *   on a folder imported from a campaign's module, carries nothing.
 * - Macros are carried at no level.
 */

'use strict'

const SCOPE = 'crit-fumble-core'
const FLAG = 'level'

const MACRO_TYPE = 'Macro'
const CARRIED_TYPES = new Set(['Actor', 'Cards', 'Item', 'JournalEntry', 'Playlist', 'RollTable', 'Scene'])

export const LEVEL_LABELS = Object.freeze({ party: 'Party', campaign: 'Campaign' })

export const holdsMacros = (folder) => folder?.type === MACRO_TYPE

/** Whether a folder has a level to choose, or is one of macros, which says it has none. */
export const takesLevel = (folder) => CARRIED_TYPES.has(folder?.type) || holdsMacros(folder)

/** The level a folder or category is itself marked with, or null. */
export function markOf(doc) {
  const level = doc?.flags?.[SCOPE]?.[FLAG]
  return typeof level === 'string' && level ? level : null
}

/** A folder's own mark, else its nearest marked parent's. A loop of parents ends unmarked. */
export function folderMark(folder) {
  const seen = new Set()
  for (let at = folder; at && !seen.has(at); at = at.folder) {
    const mark = markOf(at)
    if (mark) return mark
    seen.add(at)
  }
  return null
}

/** The mark a folder or category has when it has none of its own. */
export const inheritedMark = (doc) => folderMark(doc?.documentName === 'JournalEntryCategory' ? doc.parent?.folder : doc?.folder)

/** The level a mark carries out of this world, or null when it carries nothing. */
const carries = (mark, campaignSource) => (mark === 'party' || (mark === 'campaign' && campaignSource) ? mark : null)

/** The level a folder's or category's documents travel at, or null when they are this world's own. */
export function levelOf(doc, campaignSource) {
  if (holdsMacros(doc)) return null
  return carries(markOf(doc) ?? inheritedMark(doc), campaignSource)
}

/** The choices for a folder or category, the one it has now selected. The empty value is no mark of its own. */
export function levelChoices(doc, campaignSource) {
  const mark = markOf(doc)
  const inherited = carries(inheritedMark(doc), campaignSource)
  const above = doc.documentName === 'JournalEntryCategory' ? "the journal's folder" : 'the folder it is in'
  const choices = [
    { value: '', label: inherited ? `Same as ${above} (${LEVEL_LABELS[inherited]})` : 'World' },
    { value: 'party', label: LEVEL_LABELS.party },
  ]
  if (campaignSource) choices.push({ value: 'campaign', label: LEVEL_LABELS.campaign })
  else if (mark === 'campaign') choices.push({ value: 'campaign', label: 'Campaign (not used in this world)', disabled: true })
  const now = choices.some((c) => c.value === mark) ? mark : ''
  return choices.map((c) => ({ ...c, selected: c.value === now }))
}

/** Marks a folder or category, or takes its mark off for the empty value. Only a GM, and only to a level on offer. */
export async function setLevel(doc, level, campaignSource) {
  if (game.user?.isGM !== true || holdsMacros(doc)) return false
  if (!levelChoices(doc, campaignSource).some((c) => c.value === level && !c.disabled)) return false
  if (level === (markOf(doc) ?? '')) return false
  if (level) await doc.setFlag(SCOPE, FLAG, level)
  else await doc.unsetFlag(SCOPE, FLAG)
  return true
}
