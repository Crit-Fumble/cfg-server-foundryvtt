#!/usr/bin/env node
/**
 * How a Foundry release lets a player put a file on the server, checked against what the platform that hosts it relies
 * on. The platform checks an upload before Foundry stores it, by standing in front of Foundry's one upload request, so
 * a release that changes that request, or adds another way to write a player's file, must be read before it is hosted.
 *
 *   node check-foundry-uploads.mjs <foundryvtt-X.Y.zip> [more.zip ...]
 *
 * It reads the release's own code from the zip and runs none of it. Exit 1 names what changed; exit 2 means a zip could
 * not be read, which proves nothing. After reading a change, update the rule here with the platform's code.
 */
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const UPLOAD_VIEW = 'dist/server/views/upload.mjs'
const FILES = 'dist/files/files.mjs'
const SERVER = 'dist/server/express.mjs'
const SANITIZER = 'dist/database/sanitization.mjs'
const CLIENT = 'client/applications/apps/file-picker.mjs'

/** Text each file must still hold, in one of the ways named, and what breaks on the platform when it does not. */
const MUST_HOLD = [
  { file: UPLOAD_VIEW, text: 'route="/upload"', why: 'the path the platform sends to its check' },
  { file: UPLOAD_VIEW, text: '_methods=["post"]', why: 'the method the platform sends to its check' },
  { file: UPLOAD_VIEW, text: ['files.upload', 'files?.upload'], why: 'the form field that carries the file' },
  { file: UPLOAD_VIEW, text: 'hasPermission("FILES_UPLOAD")', why: "the world's own permission decides who may upload" },
  { file: UPLOAD_VIEW, text: 'does not have permission to upload files', why: 'the refusal the platform reads before it takes a file' },
  { file: SERVER, text: '"same-origin"!==', why: 'Foundry takes a POST only with the same-origin mark the platform passes on' },
  { file: CLIENT, text: 'response.error', why: "the client shows the platform's refusal from this field" },
  { file: CLIENT, text: 'fd.set("upload", file)', why: 'the form the client sends' },
  { file: SANITIZER, text: 'can("FILES_UPLOAD")', why: 'an image saved inside a document needs the same permission' },
]

/** Every server file that writes to disk or to a bucket. A new one may be a new way in for a player's file. */
const WRITERS = new Set([
  'dist/core/certificates.mjs',
  'dist/core/config.mjs',
  'dist/core/game.mjs',
  'dist/core/license.mjs',
  'dist/core/update.mjs',
  SANITIZER,
  'dist/files/downloader.mjs',
  FILES,
  'dist/files/local.mjs',
  'dist/files/s3.mjs',
  'dist/init.mjs',
  'dist/packages/installer.mjs',
  'dist/packages/module.mjs',
  'dist/packages/package-backups.mjs',
  'dist/packages/package.mjs',
  'dist/packages/world.mjs',
])
const WRITES = /writeFile|createWriteStream|putObject|\.mv\(/

/** The only server files that start an upload: the view, and the service it calls. */
const UPLOADERS = new Set([UPLOAD_VIEW, FILES])
const UPLOADS = /\.upload\(/

/**
 * @param {Map<string, string>} release the release's server code and its file picker, by path
 * @returns {string[]} what changed, empty when nothing did
 */
export function uploadContractProblems(release) {
  const problems = []
  for (const { file, text, why } of MUST_HOLD) {
    const forms = [text].flat()
    if (!forms.some((form) => release.get(file)?.includes(form))) problems.push(`${file} no longer holds ${forms.join(' or ')}: ${why}`)
  }
  for (const [file, code] of release) {
    if (!file.startsWith('dist/')) continue
    if (WRITES.test(code) && !WRITERS.has(file)) problems.push(`${file} writes files and did not before: can a player's file arrive through it?`)
    if (UPLOADS.test(code) && !UPLOADERS.has(file)) problems.push(`${file} starts an upload and did not before: does it pass ${UPLOAD_VIEW}?`)
  }
  return problems
}

const MAX_CODE_BYTES = 256 * 1024 * 1024

/** @returns {Map<string, string>} */
function readRelease(zip) {
  const unzip = (args) => execFileSync('unzip', args, { maxBuffer: MAX_CODE_BYTES, encoding: 'utf8' })
  const files = unzip(['-Z1', zip]).split('\n').filter((f) => f === CLIENT || (f.startsWith('dist/') && f.endsWith('.mjs')))
  if (!files.includes(UPLOAD_VIEW)) throw new Error(`no ${UPLOAD_VIEW} in it`)
  return new Map(files.map((f) => [f, unzip(['-p', zip, f])]))
}

function main(zips) {
  if (zips.length === 0) {
    console.error('usage: node check-foundry-uploads.mjs <foundryvtt-X.Y.zip> [more.zip ...]')
    return 2
  }
  let code = 0
  for (const zip of zips) {
    let problems
    try {
      problems = uploadContractProblems(readRelease(zip))
    } catch (err) {
      console.error(`✗ ${zip} could not be read: ${err.message.split('\n')[0]}`)
      code = 2
      continue
    }
    if (problems.length === 0) console.log(`✓ ${zip}: uploads arrive the way the platform checks them`)
    else {
      console.error(`✗ ${zip} changed how a file arrives:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
      code ||= 1
    }
  }
  return code
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
