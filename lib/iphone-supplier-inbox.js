// Explicit, narrow supplier intake. This never enables the hosted private inbox.
const path = require('node:path')
const RECEIVER = '237650942463'
const ADMIN = '237670217260'
const phone = value => String(value || '').split('@')[0].split(':')[0]
const link = /https:\/\/genyinter\.net\/(?:api\/v1\/)?suivi\/[A-Za-z0-9_.-]{16,256}/
function createSupplierInbox(client, directory, options = {}) {
  const allowed = () => options.enabled === true && phone(client.user?.id) === RECEIVER
  const inbox = require('./private-inbox').createInbox(client, path.join(directory, 'iphone-supplier'), {
    ...options, enabled: true, maxMediaBytes: 1000000,
    accept: ({ contact, type, body, message, viewOnce }) => allowed() && contact.number === ADMIN && !viewOnce &&
      (type === 'text' ? link.test(body) : type === 'documentMessage' && /\.(npv|npv4|npvt|npvs)$/i.test(message.documentMessage?.fileName || ''))
  })
  return {
    capture: event => allowed() ? inbox.capture(event) : Promise.resolve(),
    async handle(req, reply) {
      if (!req.url.startsWith('/internal/iphone-supplier/')) return false
      const original = req.url
      if (!allowed()) { reply(403, { status: 'DISABLED' }); return true }
      if (!(req.method === 'GET' && original === '/internal/iphone-supplier/events') &&
          !(req.method === 'POST' && original === '/internal/iphone-supplier/ack')) {
        reply(404, { status: 'REJECTED' }); return true
      }
      req.url = original.replace('/internal/iphone-supplier/', '/internal/private-inbox/')
      try { return await inbox.handle(req, (code, data) => reply(code, { ...data, receiver: RECEIVER, admin: ADMIN })) }
      finally { req.url = original }
    }
  }
}
module.exports = { createSupplierInbox, RECEIVER, ADMIN }
