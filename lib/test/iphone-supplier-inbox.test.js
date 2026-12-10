const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { Readable } = require('node:stream')
const { createSupplierInbox, RECEIVER, ADMIN } = require('../iphone-supplier-inbox')
const URL = 'https://genyinter.net/api/v1/suivi/SYNTHETIC-test-token-123456'
function fixture(t, enabled = true, receiver = RECEIVER) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kentech-supplier-test-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  let downloads = 0
  const client = { user: { id: receiver + ':1@s.whatsapp.net' }, downloadMedia: async () => {
    downloads++; return Readable.from([Buffer.from('synthetic npvs bytes')])
  } }
  const inbox = createSupplierInbox(client, directory, { enabled, mediaDirectory: directory })
  const raw = (id, message, sender = ADMIN, extra = {}) => ({key: {id, remoteJid: sender + '@s.whatsapp.net', ...extra}, messageTimestamp: Math.floor(Date.now()/1000), message})
  const call = async (action, body) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : [])
    req.url = '/internal/iphone-supplier/' + action; req.method = body ? 'POST' : 'GET'
    let result
    await inbox.handle(req, (code, data) => { result = { ...data, code } })
    return result
  }
  return { inbox, raw, call, client, directory, downloads: () => downloads }
}
test('accepts only admin NPV forwards and tracking links on the named bot', async t => {
  const f = fixture(t)
  await f.inbox.capture({type: 'notify', messages: [
    f.raw('link', {conversation: URL}),
    f.raw('file', {documentWithCaptionMessage: {message: {documentMessage: {fileName: 'Geny••• (1).npvs', fileLength: 20, caption: 'Order #10'}}}}),
    f.raw('stranger', {conversation: URL}, '237670000001'),
    f.raw('unrelated', {conversation: 'Private unrelated conversation'}),
    f.raw('photo', {imageMessage: {caption: URL}}),
    f.raw('self', {conversation: URL}, ADMIN, {fromMe: true}),
    f.raw('group', {conversation: URL}, ADMIN, {remoteJid: '123@g.us'}),
    f.raw('once', {viewOnceMessage: {message: {documentMessage: {fileName: 'secret.npvs'}}}})
  ]})
  const result = await f.call('events')
  assert.equal(result.receiver, RECEIVER); assert.equal(result.admin, ADMIN)
  assert.deepEqual(result.events.map(r => r.message_id).sort(), ['file', 'link'])
  assert.equal(result.events.find(r => r.message_id==='file').media.filename, 'Geny••• (1).npvs')
  assert.equal(f.downloads(), 1)
  assert.equal((await f.call('settings', {enabled: true})).code, 404)
  assert.equal((await f.call('send', {text: 'forbidden'})).code, 404)
  await f.call('ack', {ids: ['link', 'file']})
  assert.equal((await f.call('events')).events.length, 0)
})
test('disabled or wrong receiving account never captures or exposes events', async t => {
  for (const f of [fixture(t, false), fixture(t, true, '237650000000')]) {
    await f.inbox.capture({type: 'notify', messages: [f.raw('link', {conversation: URL})]})
    assert.equal((await f.call('events')).code, 403)
    assert.equal(f.downloads(), 0)
  }
})
test('replayed forwarded documents download once and oversized files are rejected', async t => {
  const f = fixture(t)
  const message = f.raw('file', {documentMessage: {fileName: 'Plan.npvs', fileLength: 20}})
  await f.inbox.capture({type: 'notify', messages: [message]})
  await f.inbox.capture({type: 'notify', messages: [message]})
  await f.inbox.capture({type: 'notify', messages: [f.raw('large', {documentMessage: {fileName: 'Large.npvs', fileLength: 1000001}})]})
  assert.equal(f.downloads(), 1)
  assert.equal((await f.call('events')).events.filter(e => e.media).length, 1)
})
test('reconnect keeps the intake start time and accepts queued forwards', async t => {
  const f = fixture(t)
  const settingsFile = path.join(f.directory, 'iphone-supplier', 'settings.json')
  const settings = JSON.parse(fs.readFileSync(settingsFile))
  settings.since = Date.now() - 60000
  fs.writeFileSync(settingsFile, JSON.stringify(settings))
  const restarted = createSupplierInbox(f.client, f.directory, {enabled: true, mediaDirectory: f.directory})
  const queued = f.raw('queued', {conversation: URL})
  queued.messageTimestamp = Math.floor((Date.now()-30000)/1000)
  await restarted.capture({type: 'notify', messages: [queued]})
  assert.equal((await f.call('events')).events[0].message_id, 'queued')
})
