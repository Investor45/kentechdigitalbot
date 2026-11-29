const axios = require('axios')

async function translate(text, to = 'en', from = 'auto', http = axios) {
  to = String(to || 'en').trim().replace('_', '-')
  from = String(from || 'auto').trim().replace('_', '-')
  if (!/^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(to) || !/^(?:auto|[a-z]{2,3}(?:-[a-z]{2,4})?)$/i.test(from)) {
    throw new Error('Use a language code, for example: .trt en or .trt fr en.')
  }
  try {
    const response = await http.get('https://translate.googleapis.com/translate_a/single', {
      params: { client: 'gtx', sl: from, tl: to, dt: 't', q: text },
      timeout: 15000, maxContentLength: 1024 * 1024,
    })
    const segments = response.data?.[0]
    const result = Array.isArray(segments) ? segments.map(s => typeof s?.[0] === 'string' ? s[0] : '').join('') : ''
    if (result.trim()) return result
  } catch (_) {}
  // The single endpoint can be rate limited independently of the dictionary
  // endpoint. Its response differs for detected and explicit source languages.
  const response = await http.get('https://translate.googleapis.com/translate_a/t', {
    params: { client: 'dict-chrome-ex', sl: from, tl: to, q: text },
    timeout: 15000, maxContentLength: 1024 * 1024,
  })
  const entry = Array.isArray(response.data) ? response.data[0] : null
  const result = typeof entry === 'string' ? entry : Array.isArray(entry) ? entry[0] : ''
  if (typeof result !== 'string' || !result.trim()) throw new Error('Translation is unavailable. Please try again shortly.')
  return result
}
module.exports = { translate }
