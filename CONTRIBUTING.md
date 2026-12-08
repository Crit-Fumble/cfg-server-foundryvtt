# Contributing to cfg-server-foundryvtt

This is CFG's **server-side wrapper image** for FoundryVTT hosting — a strict
*additive* superset of the upstream `felddy/foundryvtt` image (see the README's
"Design" section) — plus the **CFG Server Manager** Foundry module under
`module/` (see the README's module section). There is no long-running
`npm run dev`. [`docs/layout.md`](docs/layout.md) says where each kind of file
and test lives.

## What you need

- **Docker** (with BuildKit) — the primary artifact is a container image.
- **Node.js >= 24** (see `.nvmrc`) — for the e2e harness and the module's
  jest suite.

## Build & run the image

```bash
npm run image:build
```

Run it as the README's "Build & run" shows.

**Before you touch the `Dockerfile`, run the contract check.** The image's
promises — additive superset of the pinned base, no ENTRYPOINT, uid 1000:1000,
`/data` empty, felddy's own scripts unmodified — are asserted, not just written
down:

```bash
npm run test:image-contract   # offline mutation suite over fixtures (no Docker)
npm run check:image-contract  # builds the image, pulls the base, runs probe containers
```

The offline half runs in the husky pre-push hook and in CI; the live half is
CI-only because it pulls the pinned felddy base plus the static-ffmpeg source
for the declared `COPY --from`. ⚠️ A green proves the image is an additive
superset carrying what cfg-core-server depends on. It does **not** prove Foundry
works — the licensed half (host-binding, `admin.txt` authenticating, the LevelDB
unlock, the `FOUNDRY_*` → `Config/options.json` mapping) lives in `tests/e2e/` and is
deliberately not in CI: a Foundry zip on a CI runner is an EULA question, and
license activations are a limited resource. Nothing exercises the route prefix
either: cfg-core-server launches every hosted Foundry with `FOUNDRY_ROUTE_PREFIX`,
but `tests/e2e/compose.yml` sets none and the specs pass `routePrefix: ''`, so a felddy
bump that breaks `check_health.sh`'s route-prefixed request passes both CI and
`tests/e2e/`.

Keep every
change **additive and reversible** — the README's "Design" section is the
contract; a wrapper that diverges from felddy's env/volume contract is a bug.

## End-to-end tests

The e2e environment brings up the wrapper in Docker and drives it with Playwright.

```bash
cp tests/e2e/.env.example tests/e2e/.env    # e2e config (Foundry credentials, etc.)
npm run e2e                                 # bash tests/e2e/run.sh — full up → test → down
npm run e2e:up                              # bring the compose stack up (--wait)
npm run e2e:logs                            # follow logs
npm run e2e:down                            # tear down (-v)
```

`tests/e2e/run.sh` seeds the test world, dnd5e and the dev install's signed, host-bound
license once from a provisioned Foundry install (`FOUNDRY_WORLD_SRC`, else the
`.dev-state` storage roots) and serves Foundry on host port `E2E_FOUNDRY_PORT`
(default 30001). See `tests/e2e/run.sh` for the flow.

## The Server Manager module (`module/`)

The module has its own npm install — **tokenless**: it depends on nothing
private — and its own suites, run as `module/tests/README.md` says.

⚠️ `npm run build:zip`, and so every release's `module.zip`, packs only
`module.json` plus `scripts/` (`PACK_DIRS` in
`module/build-zip.js`). The dev stack (core-server copies the whole
`module/` directory) and the module's e2e harness (bind-mounts `module/`) load
everything, so a file in any other directory, such as `templates/*.hbs`, works
locally and passes CI but is missing in production. Add any new runtime
directory to `PACK_DIRS`.

Husky pre-commit/pre-push at the repo root run the module's unit tests. The
module id `crit-fumble-core` must never change (worlds key their enable flag on
it), and `module.json` is the module's **only** version source.

## Commit messages & PRs

Use [Conventional Commits](https://www.conventionalcommits.org/)
(`feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `ci`, `build`). Fork, branch
from `next` (the release-candidate branch — `main` is released truth and is
only ever fast-forwarded to), keep changes additive/reversible, run the e2e suite for anything that
touches the image or its entrypoint, and explain the *why* in the PR description.

## License

Contributions are accepted under [AGPL-3.0-only](./LICENSE). By submitting a PR
you agree your contribution may be distributed under that license.
