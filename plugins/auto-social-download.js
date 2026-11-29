const { downloadCaption, sendDownloadCard } = require('../lib/download-presentation')
const fs = require('fs')
const path = require('path')
const { bot, facebook, instagram } = require('../lib/')
const { downloadTikTok, tiktokUrl } = require('../lib/tiktok-download')
const { getGuard } = require('../lib/download-group-guard')
const { downloadYouTube, youtubeId } = require('../lib/youtube-download')
const { parseGroupIds } = require('../lib/download-groups')

const STATE_FILE = path.join(__dirname, '..', 'auto-download-groups.json')
const URL_PATTERN = /https?:\/\/[^\s]+/i
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be', 'www.youtu.be'])

function loadGroups() {
  try {
    const groups = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    return new Set(Array.isArray(groups) ? groups.map(String) : [])
  } catch (_) {
    return new Set()
  }
}

const enabledGroups = loadGroups()
const activeGroups = new Set()
const handledMessages = new Map()
const MESSAGE_DEDUPE_TTL = 10 * 60 * 1000

function claimMessage(message, jid) {
  const key = message.message?.key || message.data?.key || {}
  const id = String(key.id || message.id || '')
  if (!id) return true
  const now = Date.now()
  for (const [entry, time] of handledMessages) {
    if (now - time > MESSAGE_DEDUPE_TTL) handledMessages.delete(entry)
  }
  const entry = `${jid}:${id}`
  if (handledMessages.has(entry)) return false
  handledMessages.set(entry, now)
  return true
}

function saveGroups() {
  const temp = STATE_FILE + '.tmp'
  fs.writeFileSync(temp, JSON.stringify([...enabledGroups].sort(), null, 2))
  fs.renameSync(temp, STATE_FILE)
}

function platformFor(url) {
  const host = new URL(url).hostname.toLowerCase()
  if (YOUTUBE_HOSTS.has(host)) return 'youtube'
  if ((host === 'facebook.com' || host.endsWith('.facebook.com')) || host === 'fb.watch') return 'facebook'
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok'
  if ((host === 'instagram.com' || host.endsWith('.instagram.com'))) return 'instagram'
  return null
}

async function download(platform, url, message) {
  if (platform === 'youtube') {
    return youtubeId(url) ? downloadYouTube(url) : null
  }
  if (platform === 'facebook') return facebook(url)
  if (platform === 'tiktok') return downloadTikTok(url)
  if (platform === 'instagram') return instagram(url)
  return null
}

function bestMediaUrl(result) {
  const items = Array.isArray(result) ? result : [result]
  const candidates = items
    .map((item) => (typeof item === 'string' ? { url: item } : item))
    .filter((item) => item && typeof item.url === 'string')
  return candidates.find((item) => /(?:1080|720|hd)/i.test(String(item.quality || '')))?.url
    || candidates[0]?.url
}

function platformName(platform) {
  return platform.charAt(0).toUpperCase() + platform.slice(1)
}

function downloadedCaption(platform) {
  return downloadCaption(platform, 'Video')
}

function senderPrivateJid(message) {
  const key = message.message?.key || message.data?.key || message.key || {}
  const sender = key.participantAlt || key.participant || message.participant
  return String(sender || '').replace(/:\d+(?=@)/, '')
}

async function sendPrivateDownload(message, payload) {
  const recipient = senderPrivateJid(message)
  const source = String(message.jid || message.data?.key?.remoteJid || '')
  if (/@g\.us$/.test(recipient) || !/@g\.us$/.test(source) && recipient === source) {
    throw new Error('Refusing to send downloaded media to a group')
  }
  if (!/@(?:s\.whatsapp\.net|lid)$/.test(recipient)) {
    throw new Error('Could not identify the sender for private delivery')
  }
  const result = await message.client.sendMessage(recipient, payload)
  if (payload.video && !result?.key?.id && !result?.message?.key?.id) {
    throw new Error('WhatsApp did not confirm the private video send')
  }
  return result
}

async function deleteSourceLink(message) {
  const key = message.message?.key || message.data?.key || message.key
  const groupJid = String(message.jid || key?.remoteJid || '')
  if (!key?.id || !/@g\.us$/.test(groupJid) || typeof message.client?.sendMessage !== 'function') return
  await message.client.sendMessage(groupJid, {
    delete: { ...key, remoteJid: groupJid, fromMe: false },
  })
}

