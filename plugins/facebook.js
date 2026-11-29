const { sendDownloadedUrl } = require('../lib/download-presentation')
const { facebook, bot, isUrl, lang } = require('../lib/')
const { choices } = require('../lib/download-choice')

bot(
  {
    pattern: 'fb ?(.*)',
    desc: lang.plugins.fb.desc,
    type: 'download',
  },
  async (message, match) => {
    match = isUrl(match || message.reply_message?.text)

    if (!match) {
      return message.send(lang.plugins.fb.example)
    }

    let result
    try { result = await facebook(match) } catch (_) {
      return message.send('Facebook could not provide this video. Check that the link is public and try again.')
    }
    result = (Array.isArray(result) ? result : []).filter(e => e && /^https:\/\//i.test(e.url || ''))

    if (!result.length) {
      return message.send(lang.plugins.fb.invalid, {
        quoted: message.quoted,
      })
    }

    if (result.length === 1) {
      return sendDownloadedUrl(message, 'facebook', result[0].url, { quoted: message.data })
    }

    return choices.offer(message, result.map(e => ({ url: e.url, text: e.quality || 'Video' })),
      lang.plugins.fb.quality, (reply, option) => sendDownloadedUrl(reply, 'facebook', option.url, { quoted: reply.data }))
  }
)
for (const fromMe of [false, true]) bot({ on: 'text', fromMe, type: 'facebookQuality' },
  (message, match) => choices.select(message, message.text || match))
