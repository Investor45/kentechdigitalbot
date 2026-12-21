const test = require('node:test')
const assert = require('node:assert/strict')
const { attach, installClient } = require('../status-viewer')
const STATUS = 'status@broadcast'
const now = 1800000000000
function raw(id = 'status1', participant = '123@s.whatsapp.net', extra = {}) {
  return { key: { remoteJid: STATUS, participant, id }, messageTimestamp: now / 1000, message: { conversation: 'test' }, ...extra }
}
function fixture(options = {}) {
  let processEvents
  const receipts = [], reports = []
  const socket = { ev: { process: cb => { processEvents = cb } }, sendReceipt: async (...args) => { receipts.push(args) } }
  attach(socket, { now: () => now, report: value => reports.push(value), ...options })
  return { socket, receipts, reports, send: events => processEvents(events) }
}

test('fresh self-chat commands enter notify from append/history once without replaying other chats', async () => {
  let processEvents
  const listeners={},batches=[]
  const socket={user:{id:'123:1@s.whatsapp.net',lid:'456@lid'},ev:{
    on:(name,fn)=>{listeners[name]=fn},process:fn=>{processEvents=fn},
    emit:(name,event)=>{listeners[name]?.(event);return processEvents({[name]:event})}
  }}
  attach(socket,{now:()=>now,prefix:'^!'})
  socket.ev.process(async events=>{batches.push(events['messages.upsert'])})
  const self=id=>({key:{remoteJid:'456@lid',remoteJidAlt:'123@s.whatsapp.net',fromMe:true,id},messageTimestamp:now/1000,message:{conversation:'!ping'}})
  const ordinary={...self('other'),key:{...self().key,fromMe:false,remoteJid:'999@s.whatsapp.net',remoteJidAlt:undefined}}
  await socket.ev.emit('messages.upsert',{type:'append',messages:[self('one'),ordinary]})
  assert.equal(batches[0].type,'append');assert.deepEqual(batches[0].messages,[ordinary])
  assert.equal(batches[1].type,'notify');assert.equal(batches[1].messages[0].key.id,'one')
  await socket.ev.emit('messages.upsert',{type:'notify',messages:[self('one')]})
  assert.equal(batches.at(-1).messages.length,0)
  listeners['messaging-history.set']({messages:[self('two'),{...self('old'),messageTimestamp:now/1000-60},ordinary]})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(batches.at(-1).messages.map(raw=>raw.key.id),['two'])
})

const settle = () => new Promise(resolve => setImmediate(resolve))
test('plain no-dl views phone and LID statuses without entering legacy resolution or downloads', async () => {
  const f = fixture({ getSettings: () => ({ AUTO_STATUS_VIEW: 'no-dl' }) })
  const batches = []
  f.socket.ev.process(async batch => batches.push(batch))
  for (const type of ['notify', 'append']) {
    await f.send({ 'messages.upsert': { type, messages: [raw(type, '456:2@lid')] } })
  }
  await settle()
  assert.equal(f.receipts.length, 2)
  assert.ok(f.receipts.every(args => args[1] === '456@lid' && args[3] === 'read'))
  assert.equal(batches.flatMap(batch => batch['messages.upsert'].messages).length, 0)
  assert.equal(f.reports.at(-1).viewed, 2)
})

test('no-dl reads the live per-session setting and excludes own, expired and duplicate statuses', async () => {
  const states = require('../config')
  states.statusViewerTest = { env: { AUTO_STATUS_VIEW: 'no-dl' } }
  try {
    const f = fixture()
    f.socket.levanterId = 'statusViewerTest'
    f.socket.user = { id: '789:2@s.whatsapp.net', lid: '999@lid' }
    f.socket.ev.process(async () => {})
    await f.send({ 'messages.upsert': { type: 'notify', messages: [
      raw('good'), raw('good'), raw('ownPhone', '789@s.whatsapp.net'), raw('ownLid', '999@lid'),
      raw('expired', undefined, { messageTimestamp: now / 1000 - 86401 }),
      raw('invalid', '123@g.us'), raw('future', undefined, { messageTimestamp: now / 1000 + 301 }),
    ] } })
    await settle()
    assert.equal(f.receipts.length, 1)
    states.statusViewerTest.env.AUTO_STATUS_VIEW = 'false'
    await f.send({ 'messages.upsert': { type: 'notify', messages: [raw('disabled')] } })
    await settle()
    assert.equal(f.receipts.length, 1)
  } finally { delete states.statusViewerTest }
})

