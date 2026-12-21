// Parse only; persistence remains owned by the existing per-bot settings store.
function parseVariable(input) {
  if (typeof input !== 'string') return null
  const match = input.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|:|\s)\s*([\s\S]*)$/)
  if (!match || !match[2].trim()) return null
  const key = match[1].toUpperCase()
  let value = match[2].trim()
  if (key === 'AUTO_STATUS_VIEW') {
    // Preserve legacy on/download behavior. no-dl is an explicit separate mode.
    if (/^on$/i.test(value)) value = 'true'
    else if (/^(off|false|0)$/i.test(value)) value = 'false'
    else if (/^no-dl$/i.test(value)) value = 'no-dl'
  }
  return { key, value }
}
module.exports = { parseVariable }
