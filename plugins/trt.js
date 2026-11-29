const { bot, lang } = require('../lib')
const { translate } = require('../lib/translation')

bot(
  {
    pattern: 'trt ?(.*)',
    desc: lang.plugins.trt.desc,
    type: 'search',
  },
  async (message, match, ctx = {}) => {
    const text = message.reply_message?.text
    if (!text) return message.send(lang.plugins.trt.usage)
    if (text.length > 4500) return message.send('Please reply to text shorter than 4,500 characters.')
    const [to, from] = String(match || '').trim().split(/\s+/)
    let msg
    try { msg = await translate(text, to || ctx.LANG || 'en', from) }
    catch (error) { return message.send(error.message.startsWith('Use a language code') ? error.message : 'Translation failed. Check the language code and try again shortly.') }
    return message.send(msg, { quoted: message.quoted })
  }
)
