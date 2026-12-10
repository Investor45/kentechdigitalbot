// Uses the existing connected client; never creates or imports a WhatsApp session.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

function startBridge(client, options = {}) {
  let env = {}
  const envFile = path.join(process.cwd(), 'config.env')
  if (fs.existsSync(envFile)) env = require('dotenv').parse(fs.readFileSync(envFile))
  const token = options.token || env.WHATSAPP_ADMIN_BRIDGE_TOKEN || process.env.WHATSAPP_ADMIN_BRIDGE_TOKEN
  if (!token || token.length < 32) return null
  const directory = options.directory || path.join(process.cwd(), '.admin-notification-inbox')
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const socketName = env.WHATSAPP_ADMIN_BRIDGE_SOCKET || process.env.WHATSAPP_ADMIN_BRIDGE_SOCKET
  if (socketName && socketName !== '.admin-notification.sock') throw new Error('Invalid private bridge socket')
  const socketPath = options.socketPath || (socketName ? path.join(process.cwd(), socketName) : null)
  // Hosted bots expose notifications only, never customers' private chat inboxes.
  const inbox = socketPath
    ? { handle: async () => false, capture: async () => {} }
    : require('./private-inbox').createInbox(client, path.join(directory, 'private-chats'), options)
  const supplier = env.KENTECH_IPHONE_SUPPLIER_CAPTURE === '1'
    ? require('./iphone-supplier-inbox').createSupplierInbox(client, directory, { ...options, enabled: true })
    : { handle: async () => false, capture: async () => {} }
  let running = false
  let requests = 0
  let window = Date.now()
  const save = (file, value) => {
    fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 })
    fs.renameSync(file + '.tmp', file)
  }
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
    const provided = String(req.headers.authorization || '')
    const expected = 'Bearer ' + token
    if (Buffer.byteLength(provided) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return reply(401, { status: 'REJECTED' })
    if (await supplier.handle(req, reply) || await inbox.handle(req, reply)) return
    if (req.method === 'GET' && req.url === '/internal/admin-notification/health') {
      return reply(200, { status: client.connectionState || (client.user ? 'CONNECTED' : 'DISCONNECTED') })
    }
    if (req.method !== 'POST' || req.url !== '/internal/admin-notification') return reply(404, { status: 'REJECTED' })
    if (Date.now() - window > 60000) { window = Date.now(); requests = 0 }
    if (++requests > 60 || running) return reply(429, { status: 'BUSY' })
    let raw = ''
    try {
      for await (const chunk of req) {
        raw += chunk.toString()
        if (Buffer.byteLength(raw) > 1500000) return reply(413, { status: 'REJECTED' })
      }
      const input = JSON.parse(raw)
      const group = input.group_announcement === true && /^[1-9]\d{4,24}(?:-\d{4,20})?@g\.us$/.test(input.recipient) && input.recipient.length <= 40
      if (!/^kentech:\d+$/.test(input.id) || !(group || /^[1-9]\d{7,14}$/.test(input.recipient)) || typeof input.text !== 'string' || !input.text.length || input.text.length > 3900 || group && input.customer === true) return reply(400, { status: 'REJECTED' })
      let document = null
      let extra = ''
      if (input.document !== undefined) {
        const file = input.document
        if (group || !file || typeof file.filename !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 _.()-]{0,110}\.(npv|npv4|npvt|npvs|txt)$/i.test(file.filename) || typeof file.data !== 'string' || file.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)) return reply(400, { status: 'REJECTED' })
        const bytes = Buffer.from(file.data, 'base64')
        if (!bytes.length || bytes.length > 1000000) return reply(400, { status: 'REJECTED' })
        document = { document: bytes, fileName: file.filename, mimetype: file.filename.endsWith('.txt') ? 'text/plain' : 'application/octet-stream', caption: input.text }
        extra = '\n' + file.filename + '\n' + crypto.createHash('sha256').update(bytes).digest('hex')
      }
      if (running) return reply(429, { status: 'BUSY' })
      const file = path.join(directory, crypto.createHash('sha256').update(input.id).digest('hex') + '.json')
      const hash = crypto.createHash('sha256').update(input.recipient + '\n' + input.text + extra).digest('hex')
      if (fs.existsSync(file)) {
        const receipt = JSON.parse(fs.readFileSync(file))
        if (receipt.hash !== hash) return reply(409, { status: 'REJECTED' })
        return reply(200, { status: ['SENT','NOT_REGISTERED','SELF_SKIPPED'].includes(receipt.status) ? receipt.status : 'AMBIGUOUS' })
      }
      // No send attempt if client is disconnected. Safe for bounded caller retry.
      if (!client.user || typeof client.sendMessage !== 'function') return reply(503, { status: 'OFFLINE' })
      running = true
      try {
      if (input.customer === true) {
        const own = String(client.user?.id || '').split('@')[0].split(':')[0]
        if (own === input.recipient) { save(file, { hash, status: 'SELF_SKIPPED' }); return reply(200, { status: 'SELF_SKIPPED' }) }
        if (typeof client.onWhatsApp !== 'function') return reply(503, { status: 'OFFLINE' })
        let registered
        try { registered = await client.onWhatsApp(input.recipient + '@s.whatsapp.net') } catch (_) { return reply(503, { status: 'OFFLINE' }) }
        if (!Array.isArray(registered) || !registered.some(row => row.exists === true && String(row.jid || '').split('@')[0] === input.recipient)) {
          save(file, { hash, status: 'NOT_REGISTERED' }); return reply(200, { status: 'NOT_REGISTERED' })
        }
      }
      save(file, { hash, status: 'SENDING' })
      try {
        const result = await client.sendMessage(group ? input.recipient : input.recipient + '@s.whatsapp.net', document || { text: input.text })
        if (!result?.key?.id) { save(file, { hash, status: 'AMBIGUOUS' }); return reply(200, { status: 'AMBIGUOUS' }) }
        save(file, { hash, status: 'SENT', messageId: result.key.id })
        return reply(200, { status: 'SENT' })
      } catch (_) {
        // A failed promise may still have sent: do not perform another send.
        save(file, { hash, status: 'AMBIGUOUS' })
        return reply(200, { status: 'AMBIGUOUS' })
      } finally { running = false }
      } finally { running = false }
    } catch (_) { return reply(400, { status: 'REJECTED' }) }
  })
  const port = options.port ?? Number(env.WHATSAPP_ADMIN_BRIDGE_PORT || 8768)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid private bridge port')
  if (socketPath) {
    try {
      if (!fs.lstatSync(socketPath).isSocket()) throw new Error('Unsafe private bridge socket')
      fs.unlinkSync(socketPath)
    } catch (error) { if (error.code !== 'ENOENT') throw error }
    server.listen(socketPath, () => fs.chmodSync(socketPath, 0o600))
  } else server.listen(port, '127.0.0.1')
  server.privateInbox = { ...inbox, capture: async event => { await supplier.capture(event); await inbox.capture(event) } }
  return server
}

