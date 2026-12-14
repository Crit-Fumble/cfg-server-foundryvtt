/**
 * How far a combatant moves on a turn the persona runs, in a game system with no tools of its own (persona-combat.mjs).
 * The page reads every number its system defines on the actor under a key named speed or movement (`SPEED_KEY`), and
 * `systemSpeed` picks the walking one. A system that defines none leaves it to a GM: the persona whispers the GMs
 * `speedQuestion` and holds that turn until one whispers back a distance (`distanceAnswer`). The dnd5e system's own
 * speed is read from its sheet instead (persona-combat/state.mjs).
 *
 * A speed is in the scene's units: a system's field is taken to measure in the units its scenes use.
 */

/** A key of an actor's system data whose numbers are a speed. */
export const SPEED_KEY = /^(speed|movement)$/i
/** Past any speed a scene measures; the courier's bound on one. */
export const MAX_SPEED = 10_000

/** A key that names a speed other than walking, or a part of one. */
const NOT_WALKING = /^(fly|flying|swim|swimming|climb|climbing|burrow|burrowing|hover|bonus|bonuses|mod|mods|modifier|modifiers)$/i
/** The last key of a speed's path, best first, below a speed key that holds the number itself. */
const SPEED_LEAVES = ['total', 'value', 'walk', 'land', 'base']

const round = (n) => Math.round(n * 10) / 10

/** Where a path's last key puts it among speeds: 0 for a speed key's own number, null for no speed at all. */
function leafRank(leaf) {
  if (SPEED_KEY.test(leaf)) return 0
  const at = SPEED_LEAVES.indexOf(leaf.toLowerCase())
  return at === -1 ? null : at + 1
}

/**
 * The combatant's walking speed from its system's fields (`{ path, value }`, a path of keys below the actor's system
 * data), or null when none fits: a speed key's own number first, then its total, value, walk, land or base, the shortest
 * path, then the first by name. A path through another kind of speed, a bonus or a modifier never counts.
 * @returns {{ path: string, value: number } | null}
 */
export function systemSpeed(fields) {
  const ranked = []
  for (const { path, value } of fields) {
    const keys = String(path).split('.')
    if (!Number.isFinite(value) || value <= 0 || value > MAX_SPEED) continue
    if (!keys.some((k) => SPEED_KEY.test(k)) || keys.some((k) => NOT_WALKING.test(k))) continue
    const rank = leafRank(keys.at(-1))
    if (rank !== null) ranked.push({ path: String(path), value, rank, depth: keys.length })
  }
  ranked.sort((a, b) => a.rank - b.rank || a.depth - b.depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return ranked.length > 0 ? { path: ranked[0].path, value: ranked[0].value } : null
}

/** What a GM is whispered when the system names no speed for a combatant. */
export function speedQuestion({ name, units, squareDistance }) {
  const inUnits = units ? `, or of ${units}, such as ${round(6 * squareDistance)} ${units}` : ''
  return (
    `How far can ${name} move this turn? Whisper me a number of squares, such as 6${inUnits}. ` +
    'I hold its turn until a GM answers, and keep the answer for the rest of this fight.'
  )
}

const FEET = ['ft', 'feet', 'foot', "'"]
const SQUARES = ['', 'sq', 'square', 'squares']
/** A whispered distance: a number, then squares or the scene's units, or nothing for squares. */
const DISTANCE = /^(\d{1,4}(?:\.\d{1,2})?)\s?([a-z'"]{0,8})\.?$/

/**
 * A GM's whisper read as how far a combatant moves (`6`, `6 squares`, `30 ft`), in the scene's units; null for anything
 * else, which the persona reads as an ordinary whisper. Feet count as the scene's units when the scene measures in feet.
 * @returns {{ distance: number, squares: number } | null}
 */
export function distanceAnswer(text, { units, squareDistance }) {
  const said = String(text).trim().toLowerCase()
  if (said.length > 24) return null
  const match = DISTANCE.exec(said)
  if (!match) return null
  const [number, unit] = [Number(match[1]), match[2]]
  const sceneUnits = String(units ?? '').trim().toLowerCase()
  const perSquare = Number(squareDistance) > 0 ? Number(squareDistance) : null
  let distance = null
  if (SQUARES.includes(unit) && perSquare) distance = number * perSquare
  else if (unit && (unit === sceneUnits || (FEET.includes(unit) && FEET.includes(sceneUnits)))) distance = number
  if (distance === null || distance > MAX_SPEED) return null
  return { distance: round(distance), squares: perSquare ? round(distance / perSquare) : null }
}

/** What the persona says once a GM has answered how far a combatant moves. */
export function speedAnswerText(name, { distance, squares }, units) {
  const far = squares === null ? `${distance} ${units}` : `${squares} squares${units ? ` (${distance} ${units})` : ''}`
  return `${name} moves up to ${far} a turn for the rest of this fight.`
}
