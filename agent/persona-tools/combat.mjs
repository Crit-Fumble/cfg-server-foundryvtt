/**
 * A GM's tools for a fight, in a whispered turn: describe the fight on the scene the GM views, and hand the persona
 * combatants to run ("take the goblins") or take them back. Handing one over sets the flag
 * `flags[MODULE_ID].assignedTo` on its combatant to the persona's Foundry user; on that combatant's turns the driver plays
 * it (persona-combat.mjs). A player's character is never handed over, and is described with its player's screen name,
 * which core drops with the character's name unless that player let personas read their characters.
 * Undoing a hand-over puts each flag back while nothing has changed it since.
 */
import { MODULE_ID } from '../persona-chat.mjs'

/** In the page: the fight on the scene the speaker views (or the active one), its combatants in turn order. */
export function describeCombatInPage({ speakerUserId, scope }) {
  const game = globalThis.game
  const viewed = game.users.get(speakerUserId)?.viewedScene
  const sceneId = viewed || game.scenes.active?.id || null
  const fights = Array.from(game.combats.contents ?? game.combats).filter((c) => !c.scene || c.scene.id === sceneId)
  const combat = fights.find((c) => c.active) ?? fights.find((c) => c.started) ?? fights[0]
  if (!combat) return { found: false }
  const scene = combat.scene ?? game.scenes.get(sceneId)
  const users = Array.from(game.users.contents ?? game.users)
  const playerOf = (a) => {
    const owners = users.filter((u) => !u.isGM && a.testUserPermission?.(u, 'OWNER') === true)
    owners.sort((x, y) => Number(y.character?.id === a.id) - Number(x.character?.id === a.id) || String(x.id).localeCompare(String(y.id)))
    return owners.length > 0 ? String(owners[0].name).trim().slice(0, 120) || null : null
  }
  const size = scene?.grid?.size || 1
  const dims = scene?.dimensions ?? { sceneX: 0, sceneY: 0 }
  const turns = Array.from(combat.turns ?? [])
  return {
    found: true,
    scene: scene?.name ?? null,
    round: combat.round,
    started: combat.started === true,
    current: combat.combatant?.id ?? null,
    combatants: turns.map((c) => {
      const pc = c.actor?.hasPlayerOwner === true
      const token = c.token
      return {
        id: c.id,
        name: c.name,
        pc,
        player: pc ? playerOf(c.actor) : null,
        initiative: c.initiative ?? null,
        square: token ? { column: Math.floor((token.x - dims.sceneX) / size), row: Math.floor((token.y - dims.sceneY) / size) } : null,
        defeated: c.defeated === true,
        hidden: c.hidden === true,
        runBy: c.flags?.[scope]?.assignedTo ?? null,
      }
    }),
  }
}

export function combatText(fight, selfId) {
  if (!fight.found) return 'There is no fight on the scene the GM is viewing.'
  const current = fight.combatants.find((c) => c.id === fight.current)
  const turn = current ? `${current.name}’s turn` : 'no one’s turn'
  const lines = [`Fight${fight.scene ? ` on "${fight.scene}"` : ''}: ${fight.started ? `round ${fight.round}, ${turn}` : 'not started'}.`]
  for (const c of fight.combatants) {
    const facts = [
      c.pc ? `${c.player ? `${c.player}’s` : 'a player’s'} character` : null,
      c.square ? `at column ${c.square.column}, row ${c.square.row}` : null,
      c.initiative === null ? 'no initiative' : `initiative ${c.initiative}`,
      c.defeated ? 'defeated' : null,
      c.hidden ? 'hidden' : null,
      c.runBy === selfId ? 'you run it' : c.runBy ? 'another persona runs it' : null,
    ].filter(Boolean)
    lines.push(`- ${c.name} [combatant ${c.id}]: ${facts.join(', ')}`)
  }
  if (fight.combatants.length === 0) lines.push('- no combatants')
  return lines.join('\n')
}

/**
 * In the page: combatants of any fight in the world handed to the persona (`take`) or back to the GM. One the world
 * refuses (`refused`) keeps none of the others from changing, or from `/undo`.
 */
export async function assignCombatantsInPage({ combatantIds, take, scope, selfId }) {
  const game = globalThis.game
  const key = `flags.${scope}.assignedTo`
  const out = { changed: [], players: [], missing: [], unchanged: [], refused: [] }
  for (const id of combatantIds) {
    const combatant = Array.from(game.combats.contents ?? game.combats)
      .map((c) => c.combatants.get(id))
      .find(Boolean)
    if (!combatant) out.missing.push(id)
    else if (combatant.actor?.hasPlayerOwner) out.players.push(id)
    else {
      const before = combatant.flags?.[scope]?.assignedTo ?? null
      const after = take ? selfId : before === selfId ? null : before
      if (before === after) {
        out.unchanged.push(combatant.name)
        continue
      }
      try {
        await combatant.update({ [key]: after })
      } catch {
        out.refused.push(combatant.name)
        continue
      }
      out.changed.push({ name: combatant.name, uuid: combatant.uuid, before: { [key]: before }, after: { [key]: after } })
    }
  }
  return out
}

/** A GM's tools for a fight, by name: `(input, turn, io) => { ok, content, undo?, changes? }`. */
export const COMBAT_GM_TOOLS = {
  async describe_combat(_input, turn, io) {
    const fight = await io.inPage(describeCombatInPage, { speakerUserId: turn.speakerUserId, scope: MODULE_ID })
    const selfId = await io.inPage(() => globalThis.game.user.id)
    return { ok: fight.found, content: combatText(fight, selfId) }
  },

  async assign_combatants({ combatantIds, take }, turn, io) {
    const selfId = await io.inPage(() => globalThis.game.user.id)
    const ids = (Array.isArray(combatantIds) ? combatantIds : []).map(String)
    const result = await io.inPage(assignCombatantsInPage, { combatantIds: ids, take: take === true, scope: MODULE_ID, selfId })
    const names = result.changed.map((c) => c.name)
    const parts = []
    if (names.length > 0) parts.push(`${take ? 'You now run' : 'The GM runs again'}: ${names.join(', ')}.`)
    if (result.unchanged.length > 0) parts.push(`Already so: ${result.unchanged.join(', ')}.`)
    if (result.refused.length > 0) parts.push(`The world refused it for: ${result.refused.join(', ')}.`)
    if (result.players.length > 0) parts.push(`Not taken: ${result.players.length} player’s character(s), which their players run.`)
    if (result.missing.length > 0) parts.push(`No combatant has the id ${result.missing.join(', ')}.`)
    if (result.changed.length === 0) return { ok: false, content: parts.join(' ') || 'Nothing changed.' }
    const said = take ? `I now run ${names.join(', ')} on their turns` : `The GM runs ${names.join(', ')} again`
    return {
      ok: true,
      content: parts.join(' '),
      undo: result.changed.map(({ uuid, before, after }) => ({ op: 'restore', uuid, before, after })),
      changes: [said],
    }
  },
}
