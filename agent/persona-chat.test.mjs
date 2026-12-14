/**
 * Tests for what a persona posts in its world's chat (persona-chat.mjs): the model's words reach the page as text, every
 * message carries the AI label, and a reply is whispered to the GM who asked and the world's other human GMs, never to
 * the service-GM or a persona.
 */
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

import { AI_LABEL, escapeHtml, paragraphsHtml, personaMessageHtml, postPersonaMessage, whispersSinceInPage } from './persona-chat.mjs'
import { inPage, standInWorld } from './foundry-stand-in.test-helper.mjs'

const SELF = 'zzzz0123456789ab'
const GM = 'GamemasterUser01'
const ASSISTANT = 'AssistantUser002'
const PLAYER = 'PlayerUser000003'
const SERVICE_GM = 'CFGServiceGM0000'
const OTHER_PERSONA = 'zzzzfedcba987654'

let stand
beforeEach(() => {
  stand = standInWorld()
  stand.addUser({ id: SELF, name: 'FumbleBot', role: 3 })
  stand.addUser({ id: GM, name: 'Hob', role: 4 })
  stand.addUser({ id: ASSISTANT, name: 'Ash', role: 3, active: false })
  stand.addUser({ id: PLAYER, name: 'Pip', role: 1 })
  stand.addUser({ id: SERVICE_GM, name: 'Crit-Fumble Service', role: 4, active: false })
  stand.addUser({ id: OTHER_PERSONA, name: 'Another Helper', role: 3 })
  stand.install({ selfId: SELF })
})
afterEach(() => stand.uninstall())

test('the driver’s own words are text: markup in them is escaped, never run', () => {
  assert.equal(escapeHtml(`<img src=x onerror="alert('x')">&`), '&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;')
  const html = paragraphsHtml('<script>alert(1)</script>\n\nA second line\nand a break.')
  assert.equal(html, '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><p>A second line<br>and a break.</p>')
  assert.equal(paragraphsHtml('\r\n\r\n  \n'), '')
})

test('a reply’s body is core’s HTML as it came, and every part the driver adds is escaped', () => {
  const html = personaMessageHtml({ replyHtml: '<p>A <strong>goblin</strong>: AC 15.</p>', text: '<b>unused</b>', changes: ['<i>Goblin</i>'] })
  assert.ok(html.startsWith('<p>A <strong>goblin</strong>: AC 15.</p><ul><li>&lt;i&gt;Goblin&lt;/i&gt;</li></ul>'))
  assert.ok(!html.includes('unused'), 'the driver’s text stands in only when there is no reply')
  assert.ok(personaMessageHtml({ text: '<b>Stopped.</b>' }).startsWith('<p>&lt;b&gt;Stopped.&lt;/b&gt;</p>'))
})

test('every persona message carries the AI label, after its words, its changes and the way to undo them', () => {
  const plain = personaMessageHtml({ text: 'AC 15.' })
  assert.ok(plain.endsWith(`<em>${escapeHtml(AI_LABEL)}</em></p>`))
  assert.ok(!plain.includes('/undo'))

  const changed = personaMessageHtml({ text: 'Done.', changes: ['Copied <Goblin> from Monsters (SRD) into Actors'], undoable: true })
  assert.ok(changed.includes('<li>Copied &lt;Goblin&gt; from Monsters (SRD) into Actors</li>'))
  assert.ok(changed.includes('/undo'))
  assert.ok(changed.indexOf('/undo') < changed.indexOf(escapeHtml(AI_LABEL)))
})

test('a reply is whispered to the GM who asked and every other human GM, never a player, the service-GM or a persona', async () => {
  const flags = { 'crit-fumble-core': { persona: { ai: true } } }
  const posted = await postPersonaMessage({ inPage }, { content: '<p>Hi</p>', speakerUserId: ASSISTANT, flags })
  const [message] = stand.world.messages.contents
  assert.equal(posted.messageId, message.id)
  assert.deepEqual(message.whisper, [ASSISTANT, GM])
  assert.equal(message.author.id, SELF)
  assert.deepEqual(message.flags, flags)
})

test('with no human GM to whisper to, nothing is posted, since a message whispered to no one is public', async () => {
  stand.world.users.delete(GM)
  stand.world.users.delete(ASSISTANT)
  assert.deepEqual(await postPersonaMessage({ inPage }, { content: '<p>Hi</p>', speakerUserId: null, flags: {} }), { messageId: null })
  assert.equal(stand.world.messages.size, 0)
})

test('the whispers sent to the persona since it began signing in are read from the server, oldest first, as text', async () => {
  const since = Date.now() - 1000
  const server = Date.now()
  stand.addMessage({ author: GM, whisper: [SELF], content: 'From its last visit', timestamp: since - 10 * 60_000 })
  stand.addMessage({ author: GM, whisper: [SELF], content: 'Before it began signing in', timestamp: since - 1 })
  const second = stand.addMessage({ author: GM, whisper: [SELF], content: '<p>Create a <b>goblin</b></p>', timestamp: server + 2 })
  const first = stand.addMessage({ author: GM, whisper: [SELF], content: 'Hello', timestamp: server + 1 })
  const fromPlayer = stand.addMessage({ author: PLAYER, whisper: [SELF], content: 'Psst', timestamp: server + 3 })
  stand.addMessage({ author: GM, whisper: [ASSISTANT], content: 'To someone else', timestamp: server + 4 })
  stand.addMessage({ author: SELF, whisper: [GM], content: 'Its own', timestamp: server + 5 })

  const found = await inPage(whispersSinceInPage, { since })
  assert.deepEqual(
    found.map((m) => [m.messageId, m.authorId, m.authorRole, m.whisper, m.content]),
    [
      [first.id, GM, 4, [SELF], 'Hello'],
      [second.id, GM, 4, [SELF], 'Create a goblin'],
      [fromPlayer.id, PLAYER, 1, [SELF], 'Psst'],
    ],
  )
})
