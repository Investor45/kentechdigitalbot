// Resolve only protocol metadata; never create a socket or access auth state.
function createResolver(api, options = {}) {
  const now = options.now || Date.now
  let cached, checked = 0, pending
  const valid = value => Array.isArray(value) && value.length === 3 &&
    value.every(n => Number.isSafeInteger(n) && n > 0) && value[0] === 2 && value[1] === 3000
  return async function resolve() {
    if (!pending && (!checked || now() - checked >= 6 * 60 * 60 * 1000)) {
      pending = (async () => {
        try {
          const result = await api.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(15000) })
          if (result.isLatest === true && valid(result.version)) cached = [...result.version]
        } catch (_) { /* Retain last verified metadata or the library's existing defaults. */ }
        checked = now()
      })().finally(() => { pending = undefined })
    }
    if (pending) await pending
    if (!cached) return api
    const version = [...cached]
    const makeWASocket = config => api.makeWASocket({ ...config, version: [...version] })
    return { ...api, default: makeWASocket, makeWASocket,
      fetchLatestBaileysVersion: async () => ({ version: [...version], isLatest: true }) }
  }
}
module.exports = { createResolver }
