// A missing IQ timeout can hold the shared receive/sync locks indefinitely.
function socketOptions(input = {}, env = process.env) {
  const timeout = input.defaultQueryTimeoutMs
  const options = { ...input, defaultQueryTimeoutMs:
    Number.isFinite(timeout) && timeout > 0 && timeout <= 60000 ? timeout : 15000 }
  // An explicit status-view setting needs live status deliveries. Legacy
  // broadcast filters can otherwise discard them before messages.upsert.
  const statusMode = String(env.AUTO_STATUS_VIEW || '').trim().toLowerCase()
  if (statusMode && !['false', 'off', '0'].includes(statusMode) && typeof input.shouldIgnoreJid === 'function') {
    const original = input.shouldIgnoreJid
    options.shouldIgnoreJid = function (jid, ...args) {
      return jid === 'status@broadcast' ? false : original.call(this, jid, ...args)
    }
  }
  if (/^[a-f0-9]{32}$/.test(String(env.BOT_INSTANCE_ID || ''))) {
    // Hosted command bots consume live messages, not a download of chat history.
    // Offline live-message delivery and status receipts are separate mechanisms.
    options.syncFullHistory = false
    options.shouldSyncHistoryMessage = () => false
  }
  return options
}
module.exports = { socketOptions }