test('no-dl retries failed receipts and permits redelivery after retry exhaustion', async () => {
  const f = fixture({ getSettings: () => ({ AUTO_STATUS_VIEW: 'no-dl' }), pause: async () => {} })
  let attempts = 0
  f.socket.sendReceipt = async () => { attempts++; throw Error('offline') }
  f.socket.ev.process(async () => {})
  const event = { 'messages.upsert': { type: 'notify', messages: [raw()] } }
  await f.send(event)
  await settle()
  assert.equal(attempts, 3)
  f.socket.sendReceipt = async () => { attempts++ }
  await f.send(event)
  await settle()
  assert.equal(attempts, 4)
  assert.equal(f.reports.at(-1).viewed, 1)
  assert.equal(f.reports.at(-1).failed, 3)
})

test('a slow receipt does not block chat dispatch and live status off cancels pending views', async () => {
  let mode = 'no-dl', release
  const f = fixture({ getSettings: () => ({ AUTO_STATUS_VIEW: mode }) })
  f.socket.sendReceipt = () => new Promise(resolve => { release = resolve })
  const batches = []
  f.socket.ev.process(async batch => batches.push(batch))
  await f.send({ 'messages.upsert': { type: 'notify', messages: [raw('one'), raw('two')] } })
  const chat = { key: { remoteJid: '789@s.whatsapp.net', id: 'chat' }, message: { conversation: '.ping' } }
  await f.send({ 'messages.upsert': { type: 'notify', messages: [chat] } })
  assert.deepEqual(batches.at(-1)['messages.upsert'].messages, [chat])
  mode = 'false'
  release()
  await settle()
  assert.equal(f.reports.at(-1).viewed, 1)
})

test('filtered and hidden status modes retain legacy policy, and protocol messages remain dispatchable', async () => {
  for (const mode of ['false', 'hide-view no-dl', 'only-view 123', 'except-view 456', 'true', 'no-dl']) {
    const f = fixture({ getSettings: () => ({ AUTO_STATUS_VIEW: mode }) }), batches = []
    f.socket.ev.process(async batch => batches.push(batch))
    const status = raw('protocol', undefined, { message: { protocolMessage: { type: 0 } } })
    await f.send({ 'messages.upsert': { type: 'notify', messages: [status] } })
    await settle()
    assert.equal(f.receipts.length, 0)
    assert.deepEqual(batches[0]['messages.upsert'].messages, [status])
    if (mode !== 'no-dl') {
      await f.send({ 'messages.upsert': { type: 'notify', messages: [raw('ordinary')] } })
      await settle()
      assert.equal(f.receipts.length, 0)
      assert.equal(batches.at(-1)['messages.upsert'].messages[0].key.id, 'ordinary')
    }
  }
})

