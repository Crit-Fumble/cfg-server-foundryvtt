/**
 * The people in the world's call who have no player here (they joined from its channel on the platform), listed under
 * the players' list, since Foundry's own dock draws only its users. A player who is out of the call gets a button to join it.
 */

'use strict'

const ID = 'cfg-voice-others'
let shown = []
/** What to draw once the players' list is there: a call can be joined, or refused, before Foundry has drawn it. */
let waiting = null

function place() {
  const existing = document.getElementById(ID)
  if (existing) return existing
  const list = document.createElement('aside')
  list.id = ID
  list.className = 'faded-ui'
  list.setAttribute('aria-label', 'Also in voice')
  list.style.cssText =
    'pointer-events:auto;box-sizing:border-box;width:200px;margin-top:6px;padding:6px 8px;border-radius:6px;' +
    'background:rgba(11,10,19,.75);color:#f0f0e0;font-size:13px'
  document.getElementById('players').after(list)
  return list
}

/** Foundry drew its players' list. */
export const playersDrawn = () => waiting?.()

/** `people` left out keeps those shown; `speaking` is the ids who speak now. */
export function showOthers(people = shown, { speaking = new Set(), join = null } = {}) {
  shown = people
  waiting = null
  if (people.length === 0 && !join) return void document.getElementById(ID)?.remove()
  if (!document.getElementById('players')) return void (waiting = () => showOthers(people, { speaking, join }))
  const list = place()
  if (join) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Join voice'
    button.addEventListener('click', () => {
      list.remove()
      join()
    })
    return void list.replaceChildren(button)
  }
  const title = document.createElement('strong')
  title.textContent = 'Also in voice'
  const rows = people.map((p) => {
    const row = document.createElement('div')
    row.dataset.member = p.id
    row.textContent = p.name
    row.style.cssText = `padding:2px 4px;border-radius:4px;outline:2px solid ${speaking.has(p.id) ? '#4ade80' : 'transparent'}`
    return row
  })
  list.replaceChildren(title, ...rows)
}
