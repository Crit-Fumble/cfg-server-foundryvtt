/**
 * Signs a headless browser into a running Foundry world as one user, for the drivers the platform starts beside a
 * Foundry container (driver.mjs, persona-driver.mjs). `foundryUrl` includes the world's route prefix: Foundry serves
 * `/join`, `/game` and every asset under it.
 *
 * A driver never POSTs /quit, which stops the world for everyone; it leaves by closing its browser.
 */
import { chromium } from '@playwright/test'

/** Headless Chromium, or the system one at CHROMIUM_PATH. */
export function launchDriverBrowser() {
  const launchOpts = { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] }
  if (process.env.CHROMIUM_PATH) launchOpts.executablePath = process.env.CHROMIUM_PATH
  return chromium.launch(launchOpts)
}

/** The /join handshake as the user, then the game page. Throws when Foundry refuses the credential. */
export async function joinWorld(page, { foundryUrl, userId, password }) {
  // page.request shares the context's cookie jar, so the session /join sets is the page's.
  await page.request.get(`${foundryUrl}/join`)
  // Both id keys: Foundry <= 14.363 reads `userid`, >= 14.367 reads `userId`.
  // `Sec-Fetch-Site`: Foundry 14.368+ answers 400 to a POST with neither a same-origin Sec-Fetch-Site nor a matching
  // Origin, before /join runs, and a request from this process carries neither.
  const r = await page.request.post(`${foundryUrl}/join`, {
    form: { action: 'join', userid: userId, userId, password },
    headers: { 'Sec-Fetch-Site': 'same-origin', Accept: 'application/json, text/html' },
  })
  const body = await r.text()
  if (!/LoginSuccess|"status"\s*:\s*"success"/.test(body)) {
    throw new Error(`/join rejected the credential for ${userId}: ${body.slice(0, 160)}`)
  }
  await page.goto(`${foundryUrl}/game`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
}
