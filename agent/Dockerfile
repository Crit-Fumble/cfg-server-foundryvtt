# Service-GM drain driver — a one-shot headless Chromium container the platform
# spawns (sibling to a Foundry container) to drain the runtime-provision queue
# when a live world has invited players but no human GM connected. Kept OFF the
# wrapper image; launched on demand, reaped on exit (AutoRemove).
#
# The same image carries a bot persona's driver (persona-driver.mjs), which the
# platform starts with that script as its entrypoint when a persona is brought
# into a world, and only from an image with the persona-driver label below.
#
# Chromium-ONLY on a slim Node base — NOT the full mcr.microsoft.com/playwright
# image, which also ships Firefox + WebKit (the real on-disk delta is ~848MB ->
# ~650MB). Uses Playwright's OWN bundled Chromium. The hand-picked apt libs are
# Chromium's runtime deps — lighter than `playwright install --with-deps`.
#
# Base pinned by DIGEST, same rule as the wrapper's felddy base. A `v*` tag
# republishes :latest, and kind-image.ts pulls :latest with imagePull: always on
# EVERY user container launch — so a floating `22-bookworm-slim` would let a tag
# that changes no source still ship a different image to a live game night. This
# is the OCI index digest, so buildx still resolves the linux/amd64 child. The
# version in the tag is for the reader: with a digest present the builder ignores
# the tag, so a bump that edits only the tag rebuilds the OLD image (green, out of
# the gha cache). Bump deliberately, digest and tag together:
#   docker buildx imagetools inspect node:22-bookworm-slim       # the top Digest
#   docker buildx imagetools inspect node:22.<x>.<y>-bookworm-slim  # same Digest: that is the tag
#
# ⛔ Never below 22.23.4: older Node bundles a root store that still trusts the
# eMudhra intermediate CAs whose private keys became recoverable, and
# this image's Node fetches the Chromium it runs (`playwright install`, below).
FROM node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update && apt-get install -y --no-install-recommends \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 \
      libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 fonts-liberation \
 && rm -rf /var/lib/apt/lists/*

# ⚠️ The base digest above pins ONLY the base. Playwright is the other half, and
# it decides which Chromium `playwright install` downloads — so an unpinned range
# floats the browser this driver steers Foundry with, one layer BELOW a file that
# reads as pinned.
#
# So: an EXACT version + a committed package-lock.json + `npm ci` (which fails,
# rather than silently resolving, if the two disagree). The pin tracks the root
# package-lock.json, because tests/e2e/driver.spec.ts runs driver.mjs from the
# HOST — so the root lock is the Playwright that has actually driven Foundry.
# ⚠️ Bump BOTH together, and re-run `npm run e2e`; they are one decision.
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npx playwright install chromium \
 && rm -rf /root/.npm

COPY driver.mjs drain.mjs foundry-join.mjs persona-driver.mjs persona-rules.mjs persona-turn.mjs persona-chat.mjs persona-combat.mjs ./
COPY persona-tools/run.mjs persona-tools/read.mjs persona-tools/write.mjs persona-tools/undo.mjs persona-tools/combat.mjs ./persona-tools/
COPY persona-combat/state.mjs persona-combat/common.mjs persona-combat/dnd5e.mjs persona-combat/generic.mjs persona-combat/movement.mjs ./persona-combat/

# Non-root (defense in depth — this session is role-4 and loads arbitrary
# world/module JS). The browsers live in /ms-playwright (world-readable).
USER node

LABEL com.crit-fumble.persona-driver="2"
ENTRYPOINT ["node", "driver.mjs"]
