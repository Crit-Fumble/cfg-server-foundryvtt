/**
 * The people in the world's call who have no player here (they joined from its channel on the platform), drawn in
 * Foundry's dock after its own users, with the same outline when they speak. Foundry's dock draws only its users, and
 * draws itself afresh, so these are put back after each drawing. `seat` is their Foundry user when they have one, whose
 * picture is theirs; the others' is the platform's (services/avatars.js).
 */

'use strict'

import { avatarOf } from '../services/avatars.js'

const FROM = 'in voice from Crit-Fumble'
let shown = []
let speaking = new Set()

function make(tag, className, ...children) {
  const element = document.createElement(tag)
  element.className = className
  element.append(...children)
  return element
}

function tile({ id, name, seat }) {
  const picture = make('img', 'user-avatar')
  const chosen = seat && seat.avatar !== CONST.DEFAULT_TOKEN ? seat.avatar : null
  picture.addEventListener('error', () => (picture.src = CONST.DEFAULT_TOKEN), { once: true })
  picture.src = chosen || avatarOf(id)
  picture.alt = ''
  const label = make('strong', '')
  label.textContent = name
  const nameplate = make('div', 'player-name ellipsis noanimate', label)
  nameplate.style.setProperty('--player-color', seat?.color?.css ?? 'transparent')
  nameplate.style.setProperty('--player-border', seat?.border?.css ?? 'currentcolor')
  const mark = make('div', 'notification-bar right', make('i', 'fa-solid fa-headset fa-fw'))
  mark.style.color = 'white'
  const view = make('div', 'camera-view', make('div', 'video-container', picture), mark, make('div', 'bottom', nameplate))
  view.dataset.member = id
  view.dataset.tooltipText = `${name}, ${FROM}`
  view.setAttribute('role', 'figure')
  view.setAttribute('aria-label', `${name}, ${FROM}`)
  view.classList.toggle('speaking', speaking.has(id))
  return view
}

const tiles = (dock) => [...dock.querySelectorAll('.camera-view[data-member]')]

/** Foundry hides its dock when each of its users is popped out of it; it stays while someone is drawn here. */
export function drawOthers() {
  const dock = document.getElementById('camera-views')
  if (!dock) return
  const old = tiles(dock)
  if (old.length === 0 && shown.length === 0) return
  for (const view of old) view.remove()
  dock.querySelector('.camera-container')?.append(...shown.map(tile))
  dock.hidden = shown.length === 0 && ui.webrtc.hidden
}

/** With nobody to show, who spoke is forgotten: the next call says it afresh. */
export function showOthers(people) {
  shown = people
  if (people.length === 0) speaking = new Set()
  drawOthers()
}

/** `ids` is everyone who speaks now. */
export function othersSpeaking(ids) {
  speaking = ids
  const dock = document.getElementById('camera-views')
  if (dock) for (const view of tiles(dock)) view.classList.toggle('speaking', ids.has(view.dataset.member))
}