async function handleLink(message) {
  const jid = String(message.jid || message.data?.key?.remoteJid || '')
  const isGroup = Boolean(message.isGroup || jid.endsWith('@g.us'))
  if (!isGroup || !enabledGroups.has(jid) || activeGroups.has(jid)) return
  if (getGuard().shouldBlock(message.message || message.data || {}, message.client)) return
  // Explicit downloader commands are handled by their command plugins.
  const text = String(message.text || message.caption || '').trim()
  const prefix = String(process.env.PREFIX || '.').trim() || '.'
  if (text.startsWith(prefix) && /^[a-z]/i.test(text.slice(prefix.length))) return
  const url = tiktokUrl(text) || text.match(URL_PATTERN)?.[0]
  if (!url) return
  let platform
  try { platform = platformFor(url) } catch (_) { return }
  if (!platform) return
  if (!claimMessage(message, jid)) return

  activeGroups.add(jid)
  try {
    await message.send(`🔥 ${platformName(platform).toUpperCase()} VIDEO DOWNLOADING... I will send it to you privately.`, { quoted: message.data })
    const media = await download(platform, url, message)
    if (!media) return message.send('I could not download that video.', { quoted: message.data })

    if (platform !== 'youtube' && platform !== 'tiktok') {
      const mediaUrl = bestMediaUrl(media)
      if (!mediaUrl) return message.send('I could not find a downloadable video.', { quoted: message.data })
      const delivered = await sendPrivateDownload(message, {
        video: { url: mediaUrl },
        caption: downloadedCaption(platform),
      })
      if (delivered) await sendDownloadCard({ send: (image, options) => sendPrivateDownload(message, { image, caption: options.caption }) }, platform, 'Video')
      await deleteSourceLink(message).catch(error => process.stderr.write(`[auto-download] source deletion failed: ${error.message}\n`))
      return message.send('✅ Video downloaded and sent to you privately.', { quoted: message.data })
    }

    if (Buffer.isBuffer(media) && media.length > 60 * 1024 * 1024) {
      return message.send('That video is larger than the 60 MB automatic-download limit.', { quoted: message.data })
    }
    const delivered = await sendPrivateDownload(message, {
      video: media,
      caption: downloadedCaption(platform),
      mimetype: 'video/mp4',
    })
    if (delivered) await sendDownloadCard({ send: (image, options) => sendPrivateDownload(message, { image, caption: options.caption }) }, platform, 'Video')
    await deleteSourceLink(message).catch(error => process.stderr.write(`[auto-download] source deletion failed: ${error.message}\n`))
    return message.send('✅ Video downloaded and sent to you privately.', { quoted: message.data })
  } catch (error) {
    process.stderr.write(`[auto-download:${platform}] ${error.code || error.name || 'Error'}\n`)
    return message.send('The video could not be downloaded or sent privately. Your original link has been kept; please try again.', { quoted: message.data })
  } finally {
    activeGroups.delete(jid)
  }
}

async function control(message, match) {
  const prefix = String(process.env.PREFIX || '.').trim() || '.'
  const jid = String(message.jid || '')
  const [action = '', ...args] = String(match || '').trim().split(/\s+/)
  const mode = action.toLowerCase()
  if (mode === 'list') return message.send(`Saved download groups:\n${[...enabledGroups].join('\n') || 'None'}`)
  if (['on', 'enable', 'save'].includes(mode)) {
    if (!args.length) return message.send(`Choose the group to automate. Send ${prefix}gid inside that group, then save its ID with:\n${prefix}autodownload save GROUP_GID\n${message.isGroup ? `This group's GID: ${jid}` : ''}`)
    let ids
    try { ids = parseGroupIds(args.join(' ')) } catch (error) { return message.send(error.message) }
    const previous = new Set(enabledGroups)
    ids.forEach(id => enabledGroups.add(id))
    try { saveGroups() } catch (_) {
      enabledGroups.clear(); previous.forEach(id => enabledGroups.add(id))
      return message.send('Could not save download groups. Please try again.')
    }
    return message.send(`Automatic downloads enabled. Saved GIDs:\n${ids.join('\n')}`)
  }
  if (mode === 'off' || mode === 'disable') {
    let ids
    try { ids = args.length ? parseGroupIds(args.join(' ')) : message.isGroup ? [jid] : [] } catch (error) { return message.send(error.message) }
    if (!ids.length) return message.send(`Use ${prefix}autodownload off GROUP_GID, or run it inside the group.`)
    const previous = new Set(enabledGroups)
    ids.forEach(id => enabledGroups.delete(id))
    try { saveGroups() } catch (_) {
      enabledGroups.clear(); previous.forEach(id => enabledGroups.add(id))
      return message.send('Could not save download groups. Please try again.')
    }
    return message.send(`Automatic downloads disabled:\n${ids.join('\n')}`)
  }
  return message.send(`Auto-download is ${enabledGroups.has(jid) ? 'enabled' : 'disabled'} for this group.\nManual video commands remain available.\n${prefix}autodownload on — set up a group\n${prefix}autodownload save GROUP_GID — save and enable\n${prefix}autodownload off — disable this group\n${prefix}autodownload list — view saved GIDs`)
}

bot({ pattern: 'autodownload ?(.*)', fromMe: true, type: 'download' }, control)
// The command loader supports the general message event for media captions;
// video and document are not supported registration event names.
bot({ on: 'message', fromMe: false, type: 'autoSocialDownload' }, handleLink)
bot({ on: 'message', fromMe: true, type: 'autoSocialDownloadOwner' }, handleLink)
// Some runtime versions dispatch plain links only through their text event.
// The shared message-key claim prevents duplicate downloads across both events.
bot({ on: 'text', fromMe: false, type: 'autoSocialDownloadText' }, handleLink)
bot({ on: 'text', fromMe: true, type: 'autoSocialDownloadTextOwner' }, handleLink)
