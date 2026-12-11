/**
 * The release check can go red: each rule is broken once on a release that passes. Offline, on made-up code.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uploadContractProblems } from './check-foundry-uploads.mjs'

const GOOD = {
  'dist/server/views/upload.mjs':
    'route="/upload";_methods=["post"];t.hasPermission("FILES_UPLOAD"));error:`User does not have permission to upload files.`;const i=e.files.upload;await Files.upload(r,i,n)',
  'dist/server/express.mjs': 'a=r?"same-origin"!==r:!i||i!==o;if("POST"===e.method&&a)return',
  'dist/files/files.mjs': 'static async upload(t,e){return config.files.storages[t].upload(e)}',
  'dist/files/local.mjs': 't.mv(s,r)',
  'dist/database/sanitization.mjs': 'if(i&&!i.can("FILES_UPLOAD"))throw 0;fs.writeFileSync(t)',
  'client/applications/apps/file-picker.mjs': 'fd.set("upload", file); if ( response.error ) {}',
}
const release = (changes = {}) => new Map(Object.entries({ ...GOOD, ...changes }))

test('a release that takes uploads the known way passes', () => {
  assert.deepEqual(uploadContractProblems(release()), [])
})

test('a release that reads the file field with ?. passes: 14.371 does', () => {
  const view = GOOD['dist/server/views/upload.mjs'].replace('files.upload', 'files?.upload')
  assert.deepEqual(uploadContractProblems(release({ 'dist/server/views/upload.mjs': view })), [])
})

const BROKEN = {
  'the route moved': { 'dist/server/views/upload.mjs': GOOD['dist/server/views/upload.mjs'].replace('route="/upload"', 'route="/files"') },
  'the method changed': { 'dist/server/views/upload.mjs': GOOD['dist/server/views/upload.mjs'].replace('["post"]', '["put"]') },
  'the file field was renamed': { 'dist/server/views/upload.mjs': GOOD['dist/server/views/upload.mjs'].replace('files.upload', 'files.file') },
  'the permission went': { 'dist/server/views/upload.mjs': GOOD['dist/server/views/upload.mjs'].replace('hasPermission("FILES_UPLOAD")', 'isActive') },
  'the refusal reads differently': { 'dist/server/views/upload.mjs': GOOD['dist/server/views/upload.mjs'].replace('does not have permission', 'may not') },
  'the same-origin rule changed': { 'dist/server/express.mjs': 'if("POST"===e.method&&!e.headers.token)return' },
  'the client reads another field': { 'client/applications/apps/file-picker.mjs': 'fd.set("upload", file); if ( response.failure ) {}' },
  'an image in a document needs no permission': { 'dist/database/sanitization.mjs': 'fs.writeFileSync(t)' },
  'a server file writes that did not': { 'dist/server/sockets.mjs': 'fs.promises.writeFile(path,data)' },
  'a second way to upload': { 'dist/server/views/paste.mjs': 'await Files.upload("data",f,{})' },
}
for (const [name, changes] of Object.entries(BROKEN)) {
  test(`fails when ${name}`, () => {
    assert.equal(uploadContractProblems(release(changes)).length, 1)
  })
}

test('fails when a file it reads is gone', () => {
  const without = release()
  without.delete('dist/server/views/upload.mjs')
  assert.ok(uploadContractProblems(without).length > 0)
})
