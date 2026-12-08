import { defineConfig } from '@playwright/test'

/**
 * e2e config for the cfg-server-foundryvtt wrapper. The standalone Foundry
 * container (tests/e2e/compose.yml) publishes 30000 on the host port below; these
 * tests drive a real browser against it to prove the wrapper serves Foundry.
 * Orchestration (compose up/down) is handled by tests/e2e/run.sh, not webServer,
 * so a failed test still tears the container down.
 */
const PORT = process.env.E2E_FOUNDRY_PORT ?? '30001'

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  reporter: [['line']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Foundry blocks its game UI below 1366x768 — give the headless browser a
    // desktop viewport so game.ready can fire.
    viewport: { width: 1600, height: 900 },
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
})
