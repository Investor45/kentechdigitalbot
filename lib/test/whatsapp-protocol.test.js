const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createResolver } = require('../whatsapp-protocol')

test('verified web version overrides stale client options without changing auth', async () => {
  let received, calls = 0
  const socket = {}, auth = { mock: true }
  const api = { makeWASocket: config => { received = config; return socket },
    fetchLatestWaWebVersion: async () => { calls++; return { isLatest: true, version: [2, 3000, 1056643362] } } }
  const resolve = createResolver(api)
  const [first, second] = await Promise.all([resolve(), resolve()])
  const config = { auth, version: [2, 3000, 1], keepAliveIntervalMs: 20000 }
  assert.equal(first.default(config), socket)
  assert.equal(received.auth, auth)
  assert.equal(received.keepAliveIntervalMs, 20000)
  assert.deepEqual(received.version, [2, 3000, 1056643362])
  assert.deepEqual(config.version, [2, 3000, 1])
  assert.deepEqual((await second.fetchLatestBaileysVersion()).version, received.version)
  assert.equal(calls, 1)
})

for (const response of [{ isLatest: false, version: [2, 3000, 123] }, { isLatest: true, version: [2, 3000, 'bad'] }, { isLatest: true, version: [1, 3000, 123] }]) {
  test('unverified or malformed response preserves existing API: ' + JSON.stringify(response), async () => {
    const api = { fetchLatestWaWebVersion: async () => response }
    assert.equal(await createResolver(api)(), api)
  })
}

test('refresh failure retains last verified version and retries after cache interval', async () => {
  let clock = 1, calls = 0
  const api = { makeWASocket: c => c, fetchLatestWaWebVersion: async () => {
    calls++; if (calls === 2) throw new Error('mock timeout')
    return { isLatest: true, version: [2, 3000, calls === 1 ? 123 : 456] }
  } }
  const resolve = createResolver(api, { now: () => clock })
  assert.deepEqual((await resolve()).default({}).version, [2, 3000, 123])
  clock += 21600001
  assert.deepEqual((await resolve()).default({}).version, [2, 3000, 123])
  clock += 21600001
  assert.deepEqual((await resolve()).default({}).version, [2, 3000, 456])
})

test('initial network failure preserves existing defaults', async () => {
  const api = { fetchLatestWaWebVersion: async () => { throw new Error('mock offline') } }
  assert.equal(await createResolver(api)(), api)
})
