/**
 * FAMILY C — the Dockerfile source, and the integration harness's base.
 * Pure, as every part of felddy-contract-rules/ is: see declared.mjs.
 */

import { ADDITIONS, NEVER_IN_DOCKERFILE } from './declared.mjs'

/**
 * Split a Dockerfile into LOGICAL lines: comments and blanks dropped, backslash
 * continuations joined. Parser directives (`# syntax=`) are comments to this, and
 * are returned separately because they are not instructions but do affect builds.
 */
export function parseDockerfile(text) {
  const directives = []
  const logical = []
  let pending = ''
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (!pending && /^\s*#/.test(line)) {
      const m = line.match(/^\s*#\s*(syntax|escape|check)\s*=\s*(.+?)\s*$/i)
      if (m) directives.push({ name: m[1].toLowerCase(), value: m[2] })
      continue
    }
    if (!pending && line.trim() === '') continue
    const joined = pending + line.replace(/\\\s*$/, '')
    if (/\\\s*$/.test(line)) {
      pending = joined
      continue
    }
    pending = ''
    if (joined.trim() !== '') logical.push(joined.trim())
  }
  if (pending.trim() !== '') logical.push(pending.trim())
  return { directives, logical }
}

/** Parse `LABEL key="value"` (single-pair form, which is all this Dockerfile uses). */
export function parseLabelLine(line) {
  const m = line.match(/^LABEL\s+([\w.\-]+)\s*=\s*"([^"]*)"\s*$/i)
  if (!m) return null
  return { key: m[1], value: m[2] }
}

/**
 * FAMILY C — the SOURCE stayed additive.
 * Returns [] when clean, else one string per problem.
 */
export function checkDockerfile(text, additions = ADDITIONS) {
  const problems = []
  const { logical } = parseDockerfile(text)

  // C6 first: the allowlist itself must not permit a NEVER instruction. Checked
  // before anything uses ADDITIONS.instructions, so widening it cannot help.
  for (const pat of additions.instructions) {
    for (const never of NEVER_IN_DOCKERFILE) {
      if (pat.test(`${never} x`)) {
        problems.push(
          `C6 ADDITIONS.instructions declares a pattern (${pat}) that would permit ${never}, ` +
            `which may never appear. The allowlist cannot be widened to admit it.`,
        )
      }
    }
  }

  // C4 — forbidden instructions, case-insensitive and indentation-tolerant.
  // `   entrypoint ["/x"]` builds and applies; matching /^ENTRYPOINT/ would miss it.
  for (const line of logical) {
    const keyword = (line.match(/^([A-Za-z]+)\b/) || [])[1]
    if (!keyword) continue
    const upper = keyword.toUpperCase()
    if (NEVER_IN_DOCKERFILE.includes(upper)) {
      problems.push(
        `C4 forbidden instruction ${upper} in the Dockerfile: ${JSON.stringify(line)}. ` +
          (upper === 'ENTRYPOINT'
            ? 'felddy\'s entrypoint + bash supervisor must stay PID 1 — a clean SIGTERM is the ' +
              'only thing that unlocks the world\'s LevelDB on shutdown.'
            : `${upper} overrides part of the felddy contract this image inherits.`),
      )
    }
  }

  // C1 — exactly one FROM, digest-pinned to felddy.
  const froms = logical.filter((l) => /^FROM\s/i.test(l))
  if (froms.length !== 1) {
    problems.push(`C1 expected exactly 1 FROM, found ${froms.length}`)
  } else if (!/^FROM\s+felddy\/foundryvtt@sha256:[0-9a-f]{64}\s*$/i.test(froms[0])) {
    problems.push(
      `C1 FROM must be felddy/foundryvtt pinned by DIGEST, got ${JSON.stringify(froms[0])}. ` +
        'A tag form floats: felddy rolled 14.361 -> 14.364 under this project once already.',
    )
  }

  // C2 — the declared LABELs, exactly: no missing, no extra, no duplicates, no drift.
  const seen = new Map()
  for (const line of logical.filter((l) => /^LABEL\s/i.test(l))) {
    const parsed = parseLabelLine(line)
    if (!parsed) {
      problems.push(`C2 unparseable LABEL (expected LABEL key="value"): ${JSON.stringify(line)}`)
      continue
    }
    if (seen.has(parsed.key)) problems.push(`C2 duplicate LABEL ${parsed.key}`)
    seen.set(parsed.key, parsed.value)
  }
  for (const [key, want] of Object.entries(additions.labels)) {
    if (!seen.has(key)) problems.push(`C2 declared LABEL ${key} missing from the Dockerfile`)
    else if (seen.get(key) !== want) {
      problems.push(`C2 LABEL ${key}: Dockerfile has ${JSON.stringify(seen.get(key))}, ADDITIONS declares ${JSON.stringify(want)}`)
    }
  }
  for (const key of seen.keys()) {
    if (!(key in additions.labels)) problems.push(`C2 undeclared LABEL ${key} — add it to ADDITIONS.labels or remove it`)
  }

  // C3 — no undeclared instruction of any kind.
  for (const line of logical) {
    if (!additions.instructions.some((p) => p.test(line))) {
      problems.push(`C3 undeclared instruction: ${JSON.stringify(line)} — declare it in ADDITIONS.instructions`)
    }
  }

  return problems
}

/**
 * FAMILY C, second file — the module's integration harness must run the SAME base
 * the wrapper ships.
 *
 * A rolling `felddy/foundryvtt:14` in `module/tests/docker-compose.yml` would drift
 * from the Dockerfile's digest invisibly: felddy rolls `:14`, so the licensed
 * integration suite could go green against a base the platform does not ship,
 * and nothing would say so.
 *
 * Compares digests only. The harness's FOUNDRY_VERSION is deliberately NOT checked
 * — the Foundry APP version is per-install platform state resolved at launch, and
 * pinning it to the image would be the `ARG FOUNDRY_VERSION` anti-pattern the
 * Dockerfile forbids.
 */
export function checkHarnessBase(dockerfileText, composeText) {
  const problems = []
  const fromDigest = (dockerfileText.match(/^FROM\s+felddy\/foundryvtt@(sha256:[0-9a-f]{64})/im) || [])[1]
  const composeRef = (composeText.match(/^\s*image:\s*(felddy\/foundryvtt\S*)/im) || [])[1]

  if (!composeRef) {
    problems.push(
      'C7 module/tests/docker-compose.yml no longer names a felddy/foundryvtt image — ' +
        'if the harness moved to another base, update this check rather than deleting it',
    )
    return problems
  }
  const composeDigest = (composeRef.match(/@(sha256:[0-9a-f]{64})$/) || [])[1]
  if (!composeDigest) {
    problems.push(
      `C7 module/tests/docker-compose.yml uses ${composeRef} — a FLOATING tag. felddy rolls ` +
        '`:14`, so the licensed integration suite would silently test a base this repo does ' +
        'not ship. Pin it to the Dockerfile\'s digest.',
    )
  } else if (fromDigest && composeDigest !== fromDigest) {
    problems.push(
      `C7 the integration harness pins ${composeDigest.slice(0, 19)}… but the Dockerfile ships ` +
        `${fromDigest.slice(0, 19)}… — bump both together, or the suite proves the wrong base`,
    )
  }
  return problems
}
