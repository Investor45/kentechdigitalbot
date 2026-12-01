// Drain protocol backlog on the existing socket. Never retain chat/auth data,
// force event-buffer flushes, or replay historical messages as live commands.
const states = new WeakMap()
function prepare(options, settings = {}) {
  return { options, attach(socket) {
    const state = { received_nodes: 0, offline_previews: 0, offline_complete: false,
      offline_batches: 0, status_acks: 0, receive_control_failed: false }
    states.set(socket, state)
    let timer, draining = false, closed = false, sending = false
    const schedule = settings.schedule || ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t })
    const cancel = settings.cancel || clearTimeout
    function stop() { draining = false; cancel(timer); timer = undefined }
    function arm() {
      cancel(timer)
      if (!draining || closed || sending || state.offline_batches >= 50) return
      timer = schedule(nextBatch, 5000)
    }
    async function nextBatch() {
      if (!draining || closed || sending || !socket.ws?.isOpen || state.offline_batches >= 50) return
      sending = true
      state.offline_batches++
      try {
        await socket.sendNode({ tag: 'ib', attrs: {}, content: [{ tag: 'offline_batch', attrs: { count: '100' } }] })
      } catch (_) { state.receive_control_failed = true; stop() }
      finally { sending = false; arm() }
    }
    socket.ws?.on?.('CB:message', () => { state.received_nodes++; state.last_received_at = new Date().toISOString() })
    socket.ws?.on?.('CB:ib,,offline_preview', node => {
      state.offline_previews++
      const preview = node?.content?.find?.(child => child.tag === 'offline_preview')
      const count = Number(preview?.attrs?.count)
      if (Number.isSafeInteger(count) && count >= 0) state.offline_pending = count
      draining = true; arm()
    })
    socket.ws?.on?.('frame', node => {
      if (node?.attrs?.offline !== undefined && draining) arm()
    })
    socket.ws?.on?.('CB:ib,,offline', () => { state.offline_complete = true; stop() })
    // Transport ACK, not a read/view receipt. Defer to native support if present.
    if (socket.ws?.listenerCount?.('CB:status') === 0) socket.ws.on('CB:status', async node => {
      if (closed || node?.tag !== 'status' || typeof node.attrs?.id !== 'string') return
      const attrs = { id: node.attrs.id, class: 'status' }
      for (const key of ['from', 'type', 'participant', 'recipient']) {
        if (typeof node.attrs[key] === 'string') attrs[key === 'from' ? 'to' : key] = node.attrs[key]
      }
      try { await socket.sendNode({ tag: 'ack', attrs }); state.status_acks++ }
      catch (_) { state.receive_control_failed = true }
    })
    socket.ev.on('connection.update', update => {
      if (update.connection === 'close') { closed = true; stop() }
    })
    return socket
  } }
}
function health(socket) { return states.get(socket) || {} }
module.exports = { prepare, health }
