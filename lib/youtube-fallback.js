const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { activeJobs } = require('./media-cleanup')
const run = promisify(execFile)
const MAX_BYTES = 60 * 1024 * 1024
const sharedNode = '/opt/kentech-media/node22/bin/node'
const sharedBinary = '/opt/kentech-media/python-venv/bin/yt-dlp'
const localNode = path.resolve(__dirname, '../.media-node/bin/node')
const localBinary = path.resolve(__dirname, '../.media-venv', process.platform === 'win32' ? 'Scripts/yt-dlp.exe' : 'bin/yt-dlp')

async function downloadFallback(id, options = {}, execute = run) {
  if (!/^[\w-]{11}$/.test(id)) throw new Error('Invalid YouTube video ID.')
  const height = /^(144|240|360|480|720|1080)p?$/.exec(String(options.videoQuality || '480p'))?.[1] || '480'
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'kentech-youtube-')))
  activeJobs.add(folder)
  try {
    await execute(process.env.YT_DLP_PATH || (require('node:fs').existsSync(sharedBinary) ? sharedBinary : require('node:fs').existsSync(localBinary) ? localBinary : 'yt-dlp'), [
      '--ignore-config', '--no-playlist', '--no-progress', '--no-warnings',
      '--js-runtimes', `node:${process.env.YT_DLP_NODE_PATH || (require('node:fs').existsSync(sharedNode) ? sharedNode : require('node:fs').existsSync(localNode) ? localNode : process.execPath)}`, '--socket-timeout', '15', '--retries', '1',
      '--max-filesize', String(MAX_BYTES),
      '-f', `bv[height<=${height}][ext=mp4]+ba[ext=m4a]/b[height<=${height}][ext=mp4]`,
      '--merge-output-format', 'mp4', '-o', path.join(folder, 'video.%(ext)s'),
      '--', `https://www.youtube.com/watch?v=${id}`,
    ], { timeout: 150000, windowsHide: true, maxBuffer: 65536 })
    const file = path.join(folder, 'video.mp4')
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > MAX_BYTES || stat.size < 12) throw new Error('Video is empty or exceeds the 60 MB limit.')
    const buffer = await fs.readFile(file)
    if (buffer.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Invalid downloaded MP4.')
    return buffer
  } finally {
    try { await fs.rm(folder, { recursive: true, force: true }) }
    finally { activeJobs.delete(folder) }
  }
}
module.exports = { downloadFallback }
