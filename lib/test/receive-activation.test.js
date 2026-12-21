const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { prepare, health } = require('../receive-activation')
function setup({ fail = false, native = false } = {}) {
  const jobs = new Map(), calls = [], options = { auth: { mock: true } }
  const socket = { ev: new EventEmitter(), ws: Object.assign(new EventEmitter(), { isOpen: true }),
    sendNode: async node => { calls.push(node); if (fail) throw new Error('mock failure') } }
  if (native) socket.ws.on('CB:status', () => {})
  prepare(options, { schedule: fn => { const id = {}; jobs.set(id, fn); return id }, cancel: id => jobs.delete(id) }).attach(socket)
  const tick = async () => { const [id, fn] = jobs.entries().next().value; jobs.delete(id); await fn() }
  const preview = count => socket.ws.emit('CB:ib,,offline_preview', { content: [{ tag: 'offline_preview', attrs: { count } }] })
  return { socket, jobs, calls, tick, preview }
}
test('silent completed connections send no extra traffic; no content is retained', () => {
  const x = setup(); x.socket.ev.emit('connection.update', { connection: 'open' })
  x.socket.ws.emit('CB:message', { private: 'mock-secret' })
  assert.equal(x.jobs.size, 0); assert.equal(x.calls.length, 0)
  assert.equal(health(x.socket).received_nodes, 1)
  assert.equal(JSON.stringify(health(x.socket)).includes('mock-secret'), false)
})
test('quiet incomplete offline batches request the next 100 until real completion', async () => {
  const x = setup(); x.preview('494')
  assert.equal(health(x.socket).offline_pending, 494)
  await x.tick(); await x.tick()
  assert.equal(x.calls.length, 2)
  assert.deepEqual(x.calls[0], { tag: 'ib', attrs: {}, content: [{ tag: 'offline_batch', attrs: { count: '100' } }] })
  x.socket.ws.emit('CB:ib,,offline', {})
  assert.equal(x.jobs.size, 0); assert.equal(health(x.socket).offline_complete, true)
})
test('offline traffic defers next request; disconnect and failed send stop requests', async () => {
  const x = setup(); x.preview('200'); const first = [...x.jobs.keys()][0]
  x.socket.ws.emit('frame', { attrs: { offline: 'true' } })
  assert.equal(x.jobs.has(first), false); assert.equal(x.jobs.size, 1)
  x.socket.ev.emit('connection.update', { connection: 'close' }); assert.equal(x.jobs.size, 0)
  const y = setup({ fail: true }); y.preview('200'); await y.tick()
  assert.equal(y.jobs.size, 0); assert.equal(health(y.socket).receive_control_failed, true)
})
test('repeated previews cannot exceed 50 extra requests per socket', async () => {
  const x = setup(); x.preview('9999')
  while (x.jobs.size) await x.tick()
  x.preview('9999'); assert.equal(x.jobs.size, 0); assert.equal(x.calls.length, 50)
})
test('top-level status transport ACK preserves routing attrs without viewing content', async () => {
  const x = setup()
  x.socket.ws.emit('CB:status', { tag: 'status', attrs: { id: 'mock-id', from: 'mock@lid', type: 'media',
    participant: 'mock-participant', recipient: 'mock-recipient' }, content: 'mock-secret' })
  await Promise.resolve()
  assert.deepEqual(x.calls, [{ tag: 'ack', attrs: { id: 'mock-id', class: 'status', to: 'mock@lid', type: 'media',
    participant: 'mock-participant', recipient: 'mock-recipient' } }])
  assert.equal(health(x.socket).status_acks, 1)
  assert.equal(JSON.stringify(health(x.socket)).includes('mock-secret'), false)
})
test('native status handling, malformed packets, failed ACKs and closed sockets remain safe', async () => {
  const x = setup({ native: true }); assert.equal(x.socket.ws.listenerCount('CB:status'), 1)
  const y = setup({ fail: true })
  y.socket.ws.emit('CB:status', { tag: 'status', attrs: {} }); assert.equal(y.calls.length, 0)
  y.socket.ws.emit('CB:status', { tag: 'status', attrs: { id: 'mock' } }); await Promise.resolve()
  assert.equal(health(y.socket).receive_control_failed, true)
  y.socket.ev.emit('connection.update', { connection: 'close' })
  y.socket.ws.emit('CB:status', { tag: 'status', attrs: { id: 'mock2' } }); assert.equal(y.calls.length, 1)
})

test('contact status payload enters the existing receiver once with original tag and contents',async()=>{
  const x=setup(),received=[]
  x.socket.ws.on('CB:message',node=>received.push(node))
  const node={tag:'status',attrs:{id:'isolated-status',from:'status@broadcast',participant:'123@lid'},content:[{tag:'enc',attrs:{type:'skmsg'},content:Buffer.from('opaque fixture')} ]}
  x.socket.ws.emit('CB:status',node)
  await Promise.resolve()
  assert.equal(received.length,1);assert.equal(received[0],node);assert.equal(node.tag,'status')
  assert.equal(x.calls.length,0) // Receiver owns ACK/processing; no duplicate ACK.
  assert.equal(health(x.socket).status_payloads,1);assert.equal(health(x.socket).status_routed,1)
  assert.equal(JSON.stringify(health(x.socket)).includes('opaque fixture'),false)
})

test('payload fallback is monitored when receiver is absent; unrelated control packets remain ACK-only',async()=>{
  const x=setup()
  x.socket.ws.emit('CB:status',{tag:'status',attrs:{id:'missing-receiver',from:'status@broadcast'},content:[{tag:'enc'}]})
  await Promise.resolve()
  assert.equal(health(x.socket).status_receiver_unavailable,1);assert.equal(health(x.socket).status_routed,0)
  assert.equal(x.calls.length,1)
  const y=setup(),received=[];y.socket.ws.on('CB:message',node=>received.push(node))
  for(const from of ['123@g.us','123@newsletter'])y.socket.ws.emit('CB:status',{tag:'status',attrs:{id:from,from},content:[{tag:'enc'}]})
  await Promise.resolve();assert.equal(received.length,0);assert.equal(y.calls.length,2)
})
