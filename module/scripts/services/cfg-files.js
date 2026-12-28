/**
 * services/cfg-files.js — Foundry's file picker gets two read-only sources beside stock Data: Personal and Party.
 *
 * Both read `cfg-files.json` on this server's own host. The platform answers it for whoever's browser asks, from the
 * sign-in that browser already sends with every request to this host, so the request carries nothing of its own and
 * nothing about the member is kept in the world:
 *
 *   { version: 2,
 *     personal: { folder, files: [{ path, name, sizeBytes, link }], truncated },
 *     parties: [{ id, name, files: [...], truncated }] }
 *
 * Personal is the one folder of their files a member shares on the servers they sit at, browsed from that folder.
 * Party has a folder per party linked to the running world whose files the member reads. A picked file is its
 * `link`, so the document stores the link itself, while the picker shows the file's clean name (`day.webp`, not
 * `day.webp?s=<signature>`). Neither source takes an upload, and the picker offers none while one of them is open.
 */

import { isPlatformAvatar } from './avatars.js'

const LIST_ROUTE = 'cfg-files.json'
const LIST_VERSION = 2
/** A picker renders and browses several times a second while it is used: one list serves them all for this long. */
const LIST_TTL_MS = 15_000

export const PERSONAL_SOURCE = 'cfg-personal'
export const PARTY_SOURCE = 'cfg-party'

const SOURCE_LABELS = {
  [PERSONAL_SOURCE]: { label: 'Personal', icon: 'fa-solid fa-user' },
  [PARTY_SOURCE]: { label: 'Party', icon: 'fa-solid fa-users' },
}

const UNAVAILABLE_LINE = 'Your files are not available on this server right now.'
const NO_SHARED_FOLDER_LINE = 'Personal shows the folder of My files you share on your servers, and you share none yet.'
const NO_UPLOAD_LINE = 'Personal and Party are read-only. Upload into Data, or into My files on the platform.'

export const isCfgSource = (source) => source === PERSONAL_SOURCE || source === PARTY_SOURCE

/** The path without the slashes at either end. */
function trimSlashes(path) {
  const s = String(path ?? '')
  let start = 0
  let end = s.length
  while (start < end && s[start] === '/') start++
  while (end > start && s[end - 1] === '/') end--
  return s.slice(start, end)
}

const filesOf = (value) =>
  Array.isArray(value) ? value.filter((e) => typeof e?.path === 'string' && e.path && typeof e?.link === 'string') : []

/** Personal's entries, with each path from the shared folder rather than from the member's own root. */
function personalEntries(personal) {
  const folder = trimSlashes(personal?.folder)
  const prefix = folder ? `${folder}/` : ''
  return filesOf(personal?.files)
    .map((e) => ({ path: trimSlashes(e.path), link: e.link }))
    .filter((e) => e.path.startsWith(prefix))
    .map((e) => ({ path: e.path.slice(prefix.length), link: e.link }))
}

