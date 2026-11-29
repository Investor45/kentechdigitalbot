const { bot, lang } = require('../lib')
const { translate } = require('../lib/translation')

bot(
  {
    pattern: 'trt ?(.*)',
    desc: lang.plugins.trt.desc,
    type: 'search',
  },
  async (message, match, ctx = {}) => {
    let quoted = message.reply_message?.text || message.reply_message?.caption
    if (!quoted) {
      let body = message.message?.message || message.data?.message || {}
      for (let i=0;i<8;i++) {
        const next=body.ephemeralMessage?.message || body.viewOnceMessage?.message || body.deviceSentMessage?.message
        if (!next) break
        body=next
      }
      const context=Object.values(body).find(value=>value?.contextInfo?.quotedMessage)?.contextInfo
      const original=context?.quotedMessage || {}
      quoted=original.conversation || original.extendedTextMessage?.text || original.imageMessage?.caption || original.videoMessage?.caption
    }
    const parts=String(match || '').trim().split(/\s+/).filter(Boolean)
    const to=parts.shift() || ctx?.LANG || 'en'
    // Inline form: .trt en Bonjour. Quoted form keeps the optional source code.
    const from=quoted ? parts.shift() : undefined
    const text=quoted || parts.join(' ')
    if (!text) return message.send(lang.plugins.trt.usage)
    if (text.length > 4500) return message.send('Please reply to text shorter than 4,500 characters.')
    let msg
    try { msg = await translate(text, to || ctx?.LANG || 'en', from) }
    catch (error) { return message.send(String(error?.message || '').startsWith('Use a language code') ? error.message : 'Translation failed. Check the language code and try again shortly.') }
    return message.send(msg, { quoted: message.quoted })
  }
)
