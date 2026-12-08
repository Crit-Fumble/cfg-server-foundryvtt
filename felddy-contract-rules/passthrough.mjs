/**
 * FAMILY P — the wrapper is an additive superset of the base it names.
 * Pure, as every part of felddy-contract-rules/ is: see declared.mjs.
 */

import { ADDITIONS } from './declared.mjs'

/** Deep structural equality for the plain JSON `docker image inspect` emits. */
export function deepEqual(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
}

/** Split ["K=V", ...] into an ordered list of [k, v]. */
export function parseEnv(list) {
  return (list || []).map((e) => {
    const i = e.indexOf('=')
    return i === -1 ? [e, ''] : [e.slice(0, i), e.slice(i + 1)]
  })
}

/**
 * FAMILY P — the wrapper is an additive superset of the base it names.
 * `wrapper`/`base` are the OBJECTS from `docker image inspect --format '{{json .}}'`.
 */
export function checkPassthrough(wrapper, base, additions = ADDITIONS) {
  const problems = []

  // P1 — same platform, else every other comparison is noise. The pinned base is a
  // 4-platform manifest list; comparing two children of it finds nothing real.
  if (wrapper.Architecture !== base.Architecture || wrapper.Os !== base.Os) {
    problems.push(
      `P1 platform mismatch: wrapper ${wrapper.Os}/${wrapper.Architecture} vs base ${base.Os}/${base.Architecture}. ` +
        'Resolve both on the same host before comparing.',
    )
    return problems // everything downstream would be noise
  }

  // P2 — the base's layers are an unmodified PREFIX; additions are exactly declared.
  const wl = wrapper.RootFS?.Layers || []
  const bl = base.RootFS?.Layers || []
  const sharedOk = bl.every((l, i) => wl[i] === l)
  if (!sharedOk) {
    problems.push('P2 the base\'s own layers were MODIFIED — this is no longer a superset of the base, it is a fork of it')
  }
  const added = wl.length - bl.length
  if (added !== additions.layers) {
    problems.push(
      `P2 wrapper adds ${added} filesystem layer(s), ADDITIONS.layers declares ${additions.layers}`,
    )
  }

  // P3 — UNION SWEEP over Config, so a field nobody enumerated is still compared.
  // Labels and Env are handled separately (both have declared additions).
  const skip = new Set(['Labels', 'Env'])
  const keys = new Set([...Object.keys(wrapper.Config || {}), ...Object.keys(base.Config || {})])
  for (const k of keys) {
    if (skip.has(k)) continue
    if (!deepEqual(wrapper.Config?.[k], base.Config?.[k])) {
      problems.push(
        `P3 Config.${k} differs from the base: wrapper ${JSON.stringify(wrapper.Config?.[k])} vs base ${JSON.stringify(base.Config?.[k])}`,
      )
    }
  }

  // P4 — labels: base labels pass through; declared ones carry CFG values; no extras.
  const wLabels = wrapper.Config?.Labels || {}
  const bLabels = base.Config?.Labels || {}
  for (const [k, v] of Object.entries(bLabels)) {
    if (k in additions.labels) continue // deliberately overridden
    if (wLabels[k] !== v) {
      problems.push(`P4 inherited label ${k} changed: ${JSON.stringify(wLabels[k])} (base: ${JSON.stringify(v)})`)
    }
  }
  for (const [k, v] of Object.entries(additions.labels)) {
    if (wLabels[k] !== v) {
      problems.push(`P4 declared label ${k} is ${JSON.stringify(wLabels[k])}, expected ${JSON.stringify(v)}`)
    }
  }
  for (const k of Object.keys(wLabels)) {
    if (!(k in bLabels) && !(k in additions.labels)) {
      problems.push(`P4 undeclared label ${k} on the image`)
    }
  }

  // P5 — env: the base's env is an ordered PREFIX; additions exactly declared, each
  // carrying its default-OFF value. This is the "until a capability is turned on" half.
  const wEnv = parseEnv(wrapper.Config?.Env)
  const bEnv = parseEnv(base.Config?.Env)
  for (let i = 0; i < bEnv.length; i++) {
    const [bk, bv] = bEnv[i]
    const got = wEnv[i]
    if (!got || got[0] !== bk || got[1] !== bv) {
      const gotText = got ? `${got[0]}=${got[1]}` : 'nothing'
      problems.push(`P5 base ENV ${bk}=${bv} is missing or changed at position ${i} (got ${gotText})`)
    }
  }
  const extra = wEnv.slice(bEnv.length)
  for (const [k, v] of extra) {
    if (!(k in additions.env)) {
      problems.push(
        `P5 undeclared ENV ${k} added by the wrapper — declare it in ADDITIONS.env with its default-OFF value`,
      )
    } else if (additions.env[k] !== v) {
      problems.push(
        `P5 ENV ${k} ships as ${JSON.stringify(v)} but must default OFF as ${JSON.stringify(additions.env[k])}`,
      )
    }
  }
  for (const k of Object.keys(additions.env)) {
    if (!extra.some(([ek]) => ek === k)) {
      problems.push(`P5 declared ENV ${k} is not on the image`)
    }
  }

  return problems
}
