const { test } = require('node:test')
const assert = require('node:assert/strict')
const { hostedUpdate } = require('../hosted-update')
const { updateRepository } = require('../repository-update')
const path = require('node:path')
function fixture(state) {
  const files = new Map(), sent = []
  return { files, sent, message: { send: async text => sent.push(text) }, options: {
    directory: '/bot', pause: async () => {},
    fs: {
      writeFile: async (name, data) => files.set(name, data),
      rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from) },
      readFile: async () => JSON.stringify({ id: JSON.parse(files.get(path.join('/bot', '.github-update-request.json'))).id, state, version: '6.0.11', error: 'Local customization conflict' }),
    },
  } }
}
test('hosted current version replies without restart acknowledgment', async () => {
  const f = fixture('current'); await hostedUpdate(f.message, f.options)
  assert.match(f.sent[0], /Checking GitHub/)
  assert.match(f.sent.at(-1), /latest GitHub version/)
  assert.equal(f.files.has(path.join('/bot', '.github-update-ack.json')), false)
})
test('hosted applied update replies before acknowledging its own restart', async () => {
  const f = fixture('updated'); await hostedUpdate(f.message, f.options)
  assert.match(f.sent.at(-1), /restarting/)
  assert.equal(JSON.parse(f.files.get(path.join('/bot', '.github-update-ack.json'))).id, JSON.parse(f.files.get(path.join('/bot', '.github-update-request.json'))).id)
})
test('hosted update failures reply without restarting', async () => {
  const f = fixture('error'); await hostedUpdate(f.message, f.options)
  assert.match(f.sent.at(-1), /customization conflict/)
  assert.equal(f.files.has(path.join('/bot', '.github-update-ack.json')), false)
})
test('hosted identity routes to broker without requiring PM2', async () => {
  let called = false
  await updateRepository({ send: async () => {} }, { instanceId: 'a'.repeat(32), hostedUpdate: async () => { called = true } })
  assert.equal(called, true)
})
