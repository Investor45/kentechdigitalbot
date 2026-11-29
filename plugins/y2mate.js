const { downloadYouTube, youtubeId } = require('../lib/youtube-download')
const { choices } = require('../lib/download-choice')
const { sendDownload } = require('../lib/download-presentation')
const { y2mate, bot, addAudioMetaData, yts, generateList, lang } = require('../lib/')
const ytIdRegex =
  /(?:http(?:s|):\/\/|)(?:(?:www\.|)youtube(?:\-nocookie|)\.com\/(?:watch\?.*(?:|\&)v=|embed|shorts\/|v\/)|youtu\.be\/)([-_0-9A-Za-z]{11})/

bot(
  {
    pattern: 'ytv ?(.*)',
    desc: lang.plugins.y2mate.ytv_desc,
    type: 'download',
  },
  async (message, match) => {
    match = match || message.reply_message?.text
    if (!match) return message.send(lang.plugins.y2mate.ytv_usage)
    const selected = String(match).match(/^y2mate;(\d+p?);([\w-]{11})$/)
    const id = selected ? selected[2] : youtubeId(match)
    if (!id) return message.send(lang.plugins.y2mate.invalid_link, { quoted: message.data })
    const deliver = async (reply, option) => sendDownload(reply, 'youtube',
      await downloadYouTube(id, { videoQuality: option.quality }),
      { mimetype: 'video/mp4', fileName: `${id}.mp4`, quoted: reply.data }, 'video')
    if (selected) {
      try { return await deliver(message, { quality: selected[1] }) }
      catch (_) { return message.send('YouTube could not provide this video. Try another quality or link.') }
    }
    return choices.offer(message, ['360p', '480p', '720p', '1080p'].map(quality => ({ text: quality, quality })),
      'Choose YouTube video quality (60 MB maximum):', deliver)
  }
)

bot(
  {
    pattern: 'yta ?(.*)',
    desc: lang.plugins.y2mate.yta_desc,
    type: 'download',
  },
  async (message, match) => {
    match = match || message.reply_message?.text
    if (!match) return await message.send(lang.plugins.y2mate.yta_usage)

    const vid = ytIdRegex.exec(match)
    let id, title, thumbUrl

    if (vid) {
      id = vid[1]
      const info = await y2mate.get(id)
      if (!info) return await message.send(lang.plugins.y2mate.no_audio, { quoted: message.data })
      title = info.title
      thumbUrl = info.thumbnail
    } else {
      const [video] = await yts(match, false, null, message.id)
      if (!video) return await message.send(lang.plugins.y2mate.no_audio, { quoted: message.data })
      id = video.id
      title = video.title
      thumbUrl = video.thumbnail?.url
    }

    const buffer = await y2mate.dl(id, 'audio')
    if (!buffer) return await message.send(lang.plugins.y2mate.no_audio, { quoted: message.data })

    return await sendDownload(message, 'youtube',
      await addAudioMetaData(buffer, title, '', '', thumbUrl),
      { quoted: message.data, mimetype: 'audio/mpeg' },
      'audio'
    )
  }
)
