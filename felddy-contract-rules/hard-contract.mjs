/**
 * FAMILY H — the absolute values and live probes core-server depends on.
 * Pure, as every part of felddy-contract-rules/ is: see declared.mjs.
 */

import { HARD_CONTRACT, STATIC_FFMPEG } from './declared.mjs'
import { deepEqual, parseEnv } from './passthrough.mjs'

/**
 * FAMILY H — absolute values + live-probe results. `probes` is the object main()
 * assembles; every field is REQUIRED, and a missing one is a FAILURE, never a skip
 * (empty output parsing as clean is this project's signature bug).
 */
export function checkHardContract(wrapper, probes, baseScripts, hard = HARD_CONTRACT, dockerfileText = '') {
  const problems = []
  const cfg = wrapper.Config || {}

  const need = (name, value) => {
    if (value === undefined || value === null || value === '') {
      problems.push(`H_PROBE ${name} produced no result — treat as FAILURE, never as a pass`)
      return false
    }
    return true
  }

  // H_USER — uid 1000:1000. Note: NOT 1000:1001; 1001 is CFG_DATA_GID, a
  // supplementary group core-server adds at launch.
  if (cfg.User !== hard.user) {
    problems.push(`H_USER Config.User is ${JSON.stringify(cfg.User)}, expected ${JSON.stringify(hard.user)}`)
  }
  if (need('uid', probes.uid) && Number(probes.uid) !== hard.uid) {
    problems.push(`H_USER runtime uid is ${probes.uid}, expected ${hard.uid} — every install tree on disk is owned by it`)
  }
  if (need('gid', probes.gid) && Number(probes.gid) !== hard.gid) {
    problems.push(`H_USER runtime gid is ${probes.gid}, expected ${hard.gid} (1001 is CFG_DATA_GID, a supplementary group added at launch — not this)`)
  }

  // H_ENTRYPOINT / H_WORKDIR — `exec ./entrypoint.sh` is RELATIVE.
  if (!deepEqual(cfg.Entrypoint, hard.entrypoint)) {
    problems.push(`H_ENTRYPOINT Config.Entrypoint is ${JSON.stringify(cfg.Entrypoint)}, expected ${JSON.stringify(hard.entrypoint)}`)
  }
  if (cfg.WorkingDir !== hard.workingDir) {
    problems.push(
      `H_WORKDIR Config.WorkingDir is ${JSON.stringify(cfg.WorkingDir)}, expected ` +
        `${JSON.stringify(hard.workingDir)} — the entrypoint path is relative to it`,
    )
  }

  // H_CMD — non-empty (entrypoint.sh dereferences $1 under `set -u`), and the data root.
  const cmd = cfg.Cmd || []
  if (!Array.isArray(cmd) || cmd.length === 0) {
    problems.push('H_CMD Config.Cmd is empty — entrypoint.sh reads "$1" under nounset, so this crash-loops with nothing in core-server\'s logs')
  } else {
    if (!/main\.mjs$/.test(cmd[0])) {
      problems.push(`H_CMD Cmd[0] is ${JSON.stringify(cmd[0])}, expected to end in main.mjs`)
    }
    if (!cmd.includes(hard.cmdMustContain)) {
      problems.push(
        `H_CMD Cmd lacks ${hard.cmdMustContain} — a moved data root makes every host-side ` +
          'read (license.json, module.json, world.json) silently see an empty tree',
      )
    }
  }

  // H_HEALTH — RANK 1. foundry-management.ts treats health `none` as READY, so an
  // image without a healthcheck makes EVERY launch platform-wide report ready early.
  const hc = cfg.Healthcheck
  if (!hc || !Array.isArray(hc.Test) || hc.Test.length === 0 || hc.Test[0] === 'NONE') {
    problems.push(
      'H_HEALTH the image declares no HEALTHCHECK — core-server reads health `none` as READY, ' +
        'so every launch would report ready before Foundry serves',
    )
  }

  // H_DATA_EMPTY — nothing baked under the VOLUME. This is why issue #1 was rejected:
  // the bind mount shadows anything COPY'd to /data.
  if (probes.dataEntries === undefined) problems.push('H_PROBE dataEntries missing — treat as FAILURE')
  else if (probes.dataEntries !== '') {
    problems.push(
      `H_DATA_EMPTY /data is not empty in the image: ${JSON.stringify(probes.dataEntries)} — a bind ` +
        'mount shadows it, so this ships nothing and hides that it ships nothing',
    )
  }

  // H_EXEC — the entrypoint is present and executable at the WORKDIR.
  if (need('entrypointExecutable', probes.entrypointExecutable) && probes.entrypointExecutable !== 'yes') {
    problems.push('H_EXEC ./entrypoint.sh is missing or not executable at the WORKDIR — `docker create` accepts this and it fails only at run time')
  }

  // H_SCRIPTS — THE COPY HIJACK. Config-identical, probe-identical, and still wrong.
  if (!probes.scriptDigests || Object.keys(probes.scriptDigests).length === 0) {
    problems.push('H_PROBE scriptDigests missing — treat as FAILURE')
  } else {
    const want = new Set(hard.scripts)
    const got = new Set(Object.keys(probes.scriptDigests))
    for (const s of want) if (!got.has(s)) problems.push(`H_SCRIPTS felddy script ${s} is missing from the image`)
    for (const s of got) if (!want.has(s)) problems.push(`H_SCRIPTS unexpected file /home/node/${s} — declare it or remove it`)
    for (const [name, digest] of Object.entries(probes.scriptDigests)) {
      const baseDigest = baseScripts?.[name]
      if (baseDigest && baseDigest !== digest) {
        problems.push(
          `H_SCRIPTS /home/node/${name} DIFFERS from the base (${baseDigest.slice(0, 12)}… -> ${digest.slice(0, 12)}…). ` +
            'A COPY over felddy\'s own scripts leaves Config deep-equal to the base and passes every other assertion here.',
        )
      }
    }
  }

  // H_OVERRIDE — core-server's VERBATIM entrypoint override still runs. Proves
  // WORKDIR resolution, the relative ./entrypoint.sh, and "$@" forwarding at once.
  if (need('overrideExit', probes.overrideExit) && Number(probes.overrideExit) !== 0) {
    problems.push(`H_OVERRIDE cfg-core-server's entrypoint override exited ${probes.overrideExit}, expected 0 — the hosted launch chain is broken`)
  }

  // H_VERSION — the Dockerfile's own stated felddy version vs the image's ENV.
  // Self-checking by design: upstream-watch rewrites the header's version along
  // with the FROM digest when it can map the digest to a 14.x tag, so a digest move
  // the header does not follow (a hand bump, or a failed tag lookup) goes red until
  // a human reconciles the header. No literal to rot in this file.
  const stated = (dockerfileText.match(/THE PIN BELOW IS felddy\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i) || [])[1]
  const envVersion = (parseEnv(cfg.Env).find(([k]) => k === 'FOUNDRY_VERSION') || [])[1]
  if (!stated) {
    problems.push(
      'H_VERSION the Dockerfile header no longer states the pinned felddy version ' +
        '("THE PIN BELOW IS felddy <x.y>") — that line is the check\'s only record of ' +
        'what the digest is supposed to be',
    )
  } else if (!envVersion) {
    problems.push('H_VERSION the image has no ENV FOUNDRY_VERSION — it decides which foundryvtt-<ver>.zip a fresh platform downloads')
  } else if (stated !== envVersion) {
    problems.push(
      `H_VERSION the Dockerfile header says felddy ${stated} but the image ships FOUNDRY_VERSION=${envVersion}. ` +
        'A digest bump moves this in total silence. While you are here, check that release.yml publishes a tag core-server will actually pull.',
    )
  }

  // H_PID1 / H_SIGTERM — felddy's bash supervisor is PID 1 and handles TERM promptly.
  if (need('pid1', probes.pid1) && !/entrypoint\.sh/.test(probes.pid1)) {
    problems.push(`H_PID1 PID 1 is ${JSON.stringify(probes.pid1)} — felddy's supervisor must be PID 1 or SIGTERM never reaches Foundry`)
  }
  if (probes.stopExitCode === undefined) problems.push('H_PROBE stopExitCode missing — treat as FAILURE')
  else if (Number(probes.stopExitCode) === 137) {
    problems.push(
      'H_SIGTERM the container was FORCE-KILLED (exit 137) instead of handling SIGTERM — ' +
        'a clean SIGTERM is the only thing that unlocks the world\'s LevelDB',
    )
  }
  if (probes.stopMs !== undefined && Number(probes.stopMs) > 5000) {
    problems.push(`H_SIGTERM the container took ${probes.stopMs}ms to stop — it is not handling SIGTERM promptly`)
  }

  // H_FFMPEG — the ONE declared addition (STATIC_FFMPEG) must actually run. A COPY
  // that lands the wrong file, a lost executable bit, or a dynamic binary missing
  // its libraries all pass C3 and P2 (a layer is a layer); only running it proves
  // it. core-server's media-ops job runner execs this path and would fail at
  // runtime, per job, with nothing in this repo's CI ever having said so.
  if (need('ffmpegVersion', probes.ffmpegVersion) && !/^ffmpeg version \S+/.test(String(probes.ffmpegVersion))) {
    problems.push(
      `H_FFMPEG ${hard.ffmpeg} -version printed ${JSON.stringify(probes.ffmpegVersion)}, expected "ffmpeg version …" — ` +
        'the declared static ffmpeg is missing, not executable, or not static',
    )
  }

  // H_FFMPEG_ENCODERS — core-server's gif→webm template encodes libvpx-vp9. A
  // digest bump to a build without libvpx passes every other rule and fails
  // per job in prod; it must go red here instead.
  if (need('ffmpegEncoders', probes.ffmpegEncoders) && !/\blibvpx-vp9\b/.test(String(probes.ffmpegEncoders))) {
    problems.push(
      `H_FFMPEG_ENCODERS ${hard.ffmpeg} -encoders lists no libvpx-vp9 — the data-ops gif→webm template cannot run on this build`,
    )
  }

  return problems
}