test('configured status reactions and replies retain the existing feature handler', async () => {
  for (const extra of [{ STATUS_VIEW_EMOJI: 'hello' }, { STATUS_VIEW_MSG: 'Thanks' }]) {
    const f = fixture({ getSettings: () => ({ AUTO_STATUS_VIEW: 'no-dl', ...extra }) }), batches = []
    f.socket.ev.process(async batch => batches.push(batch))
    await f.send({ 'messages.upsert': { type: 'notify', messages: [raw()] } })
    await settle()
    assert.equal(f.receipts.length, 0)
    assert.deepEqual(batches[0]['messages.upsert'].messages, [raw()])
  }
})
test('phone and LID status receipts retain their own namespace without chat resolution', async () => {
  class Client { async _handleRead() { throw Error('chat resolver must not run') } }
  installClient(Client)
  const f = fixture(), client = new Client()
  client.session = f.socket
  for (const participant of ['123@s.whatsapp.net', '456@lid', '123:9@s.whatsapp.net']) {
    await client._handleRead({ chat: STATUS, participant, ids: ['s'] })
  }
  assert.deepEqual(f.receipts.map(r => r[1]), ['123@s.whatsapp.net', '456@lid', '123@s.whatsapp.net'])
  assert.ok(f.receipts.every(r => r[0] === STATUS && r[3] === 'read'))
  assert.equal(f.reports.at(-1).viewed, 3)
})
test('chat receipts and queue failures retain existing behavior; installation is idempotent', async () => {
  class Client { async _handleRead(task) { return task.chat } }
  installClient(Client)
  const handler = Client.prototype._handleRead
  installClient(Client)
  assert.equal(handler, Client.prototype._handleRead)
  const client = new Client(), f = fixture()
  client.session = f.socket
  assert.equal(await client._handleRead({ chat: 'group@g.us' }), 'group@g.us')
  f.socket.sendReceipt = async () => { throw Error('network unavailable') }
  await assert.rejects(client._handleRead({ chat: STATUS, participant: '123@lid', ids: ['s'] }), /network unavailable/)
  assert.equal(f.reports.at(-1).failed, 1)
  await assert.rejects(client._handleRead({ chat: STATUS, participant: 'group@g.us', ids: ['s'] }), /Invalid status receipt/)
})
test('fresh append statuses enter existing notify logic while chat history stays append', async () => {
  const f = fixture(), events = []
  f.socket.ev.process(async batch => { events.push(batch) })
  const chat = { ...raw(), key: { remoteJid: 'group@g.us', id: 'chat' } }
  await f.send({ 'messages.upsert': { type: 'append', messages: [chat, raw()] }, 'creds.update': { ok: true } })
  assert.equal(events.length, 2)
  assert.equal(events[0]['messages.upsert'].type, 'append')
  assert.deepEqual(events[0]['messages.upsert'].messages, [chat])
  assert.ok(events[0]['creds.update'])
  assert.equal(events[1]['messages.upsert'].type, 'notify')
  assert.deepEqual(events[1]['messages.upsert'].messages, [raw()])
  assert.equal(events[1]['creds.update'], undefined)
})
test('duplicate, expired, future, own and malformed statuses never enqueue receipts', async () => {
  const f = fixture({getSettings:()=>({AUTO_STATUS_VIEW:'true'})}), batches = []
  f.socket.ev.process(async batch => batches.push(batch))
  const invalid = [
    raw('old', undefined, { messageTimestamp: now / 1000 - 86401 }),
    raw('future', undefined, { messageTimestamp: now / 1000 + 301 }),
    raw('own', undefined, { key: { ...raw().key, fromMe: true } }),
    raw('bad', 'bad@g.us'), raw('missing', undefined, { messageTimestamp: undefined }),
  ]
  await f.send({ 'messages.upsert': { type: 'notify', messages: [raw(), ...invalid] } })
  await f.send({ 'messages.upsert': { type: 'append', messages: [raw()] } })
  assert.equal(batches.flatMap(b => b['messages.upsert'].messages).length, 1)
  assert.equal(f.reports.at(-1).received, 1)
  assert.equal(f.receipts.length, 0) // Only the existing enabled/filter logic may request a view.
})

test('disabled delivery does not suppress the same status after auto-view is enabled',async()=>{
  let mode='false'
  const f=fixture({getSettings:()=>({AUTO_STATUS_VIEW:mode})})
  f.socket.ev.process(async()=>{})
  const event={'messages.upsert':{type:'notify',messages:[raw('enable-later')]}}
  await f.send(event);await settle();assert.equal(f.receipts.length,0)
  mode='no-dl';await f.send(event);await settle();assert.equal(f.receipts.length,1)
  await f.send(event);await settle();assert.equal(f.receipts.length,1)
})

test('protocol update does not suppress a subsequent status with the same ID',async()=>{
  const f=fixture({getSettings:()=>({AUTO_STATUS_VIEW:'no-dl'})})
  f.socket.ev.process(async()=>{})
  await f.send({'messages.upsert':{type:'notify',messages:[raw('same',undefined,{message:{protocolMessage:{type:0}}})]}})
  await f.send({'messages.upsert':{type:'notify',messages:[raw('same')]}})
  await settle();assert.equal(f.receipts.length,1)
})
test('new sockets have independent deduplication and monitoring cannot break processing', async () => {
  const f = fixture()
  attach(f.socket)
  let received = 0
  f.socket.ev.process(async events => { received += events['messages.upsert'].messages.length })
  await f.send({ 'messages.upsert': { type: 'notify', messages: [raw()] } })
  assert.equal(received, 1)
  assert.ok(Object.keys(f.reports.at(-1)).every(k => ['connected', 'received', 'viewed', 'failed', 'raw_statuses'].includes(k)))
})
test('the public client manager installs the receipt handler on its real child sessions', async () => {
  class Session { async _handleRead() { throw Error('old resolver') } }
  const manager = { sessions: { 0: new Session(), 1: new Session() } }
  installClient(manager)
  for (const session of Object.values(manager.sessions)) {
    const f = fixture()
    session.session = f.socket
    await session._handleRead({ chat: STATUS, participant: '123@lid', ids: ['status'] })
    assert.equal(f.receipts.length, 1)
  }
})
