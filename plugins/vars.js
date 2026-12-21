const { bot, setVar, getVars, delVar, sortObject, lang } = require('../lib')
const { registerOwnerCommand } = require('../lib/owner-commands')
const { parseVariable } = require('../lib/variable-command')

bot(
  {
    pattern: 'getvar ?(.*)',
    desc: lang.plugins.getvar.desc,
    type: 'vars',
  },
  async (message, match) => {
    if (!match) return await message.send(lang.plugins.getvar.usage)
    const vars = await getVars(message.id)
    match = match.toUpperCase()
    if (vars[match]) return await message.send(`${match} = ${vars[match]}`)
    return await message.send(lang.plugins.getvar.not_found.format(match))
  }
)

bot(
  {
    pattern: 'delvar ?(.*)',
    desc: lang.plugins.delvar.desc,
    type: 'vars',
  },
  async (message, match) => {
    if (!match) return await message.send(lang.plugins.delvar.usage)
    const vars = await getVars(message.id)
    match = match.toUpperCase()
    if (!vars[match]) return await message.send(lang.plugins.delvar.not_found.format(match))
    await delVar(match, message.id)
    await message.send(lang.plugins.delvar.deleted.format(match))
  }
)

registerOwnerCommand(bot, 'setvar',
  async (message, match) => {
    if (message.isGroup || String(message.jid || '').endsWith('@g.us'))
      return message.send('Use setvar in a private chat with this bot.')
    const parsed = parseVariable(match)
    if (!parsed) return message.send('Usage: .setvar KEY=value\nExample: .setvar AUTO_STATUS_VIEW=no-dl')
    try {
      await setVar({ [parsed.key]: parsed.value }, message.id)
      // Apply immediately to the same session read by the status viewer.
      const state = require('../lib/config')[message.id]
      if (state?.env) state.env[parsed.key] = parsed.value
    } catch (_) {
      return message.send('Could not save this setting. Please retry.')
    }
    // Never echo a credential back into chat or its linked-device history.
    await message.send(`${parsed.key} updated.`)
  }, lang.plugins.setvar.desc
)

// allvar is registered by hosting-settings.js, including hosted deployments.
