const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { EventEmitter } = require('node:events')
const { startBridge } = require('../admin-notification-bridge')

test('private NPV attachments preserve bytes and deduplicate by file identity', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kentech-iphone-document-'))
  const token = 'test'.repeat(12)
  const bytes = Buffer.from([1, 78, 80, 86, 0, 255])
  let sent = 0
  const client = { user: { id: '237670000099@s.whatsapp.net' }, onWhatsApp: async jid => [{ exists: true, jid }], sendMessage: async (jid, content) => {
    sent++; assert.equal(jid, '237670000001@s.whatsapp.net'); assert.deepEqual(content.document, bytes)
    assert.equal(content.fileName, 'KENTECH-iPhone-Order10.npv4'); assert.equal(content.caption, 'Configuration ready')
    return { key: { id: 'test-document' } }
  } }
  const server = startBridge(client, { directory, token, port: 0 }); await once(server, 'listening')
  const body = { id: 'kentech:100', recipient: '237670000001', text: 'Configuration ready', customer: true, document: { filename: 'KENTECH-iPhone-Order10.npv4', data: bytes.toString('base64') } }
  const request = async data => {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/internal/admin-notification`, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(data) })
    return { status: result.status, body: await result.json() }
  }
  try {
    assert.equal((await request(body)).body.status, 'SENT')
    assert.equal((await request(body)).body.status, 'SENT'); assert.equal(sent, 1)
    assert.equal((await request({ ...body, document: { ...body.document, data: Buffer.from('changed').toString('base64') } })).status, 409)
    assert.equal((await request({ ...body, id: 'kentech:101', document: { filename: '../bad.npv', data: 'QQ==' } })).status, 400)
    assert.equal((await request({ ...body, id: 'kentech:102', document: { filename: 'bad.exe', data: 'QQ==' } })).status, 400)
    assert.equal((await request({ ...body, id: 'kentech:103', document: { filename: 'bad.npv', data: '!bad' } })).status, 400)
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(directory, { recursive: true }) }
})

test('localhost authentication, request validation, durable dedup and ambiguity', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kentech-bridge-test-'))
  let calls = 0
  const client = { user: { id: 'test' }, sendMessage: async (jid, content) => {
    calls++; assert.equal(jid, '237670217260@s.whatsapp.net')
    if (content.text === 'fail') throw new Error('PRIVATE ERROR')
    return { key: { id: 'message' } }
  } }
  const token = 'test'.repeat(12)
  let server = startBridge(client, { directory, token, port: 0 })
  await once(server, 'listening')
  const request = async (id, text = 'safe', auth = token, recipient = '237670217260') => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/internal/admin-notification`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + auth }, body: JSON.stringify({ id, text, recipient })
    })
    return { status: res.status, body: await res.json() }
  }
  try {
    assert.equal(server.address().address, '127.0.0.1')
    assert.equal((await request('kentech:1', 'safe', 'bad')).status, 401)
    assert.equal((await request('kentech:1', 'safe', token, '123@g.us')).status, 400)
    assert.equal((await request('kentech:1')).body.status, 'SENT')
    assert.equal((await request('kentech:1')).body.status, 'SENT')
    assert.equal(calls, 1)
    assert.equal((await request('kentech:1', 'changed')).status, 409)
    assert.equal((await request('kentech:2', 'fail')).body.status, 'AMBIGUOUS')
    assert.equal((await request('kentech:2', 'fail')).body.status, 'AMBIGUOUS')
    assert.equal(calls, 2)
    await new Promise(resolve => server.close(resolve))
    server = startBridge(client, { directory, token, port: 0 }); await once(server, 'listening')
    assert.equal((await request('kentech:1')).body.status, 'SENT')
    assert.equal((await request('kentech:2', 'fail')).body.status, 'AMBIGUOUS')
    assert.equal(calls, 2)
  } finally {
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(directory, { recursive: true })
  }
})

