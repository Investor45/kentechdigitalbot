// Keep choices local to the requesting chat and sender. A bare number selects
// the most recent menu; a quoted number must refer to that menu.
function createChoices({ now = Date.now, ttl = 5 * 60 * 1000 } = {}) {
  const pending = new Map()
  const normalize = value => String(value || '').replace(/:\d+(?=@)/, '')
  const canonical = (...values) => normalize(values.find(value => /@s\.whatsapp\.net$/.test(normalize(value))) || values.find(Boolean))
  const rawKey = m => m.message?.key || m.data?.key || m.key || {}
  const key = m => {
    const raw = rawKey(m), chat = canonical(raw.remoteJidAlt, raw.remoteJid, m.jid)
    const group = m.isGroup || /@g\.us$/.test(chat) || (!raw.remoteJid && !!m.participant)
    const sender = group ? canonical(raw.participantAlt, raw.participant, m.participant, m.sender)
      : raw.fromMe ? m.client?.user?.id || m.client?.user?.jid || 'self' : chat
    return `${chat}:${normalize(sender || chat)}`
  }
  const body = m => {
    let value = m.message?.message || m.data?.message || m.message || m.data || {}
    for (let i=0;i<8;i++) {
      const next = value.ephemeralMessage?.message || value.viewOnceMessage?.message || value.viewOnceMessageV2?.message || value.deviceSentMessage?.message
      if (!next) break
      value=next
    }
    return value
  }
  function prune() {
    for (const [id, menu] of pending) if (now() - menu.created >= ttl) pending.delete(id)
  }
  return {
    async offer(message, options, title, deliver) {
      prune()
      const menu = { options, deliver, created: now(), busy: false }
      pending.set(key(message), menu)
      try {
        const sent = await message.send(`${title}\n\n${options.map((o, i) => `${i + 1}. ${o.text}`).join('\n')}\n\nReply with the quality number within 5 minutes.`, { quoted: message.data })
        menu.id = sent?.key?.id || sent?.message?.key?.id || sent?.id
      } catch (error) { if (pending.get(key(message)) === menu) pending.delete(key(message)); throw error }
    },
    async select(message, text) {
      prune()
      const original = body(message)
      text = String(text || original.conversation || original.extendedTextMessage?.text || '').trim()
      if (!/^\d{1,2}$/.test(text)) return false
      const menu = pending.get(key(message))
      if (!menu || menu.busy) return false
      const quoted = message.reply_message?.id || message.reply_message?.key?.id || original.extendedTextMessage?.contextInfo?.stanzaId
      if (quoted && quoted !== menu.id) return false
      const option = menu.options[Number(text) - 1]
      if (!option) { await message.send(`Choose a number from 1 to ${menu.options.length}.`); return true }
      menu.busy = true
      try {
        await message.send('Downloading your selected quality? Please wait.', { quoted: message.data }).catch(() => {})
        const result = await menu.deliver(message, option)
        if (result === false || result === null) throw new Error('Media send was not confirmed.')
        if (pending.get(key(message)) === menu) pending.delete(key(message))
      } catch (_) {
        menu.busy = false
        await message.send('The download failed. Try the quality number again, or send a new video link.', { quoted: message.data })
      }
      return true
    },
  }
}
module.exports = { createChoices, choices: createChoices() }
