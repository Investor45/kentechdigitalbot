// Keep choices local to the requesting chat and sender. A bare number selects
// the most recent menu; a quoted number must refer to that menu.
function createChoices({ now = Date.now, ttl = 5 * 60 * 1000 } = {}) {
  const pending = new Map()
  const key = m => `${m.jid}:${m.participant || m.sender || m.jid}`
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
        menu.id = sent?.key?.id || sent?.id
      } catch (error) { if (pending.get(key(message)) === menu) pending.delete(key(message)); throw error }
    },
    async select(message, text) {
      prune()
      text = String(text || '').trim()
      if (!/^\d{1,2}$/.test(text)) return false
      const menu = pending.get(key(message))
      if (!menu || menu.busy) return false
      const quoted = message.reply_message?.id
      if (quoted && quoted !== menu.id) return false
      const option = menu.options[Number(text) - 1]
      if (!option) { await message.send(`Choose a number from 1 to ${menu.options.length}.`); return true }
      menu.busy = true
      try {
        await menu.deliver(message, option)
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