test('integration observes existing sockets and waits for connection without creating a client', async () => {
  const { install } = require('../admin-notification-bridge')
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kentech-bridge-hook-test-'))
  let created = 0
  let sent = 0
  const loader = { loadBaileys: async () => ({ DisconnectReason: { loggedOut: 401 }, makeWASocket: () => {
    created++
    return { user: { id: 'existing' }, ev: new EventEmitter(), sendMessage: async () => { sent++; return { key: { id: 'message' } } } }
  } }) }
  const token = 'test'.repeat(12)
  const server = install({ loader, directory, token, port: 0 })
  await once(server, 'listening')
  const request = async id => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/internal/admin-notification`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ id, recipient: '237670217260', text: 'test' })
    })
    return response.status
  }
  const health = async () => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/internal/admin-notification/health`, { headers: { Authorization: 'Bearer ' + token } })
    return (await response.json()).status
  }
  try {
    assert.equal(created, 0)
    assert.equal(await health(), 'CONNECTING')
    assert.equal(await request('kentech:1'), 503)
    const api = await loader.loadBaileys()
    const originalSocket = api.makeWASocket()
    assert.equal(created, 1)
    assert.equal(await request('kentech:1'), 503)
    originalSocket.ev.emit('connection.update', { connection: 'open' })
    assert.equal(await health(), 'CONNECTED')
    assert.equal(await request('kentech:1'), 200)
    const reconnectedSocket = api.makeWASocket()
    reconnectedSocket.ev.emit('connection.update', { connection: 'open' })
    originalSocket.ev.emit('connection.update', { connection: 'close' })
    assert.equal(await request('kentech:2'), 200)
    reconnectedSocket.ev.emit('connection.update', { connection: 'close' })
    assert.equal(await health(), 'DISCONNECTED')
    reconnectedSocket.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } })
    assert.equal(await health(), 'UNLINKED')
    assert.equal(await request('kentech:3'), 503)
    assert.equal(sent, 2)
    assert.equal(created, 2) // Only the two explicit application factory calls above.
  } finally {
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(directory, { recursive: true })
  }
})

test('hosted Unix socket authenticates and deduplicates without exposing private chats', { skip: process.platform === 'win32' }, async () => {
  const http = require('node:http')
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-uds-'))
  const socketPath = path.join(directory, 'notify.sock')
  const token = 'hosted-test-token'.repeat(3)
  let calls = 0
  const server = startBridge({ user: { id: 'test' }, sendMessage: async () => {
    calls++; return { key: { id: 'accepted' } }
  } }, { directory, token, socketPath })
  const request = (route, auth = token) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path: route, method: 'POST', headers: { Authorization: 'Bearer ' + auth } }, res => {
      let data = ''; res.on('data', chunk => { data += chunk }); res.on('end', () => resolve({ code: res.statusCode, body: JSON.parse(data) }))
    })
    req.on('error', reject)
    req.end(JSON.stringify({ id: 'kentech:55', recipient: '237670217260', text: 'test' }))
  })
  try {
    await once(server, 'listening')
    assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600)
    assert.equal((await request('/internal/admin-notification', 'bad')).code, 401)
    assert.equal((await request('/internal/private-inbox/events')).code, 404)
    assert.equal((await request('/internal/admin-notification')).body.status, 'SENT')
    assert.equal((await request('/internal/admin-notification')).body.status, 'SENT')
    assert.equal(calls, 1)
    assert.equal(fs.existsSync(path.join(directory, 'private-chats')), false)
  } finally {
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(directory, { recursive: true, force: true })
  }
})


test('customer routing skips self and unregistered numbers with durable receipts', async () => {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kentech-customer-routing-'))
 const token='test'.repeat(12),sent=[],checks=[]
 const client={user:{id:'237650942463:1@s.whatsapp.net'},onWhatsApp:async jid=>{checks.push(jid);return [{jid,exists:jid.startsWith('237670')}]},sendMessage:async jid=>{sent.push(jid);return {key:{id:'ok'}}}}
 const server=startBridge(client,{directory,token,port:0});await once(server,'listening')
 const send=async(id,recipient)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/internal/admin-notification`,{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({id,recipient,text:'Order update',customer:true})});return (await r.json()).status}
 try {
  assert.equal(await send('kentech:80','237650942463'),'SELF_SKIPPED')
  assert.equal(await send('kentech:81','237690217260'),'NOT_REGISTERED')
  assert.equal(await send('kentech:81','237690217260'),'NOT_REGISTERED')
  assert.equal(await send('kentech:82','237670217260'),'SENT')
  assert.deepEqual(sent,['237670217260@s.whatsapp.net'])
  assert.equal(checks.length,2)
 } finally {await new Promise(resolve=>server.close(resolve));fs.rmSync(directory,{recursive:true})}
})
