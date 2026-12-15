/**
 * Draws the level of folders and journal categories (services/levels.js), and lets a GM choose it.
 *
 * - A badge, for everyone, on each folder of a sidebar tab and each category of a journal's contents that travels.
 * - For a GM, "Party and Campaign Level" in a folder's context menu, and a choice beside each category in the journal's
 *   Configure Categories window, which saves as it changes, as the rest of that window does.
 * - Nothing on a compendium's folders or journals: only this world's own documents have a level.
 */

'use strict'

import { launchStamp } from '../services/launch-stamp.js'
import { holdsMacros, LEVEL_LABELS, levelChoices, levelOf, setLevel, takesLevel } from '../services/levels.js'

const BADGE = 'cfg-level'
const STYLE_ID = 'cfg-level-style'
const MENU_LABEL = 'Party and Campaign Level'
const MENU_ICON = 'fa-solid fa-share-nodes'

const WORLD_HELP = 'World: stays in this world.'
const PARTY_HELP = 'Party: saved with the parties that play here, and brought into their other worlds.'
const CAMPAIGN_HELP = "Campaign: published in the campaign's module, for the worlds its parties play in."
const WHEN_HELP = 'It is read when this world stops. A folder inside follows this one unless it has a level of its own.'
const MACRO_HELP = 'Macros always stay in this world. They are carried at neither the Party nor the Campaign level.'

const BADGE_HELP = Object.freeze({
  party: 'Travels with the parties that play here',
  campaign: "Published in the campaign's module",
})

const STYLE = `
.${BADGE} { flex: none; margin: 0 4px; padding: 0 6px; border-radius: 8px; font-size: 11px; line-height: 16px;
  font-weight: 600; background: #111827; color: #ffffff; text-shadow: none; border: 1px solid #9ca3af; }
.application.journal-entry:not(.expanded) .journal-sidebar .${BADGE} { display: none; }
.journal-category-config select.${BADGE}-choice { flex: 0 0 130px; width: 130px; }
`

/** Registers everything; call it once, at `init`. */
export function registerLevels(moduleId) {
  const campaignSource = () => launchStamp(moduleId).campaignSource === true
  const draw = (app, element) => quietly(() => drawBadges(app, element, campaignSource()))
  const redrawAll = () => quietly(() => {
    for (const app of foundry.applications.instances.values()) draw(app, app.element)
  })
  quietly(addStyle)
  Hooks.on('renderDocumentDirectory', draw)
  Hooks.on('renderJournalEntrySheet', draw)
  Hooks.on('updateFolder', redrawAll)
  Hooks.on('updateJournalEntryCategory', redrawAll)
  Hooks.on('getFolderContextOptions', (_app, entries) => entries.push(folderMenuEntry(campaignSource)))
  Hooks.on('renderJournalEntryCategoryConfig', (app, element) => quietly(() => addCategoryChoices(app, element, campaignSource())))
}

/** A drawing fault never breaks the window it draws in. */
function quietly(run) {
  try {
    run()
  } catch (err) {
    console.warn('CFG Core | folder levels not drawn:', err?.message || err)
  }
}

function addStyle() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE
  document.head.appendChild(style)
}

/** The world's folder a directory row stands for, or null for a compendium's, which has no level. */
function worldFolder(row) {
  if (!row || row.dataset.uuid?.startsWith('Compendium.')) return null
  const folder = game.folders.get(row.dataset.folderId)
  return takesLevel(folder) ? folder : null
}

function drawBadges(app, element, campaignSource) {
  if (!element?.querySelectorAll) return
  for (const row of element.querySelectorAll('.directory-item.folder[data-folder-id]')) {
    const folder = worldFolder(row)
    badgeAfter(row.querySelector('.folder-header > .folder-name'), folder && levelOf(folder, campaignSource))
  }
  const journal = app?.document
  if (journal?.documentName !== 'JournalEntry' || journal.pack) return
  for (const row of element.querySelectorAll('.journal-sidebar .toc .category[data-category-id]')) {
    const category = journal.categories.get(row.dataset.categoryId)
    badgeAfter(row.querySelector('strong'), category && levelOf(category, campaignSource))
  }
}

