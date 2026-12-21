const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

async function hostedUpdate(message, options = {}) {
  const directory = options.directory || path.resolve(__dirname, '..')
  const io = options.fs || fs
  const pause = options.pause || (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const now = options.now || Date.now
  const id = randomUUID()
  async function write(name, value) {
    const file = path.join(directory, name)
    await io.writeFile(file + '.tmp', JSON.stringify(value), { mode: 0o600 })
    await io.rename(file + '.tmp', file)
  }
  await message.send('Checking GitHub for the latest hosted bot version. Your session and settings will be preserved.')
  await write('.github-update-request.json', { id, at: now() })
  for (let attempt = 0; attempt < 180; attempt++) {
    await pause(1000)
    let result
    try { result = JSON.parse(await io.readFile(path.join(directory, '.github-update-result.json'), 'utf8')) }
    catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) continue; throw error }
    if (result.id !== id) continue
    if (result.state === 'current') return message.send(`Your bot already has the latest GitHub version (${result.version}).`)
    if (result.state === 'updated') {
      await message.send(`GitHub update installed (${result.version}). This bot is restarting now.`)
      await write('.github-update-ack.json', { id })
      return
    }
    if (result.state === 'error') return message.send(`Update could not finish: ${String(result.error || 'Hosting update failed').slice(0, 240)}`)
  }
  return message.send('The hosting update service has not replied yet. Please try .update now again shortly.')
}
module.exports = { hostedUpdate }