function install(options = {}) {
  let activeSocket
  let connected = false
  let state = 'CONNECTING'
  let downloadContent
  const contacts = new Map()
  const adapter = {
    get user() { return connected ? activeSocket?.user : undefined },
    get connectionState() { return state },
    sendMessage(...args) { return activeSocket.sendMessage(...args) },
    onWhatsApp(...args) { return activeSocket.onWhatsApp(...args) },
    downloadMedia(message,type) { return downloadContent(message,type,{options:{signal:AbortSignal.timeout(20000)}}) },
    async contact(jid) {
      let row = contacts.get(jid) || {}
      let pn = row.phoneNumber || (jid.endsWith('@s.whatsapp.net') ? jid : '')
      if (!pn && jid.endsWith('@lid') && activeSocket?.signalRepository?.lidMapping?.getPNForLID) {
        try { pn = await activeSocket.signalRepository.lidMapping.getPNForLID(jid) || '' } catch (_) {}
      }
      row = { ...(contacts.get(pn) || {}), ...row }
      return { name: typeof row.name === 'string' ? row.name : null, phoneNumber: pn }
    }
  }
  const loader = options.loader || require('./baileys')
  if (loader.loadBaileys.adminNotifications) return null
  const server = startBridge(adapter, options)
  if (!server) return null
  const original = loader.loadBaileys
  const wrapped = async function (...args) {
    const api = await original.apply(this, args)
    downloadContent = api.downloadContentFromMessage
    return { ...api, makeWASocket: (...socketOptions) => {
      // Only observe a socket that the existing application itself creates.
      const socket = api.makeWASocket(...socketOptions)
      activeSocket = socket
      connected = false
      state = 'CONNECTING'
      const remember = rows => {
        if (activeSocket !== socket) return
        for (const row of rows || []) {
          if (!row || ![row.id,row.lid,row.phoneNumber].some(jid => typeof jid === 'string' && /@(lid|s\.whatsapp\.net)$/.test(jid))) continue
          for (const jid of [row.id,row.lid,row.phoneNumber].filter(Boolean)) {
            contacts.set(jid,{...(contacts.get(jid)||{}),...row})
            if (contacts.size>10000) contacts.delete(contacts.keys().next().value)
          }
        }
      }
      socket.ev.on('contacts.upsert',remember)
      socket.ev.on('contacts.update',remember)
      socket.ev.on('messaging-history.set',history => remember(history.contacts))
      socket.ev.on('messages.upsert', event => {
        if (activeSocket === socket) server.privateInbox.capture(event).catch(() => {})
      })
      socket.ev.on('connection.update', update => {
        if (activeSocket !== socket) return
        if (update.connection === 'open') { connected = true; state = 'CONNECTED' }
        if (update.connection === 'close') {
          connected = false
          const code = update.lastDisconnect?.error?.output?.statusCode
          state = api.DisconnectReason?.loggedOut !== undefined && code === api.DisconnectReason.loggedOut ? 'UNLINKED' : 'DISCONNECTED'
        }
      })
      return socket
    } }
  }
  wrapped.adminNotifications = true
  loader.loadBaileys = wrapped
  return server
}

module.exports = { startBridge, install }
