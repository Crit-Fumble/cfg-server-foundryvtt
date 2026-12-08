/**
 * felddy-contract-rules/ — the PURE decisions behind check-felddy-contract, and this file the facts they hold the
 * image to: the declared additions and the hard contract.
 *
 * Every function in this folder takes plain facts and returns problem strings, and every docker call lives in the
 * IO shell (check-felddy-contract.mjs). That split is what lets felddy-contract-rules.test.mjs mutate facts
 * offline — no Docker, no registry, no network — and prove each rule can actually go RED.
 *
 * Read check-felddy-contract.mjs first: it carries the WHY (the three families, the three traps, and what a green
 * here does not mean).
 *
 * ⚠️ Nothing in this folder may import node:child_process, node:fs, or anything else with IO. The moment it does,
 * the offline suite stops being offline and the mutation tests start needing a Docker daemon to run.
 */

// ── THE DECLARED ADDITIVE SURFACE ───────────────────────────────────────────
// The ONE place a legitimately-added capability is declared. Everything else is
// compared against the base and must be identical. Adding a capability means
// editing THIS object — which is the point: the addition becomes reviewable.
/**
 * The ONE filesystem addition: a static ffmpeg binary (owner decision
 * 2026-09-06 — "ffmpeg in the Foundry container for now"). Source is pinned by
 * its manifest-LIST digest so the same COPY resolves arm64 on a dev Mac and
 * amd64 in CI/prod. Bumping ffmpeg = a new digest HERE and in the Dockerfile;
 * the COPY pattern below is built from these values, so they cannot drift apart
 * without C3 going red. Why static, why here, why not exec: Dockerfile header.
 */
export const STATIC_FFMPEG = {
  source: 'mwader/static-ffmpeg',
  // 9.0.1 manifest-list digest (amd64 + arm64). On this build: libvpx-vp9 is
  // present, the gif→webm argv template yields valid EBML, a playlist named .gif
  // is refused under `-f gif`. Bumping = new digest here (the Dockerfile COPY is
  // checked against it) + re-running those three checks.
  digest: 'sha256:54e55b0cb8f672870fc38ceb2e6c411855cb3b39c505f5f3b2505ee01ed5f2b7',
  path: '/usr/local/bin/ffmpeg',
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
/** The exact Dockerfile line ADDITIONS admits — also what the mutation suite builds its fixture from. */
export const STATIC_FFMPEG_COPY_LINE = `COPY --from=${STATIC_FFMPEG.source}@${STATIC_FFMPEG.digest} /ffmpeg ${STATIC_FFMPEG.path}`
const STATIC_FFMPEG_COPY_RE = new RegExp(
  `^COPY\\s+--from=${escapeRe(STATIC_FFMPEG.source)}@${escapeRe(STATIC_FFMPEG.digest)}\\s+/ffmpeg\\s+${escapeRe(STATIC_FFMPEG.path)}\\s*$`,
  'i',
)

export const ADDITIONS = {
  /** LABELs the wrapper sets. Four of these deliberately OVERRIDE felddy's own. */
  labels: {
    'org.opencontainers.image.title': 'cfg-server-foundryvtt',
    'org.opencontainers.image.description':
      'CFG server-side wrapper for FoundryVTT hosting — additive felddy superset',
    'org.opencontainers.image.source': 'https://github.com/Crit-Fumble/cfg-server-foundryvtt',
    'org.opencontainers.image.licenses': 'AGPL-3.0-only',
    /**
     * The tool contract: a comma list of tools this image can run as an
     * ephemeral job. cfg-core-server's data-ops catalog offers an op only when
     * the launch image carries the tool's token here — so an image without
     * ffmpeg never advertises "Convert to WebM". Not a runtime switch.
     */
    'com.crit-fumble.tools': 'ffmpeg',
  },
  /**
   * ENV the wrapper adds, name -> its REQUIRED DEFAULT-OFF value. Empty today.
   * This is what makes "byte-identical until a capability is turned on"
   * machine-checked rather than aspirational: a capability shipping ON fails here.
   */
  env: {},
  /**
   * Filesystem layers the wrapper adds. ONE: the static ffmpeg binary
   * (STATIC_FFMPEG). P2 counts exactly this many — a duplicated COPY line passes
   * C3 (the text is admitted) and is caught HERE as two layers against one.
   */
  layers: 1,
  /**
   * Dockerfile instruction forms that may appear. A line matching none of these is
   * an undeclared instruction and fails. Comments and blanks are stripped first.
   * The COPY pattern is EXACT — source, digest and destination — so a floating
   * tag, another digest, or another destination is undeclared (C3).
   */
  instructions: [/^FROM\s/i, /^LABEL\s/i, STATIC_FFMPEG_COPY_RE],
}

/**
 * Instructions that may NEVER appear, no matter what ADDITIONS declares — each
 * would override part of the felddy contract this image exists to inherit.
 * `checkDockerfile` also refuses to let ADDITIONS.instructions whitelist one of
 * these, so the allowlist cannot be widened to sneak an ENTRYPOINT past family C.
 */
export const NEVER_IN_DOCKERFILE = [
  'ENTRYPOINT', // the whole reason this check exists — felddy's supervisor must stay PID 1
  'CMD', // core-server re-supplies Cmd from image config; an override desyncs it
  'USER', // uid 1000 is what every install tree on disk is owned by
  'WORKDIR', // `exec ./entrypoint.sh` is RELATIVE to /home/node
  'VOLUME', // /data is felddy's; a second VOLUME shadows bind mounts
  'EXPOSE',
  'HEALTHCHECK', // health `none` is read as READY by foundry-management.ts
  'ARG', // ⛔ `ARG FOUNDRY_VERSION` is a permanent anti-pattern here (Dockerfile header)
  'ONBUILD',
  'SHELL',
  'STOPSIGNAL', // SIGTERM is the only thing that unlocks the world's LevelDB
]

/** Absolute values cfg-core-server depends on at launch. Guards UPSTREAM drift. */
export const HARD_CONTRACT = {
  user: 'node',
  uid: 1000,
  gid: 1000,
  entrypoint: ['./entrypoint.sh'],
  workingDir: '/home/node',
  /** The declared static ffmpeg — core-server's media-ops job runner execs exactly this path. */
  ffmpeg: STATIC_FFMPEG.path,
  cmdMustContain: '--dataPath=/data',
  /** felddy's own files. An exact key set — a new or removed script fails too. */
  scripts: [
    'authenticate.js',
    'backoff.sh',
    'cache_prune.sh',
    'check_health.sh',
    'download_lock.sh',
    'entrypoint.sh',
    'env_flag.js',
    'env_flag.sh',
    'get_license.js',
    'get_release_url.js',
    'image_version.txt',
    'launcher.sh',
    'lifecycle.sh',
    'logging.js',
    'logging.sh',
    'patch_lang.js',
    'release_verify.sh',
    'set_options.js',
    'set_password.js',
  ],
}

/**
 * cfg-core-server's container entrypoint override, VERBATIM from
 * foundry-management.ts. Copied rather than imported — this repo has no
 * dependency on core-server, and a copy that drifts is caught by H_OVERRIDE
 * failing, which is louder than a stale import would be.
 */
export const CORE_SERVER_ENTRYPOINT_OVERRIDE =
  'umask 0002; chmod -R g+w /data/Data/worlds /data/Config 2>/dev/null || true; exec ./entrypoint.sh "$@"'
