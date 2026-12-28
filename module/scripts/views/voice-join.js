/** The button under the players' list for a player who is out of the world's call and can join it. */

'use strict'

const ID = 'cfg-voice-join'
/** The join on offer; a call can be refused before Foundry has drawn its players' list. */
let offered = null

export function offerJoin(join) {
  offered = join
  drawJoin()
}

export function withdrawJoin() {
  offered = null
  document.getElementById(ID)?.remove()
}

/** Also for when Foundry draws its players' list. */
export function drawJoin() {
  const players = document.getElementById('players')
  if (!offered || !players || document.getElementById(ID)) return
  const join = offered
  const button = document.createElement('button')
  button.id = ID
  button.type = 'button'
  button.className = 'faded-ui'
  button.textContent = 'Join voice'
  button.style.cssText = 'pointer-events:auto;width:200px;margin-top:6px'
  button.addEventListener('click', () => {
    withdrawJoin()
    join()
  })
  players.after(button)
}