/** Puts the level's badge after `anchor`, in place of any it has. */
function badgeAfter(anchor, level) {
  if (!anchor) return
  if (anchor.nextElementSibling?.classList.contains(BADGE)) anchor.nextElementSibling.remove()
  if (!level) return
  const badge = document.createElement('span')
  badge.className = BADGE
  badge.dataset.tooltip = BADGE_HELP[level]
  badge.textContent = LEVEL_LABELS[level]
  anchor.after(badge)
}

/** The context menu's entry. Foundry 13 reads `name`, `condition` and `callback`; 14 the others. */
export function folderMenuEntry(campaignSource) {
  const folderOf = (target) => worldFolder(target.closest('[data-folder-id]'))
  const visible = (target) => game.user?.isGM === true && folderOf(target) !== null
  const open = (target) => chooseFolderLevel(folderOf(target), campaignSource())
  return {
    name: MENU_LABEL,
    label: MENU_LABEL,
    icon: `<i class="${MENU_ICON}"></i>`,
    condition: visible,
    visible,
    callback: open,
    onClick: (_event, target) => open(target),
  }
}

/** Asks a GM for a folder's level and saves it; a folder of macros is told it has none. */
export async function chooseFolderLevel(folder, campaignSource) {
  const { DialogV2 } = foundry.applications.api
  const window = { title: `${MENU_LABEL}: ${folder.name}` }
  if (holdsMacros(folder)) {
    await DialogV2.prompt({ window, rejectClose: false, content: help([MACRO_HELP]), ok: { label: 'Close' } })
    return
  }
  const content = help([WORLD_HELP, PARTY_HELP, ...(campaignSource ? [CAMPAIGN_HELP] : []), WHEN_HELP])
  content.prepend(levelField(folder, campaignSource))
  const level = await DialogV2.prompt({
    window,
    rejectClose: false,
    content,
    ok: { label: 'Save', callback: (_event, button) => button.form.elements.level.value },
  })
  if (typeof level === 'string') await setLevel(folder, level, campaignSource)
}

/** A dialog takes a <div> with no attributes of its own. */
function help(lines) {
  const box = document.createElement('div')
  for (const line of lines) {
    const p = document.createElement('p')
    p.className = 'hint'
    p.textContent = line
    box.append(p)
  }
  return box
}

function levelField(doc, campaignSource) {
  const group = document.createElement('div')
  group.className = 'form-group'
  const label = document.createElement('label')
  label.htmlFor = `${BADGE}-${doc.id}`
  label.textContent = 'Level'
  const fields = document.createElement('div')
  fields.className = 'form-fields'
  const select = levelSelect(doc, campaignSource)
  select.id = label.htmlFor
  fields.append(select)
  group.append(label, fields)
  return group
}

function levelSelect(doc, campaignSource) {
  const select = document.createElement('select')
  select.name = 'level'
  for (const { value, label, selected, disabled } of levelChoices(doc, campaignSource)) {
    const option = document.createElement('option')
    Object.assign(option, { value, textContent: label, disabled: disabled === true })
    option.toggleAttribute('selected', selected)
    select.append(option)
  }
  return select
}

/** A level choice on each category's row, for a GM. It has no `name`, so the window's own form never submits it. */
function addCategoryChoices(app, element, campaignSource) {
  if (game.user?.isGM !== true || app.document.pack) return
  for (const row of element.querySelectorAll('[data-category-id]')) {
    const category = app.document.categories.get(row.dataset.categoryId)
    if (!category || row.querySelector(`.${BADGE}-choice`)) continue
    const select = levelSelect(category, campaignSource)
    select.removeAttribute('name')
    select.classList.add(`${BADGE}-choice`)
    select.setAttribute('aria-label', `${MENU_LABEL}: ${category.name}`)
    select.dataset.tooltip = MENU_LABEL
    select.addEventListener('change', (event) => {
      event.stopPropagation()
      setLevel(category, select.value, campaignSource).catch((err) => ui.notifications?.error(`The level was not saved: ${err?.message || err}`))
    })
    row.querySelector('[data-action="removeCategory"]').before(select)
  }
}
