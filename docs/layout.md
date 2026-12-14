# Where code lives

| path | holds |
|---|---|
| `Dockerfile` | The wrapper image: the pinned felddy Foundry image, plus what a hosted launch adds to it. |
| `check-felddy-contract.mjs` | The check that the image stays an additive superset of its pinned base. Its rules are in `felddy-contract-rules/`, one file per family, with their test beside them. |
| `check-foundry-uploads.mjs` | The check that a Foundry release still lets a player put a file on the server only in the ways the platform checks. Run it on a release's zip before hosting that release (`npm run check:uploads -- <zip>`); `tests/e2e/run.sh` runs it on the one it boots. |
| `agent/` | The driver image: the service-GM's `driver.mjs` and what it does with each queue item (`drain.mjs`, tested beside it), a bot persona's `persona-driver.mjs` with its rules (`persona-rules.mjs`), its turn (`persona-turn.mjs`), what it posts in chat (`persona-chat.mjs`), the tools it runs in the world (`persona-tools/`), and the turns of the combatants a GM hands it (`persona-combat.mjs`, with each game system's tools and how far a combatant moves in `persona-combat/`), the sign-in both drivers share (`foundry-join.mjs`), its Dockerfile and lockfile, and the check that its Playwright pin agrees with the root one. Its tests run the in-page functions against a stand-in for Foundry (`foundry-stand-in.test-helper.mjs`). |
| `module/` | The `crit-fumble-core` Foundry module: `module.json`, `scripts/`, the zip builder (`build-zip.js`), the version-bump guard, and `tests/`. |
| `module/scripts/` | Everything the release zip ships, and nothing else. `module.js` is the one entry; `views/` draws into the page; `services/` reads Foundry's globals and the browser's. |
| `tests/e2e/` | The wrapper's end-to-end suite: the image on its own, a licensed Foundry, Playwright. It runs locally, never in CI. |
| `tests/repo/` | Checks of the repo as a whole: the gitleaks rules. |

## Tests

- A unit test sits beside its file: `check-version-bump.mjs` is tested by `check-version-bump.test.mjs`.
- The module is the exception. `build-zip.js` packs all of `module/scripts/`, so a test beside its file would ship to
  every world. The module's unit tests sit in `module/tests/unit/`, named for the file they test, and its end-to-end
  suite against a real Foundry in `module/tests/e2e/`. `module/tests/README.md` says how to run each.
- An end-to-end test drives a running Foundry as its user does. The wrapper's sit in `tests/e2e/`; a journey through
  the platform is tested on the platform's own e2e stack.
- A check of the repo as a whole sits in `tests/repo/`.

## Size

A file that grows past 400 lines becomes a folder named for it, holding its parts. 800 lines is the cap.
