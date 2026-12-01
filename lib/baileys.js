let pending
let resolveProtocol
async function loadBaileys() {
  if (!pending) {
    pending = import('baileys').then(api => ({
      ...api,
      makeWASocket: api.default,
      isJidUser: jid => Boolean(jid && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid'))),
    })).catch(error => { pending = undefined; throw error })
  }
  const api = await pending
  resolveProtocol ||= require('./whatsapp-protocol').createResolver(api)
  return resolveProtocol()
}
module.exports = { loadBaileys }
