// Minimal server-sent-events writer with backpressure.
//
// res.write() returns false when the kernel buffer is full. Without a queue the
// host would either drop frames or keep calling write() and grow memory. This
// writer accepts frames into a bounded queue, flushes on drain, and asks the
// caller to close the stream when the queue exceeds its budget.

export function createSseWriter(res, options = {}) {
  const maxQueueBytes = Number.isFinite(options.maxQueueBytes) && options.maxQueueBytes > 0
    ? options.maxQueueBytes
    : 64 * 1024
  const onOverflow = typeof options.onOverflow === 'function' ? options.onOverflow : null
  const queue = []
  let queuedBytes = 0
  let blocked = false
  let closed = false

  const close = () => {
    if (closed) return
    closed = true
    queue.length = 0
    queuedBytes = 0
    if (typeof res.off === 'function') res.off('drain', flush)
    else if (typeof res.removeListener === 'function') res.removeListener('drain', flush)
  }

  const flush = () => {
    if (closed) return
    blocked = false
    while (queue.length > 0) {
      const chunk = queue.shift()
      queuedBytes -= Buffer.byteLength(chunk, 'utf8')
      try {
        if (!res.write(chunk)) {
          blocked = true
          break
        }
      } catch {
        close()
        return
      }
    }
  }

  const raw = (chunk) => {
    if (closed) return false
    if (blocked) {
      const bytes = Buffer.byteLength(chunk, 'utf8')
      if (queuedBytes + bytes > maxQueueBytes) {
        if (onOverflow) onOverflow()
        return false
      }
      queue.push(chunk)
      queuedBytes += bytes
      return true
    }
    try {
      if (!res.write(chunk)) blocked = true
      return true
    } catch {
      close()
      return false
    }
  }

  res.on('drain', flush)

  return {
    send(event, data, id = null) {
      const prefix = id === null || id === undefined ? '' : 'id: ' + String(id) + '\n'
      return raw(prefix + 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n')
    },
    comment(text) {
      return raw(': ' + String(text || '') + '\n\n')
    },
    raw,
    close,
    get blocked() {
      return blocked
    },
    get queuedBytes() {
      return queuedBytes
    },
  }
}