/** A party's folder name in the Party source: its name, made unique by its id when two parties share a name. */
function partyFolders(parties) {
  const list = Array.isArray(parties) ? parties.filter((p) => typeof p?.id === 'string' && typeof p?.name === 'string') : []
  const clean = (name) => name.replace(/\//g, '-').trim() || 'Party'
  const counts = new Map()
  for (const p of list) counts.set(clean(p.name), (counts.get(clean(p.name)) ?? 0) + 1)
  return list.map((p) => ({ folder: counts.get(clean(p.name)) > 1 ? `${clean(p.name)} (${p.id})` : clean(p.name), files: p.files }))
}

function partyEntries(parties) {
  return partyFolders(parties).flatMap(({ folder, files }) =>
    filesOf(files).map((e) => ({ path: `${folder}/${trimSlashes(e.path)}`, link: e.link })),
  )
}

const NO_LIST = Object.freeze({ available: false, sharesFolder: false, personal: [], party: [] })
let cached = null

/**
 * The member's lists, read at most once per LIST_TTL_MS. Never throws: a refusal, an unknown `version` or a fetch
 * error is empty lists with `available: false`, and is not kept.
 * @returns {Promise<{available: boolean, sharesFolder: boolean, personal: object[], party: object[]}>}
 */
export async function loadFileList(now = Date.now()) {
  if (cached && now - cached.at < LIST_TTL_MS) return cached.list
  try {
    // scan-ok fetch-url: a constant path under this page's own route prefix, so always this server's own origin.
    const res = await fetch(foundry.utils.getRoute(LIST_ROUTE), { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json()
    if (body?.version !== LIST_VERSION) throw new Error(`unknown version ${body?.version}`)
    const list = {
      available: true,
      sharesFolder: Boolean(trimSlashes(body.personal?.folder)),
      personal: personalEntries(body.personal),
      party: partyEntries(body.parties),
    }
    cached = { at: now, list }
    return list
  } catch (err) {
    console.warn('CFG Core | no file list for the picker:', err?.message || err)
    cached = null
    return NO_LIST
  }
}

/** Forget the kept list, so the next read asks again. */
export function forgetFileList() {
  cached = null
}

const hasExtension = (name, extensions) => {
  if (!extensions?.length) return true
  const lower = name.toLowerCase()
  return extensions.some((ext) => lower.endsWith(String(ext).toLowerCase()))
}

/**
 * The result of browsing one folder of a list, in the shape Foundry's own browse returns:
 * `dirs` are full folder paths, and each of `files` is the file's link.
 */
export function browseEntries(entries, target = '', options = {}) {
  const folder = trimSlashes(target)
  const prefix = folder ? `${folder}/` : ''
  const dirs = new Set()
  const files = []
  for (const entry of entries) {
    const path = trimSlashes(entry.path)
    if (!path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    const slash = rest.indexOf('/')
    if (slash > -1) dirs.add(prefix + rest.slice(0, slash))
    else if (rest && hasExtension(rest, options.extensions)) files.push({ name: rest, link: entry.link })
  }
  files.sort((a, b) => a.name.localeCompare(b.name))
  return {
    target: folder,
    dirs: [...dirs].sort((a, b) => a.localeCompare(b)),
    files: files.map((f) => f.link),
    gridSize: null,
    private: false,
    privateDirs: [],
    extensions: options.extensions ?? [],
  }
}

/**
 * The picker draws its tabs from the class's static `TABS.sources.tabs` (filtered in its `_prepareTabs`), not from
 * its `sources`, so each source needs its own tab and label.
 */
function addSourceTabs(FP) {
  const tabs = FP.TABS?.sources?.tabs
  if (!Array.isArray(tabs)) return
  for (const id of [PERSONAL_SOURCE, PARTY_SOURCE]) {
    if (tabs.some((tab) => tab.id === id)) continue
    const { label, icon } = SOURCE_LABELS[id]
    tabs.push({ id, group: 'sources', icon, label })
  }
}

/** The picker's source entries for a list: Personal always, Party only when a party of the member's has files here. */
export function sourcesFor(list) {
  const sources = { [PERSONAL_SOURCE]: { target: '', ...SOURCE_LABELS[PERSONAL_SOURCE] } }
  if (list.party.length) sources[PARTY_SOURCE] = { target: '', ...SOURCE_LABELS[PARTY_SOURCE] }
  return sources
}

/**
 * Add the sources to the picker class: each has a tab, browsing them reads the list, uploading into them is refused
 * (and not offered), and an opened picker lists them. A picker opened on a member's platform picture, which is in no
 * folder of the server's, starts where one does with nothing picked. Everything else in the picker stays stock.
 * @param {typeof FilePicker} FP
 */
export function installFileSources(FP) {
  const browse = FP.browse.bind(FP)
  const home = FP.LAST_BROWSED_DIRECTORY ?? ''
  const upload = FP.upload?.bind(FP)
  const createDirectory = FP.createDirectory?.bind(FP)
  const render = FP.prototype.render
  const prepareContext = FP.prototype._prepareContext
  const names = new Map() // link -> the file's clean name, for what the picker shows
  const told = new Set()
  const tellOnce = (line) => {
    if (told.has(line)) return
    told.add(line)
    ui.notifications?.info(line)
  }

  addSourceTabs(FP)

  FP.browse = async function (source, target, options = {}) {
    if (!isCfgSource(source)) return browse(source, isPlatformAvatar(target) ? home : target, options)
    const list = await loadFileList()
    if (!list.available) tellOnce(UNAVAILABLE_LINE)
    else if (source === PERSONAL_SOURCE && !list.sharesFolder) tellOnce(NO_SHARED_FOLDER_LINE)
    const entries = source === PARTY_SOURCE ? list.party : list.personal
    for (const { path, link } of entries) names.set(link, path.split('/').pop())
    return browseEntries(entries, target, options)
  }

  const refuse = (stock) =>
    function (source, ...rest) {
      if (!isCfgSource(source)) return stock(source, ...rest)
      ui.notifications?.warn(NO_UPLOAD_LINE)
      return Promise.resolve(null)
    }
  if (upload) FP.upload = refuse(upload)
  if (createDirectory) FP.createDirectory = refuse(createDirectory)

  FP.prototype.render = async function (...args) {
    const list = await loadFileList()
    if (this.sources && typeof this.sources === 'object') {
      delete this.sources[PARTY_SOURCE]
      Object.assign(this.sources, sourcesFor(list))
    }
    return render.apply(this, args)
  }

  // The picker names a file from the last segment of its path, which for a link carries the signature. Show the
  // clean name; the file's value (what a pick hands back) stays the link. Its form draws the Upload row from
  // `canUpload`, so a source that takes no upload clears it (the refusal above stays as a guard).
  if (prepareContext) {
    FP.prototype._prepareContext = async function (...args) {
      const context = await prepareContext.apply(this, args)
      if (context && isCfgSource(this.activeSource)) context.canUpload = false
      for (const file of Array.isArray(context?.files) ? context.files : []) {
        if (names.has(file?.url)) file.name = names.get(file.url)
      }
      return context
    }
  }
}
