import test from 'node:test'
import assert from 'node:assert/strict'
import { createSseWriter } from '../src/host/sse.js'

function fakeRes() {
  const res = {
    chunks: [],
    accept: true,
    handlers: new Map(),
    write(chunk) {
      this.chunks.push(chunk)
      return this.accept
    },
    on(event, handler) {
      this.handlers.set(event, handler)
    },
    off(event) {
      this.handlers.delete(event)
    },
    drain() {
      const handler = this.handlers.get('drain')
      if (handler) handler()
    },
  }
  return res
}

test('sse writer formats events and comments', () => {
  const res = fakeRes()
  const writer = createSseWriter(res)
  assert.equal(writer.send('state', { revision: 3 }), true)
  assert.equal(writer.comment('ping'), true)
  assert.equal(res.chunks[0], 'event: state\ndata: {"revision":3}\n\n')
  assert.equal(res.chunks[1], ': ping\n\n')
  writer.close()
  assert.equal(writer.send('state', {}), false)
})

test('sse writer emits optional event ids', () => {
  const res = fakeRes()
  const writer = createSseWriter(res)
  writer.send('state', { revision: 4 }, '41')
  assert.equal(res.chunks[0], 'id: 41\nevent: state\ndata: {"revision":4}\n\n')
  writer.close()
})

test('sse writer queues behind backpressure and flushes on drain', () => {
  const res = fakeRes()
  res.accept = false
  const writer = createSseWriter(res, { maxQueueBytes: 4096 })
  assert.equal(writer.send('live', { n: 1 }), true)
  assert.equal(writer.blocked, true)
  assert.equal(writer.send('live', { n: 2 }), true)
  assert.ok(writer.queuedBytes > 0)
  assert.equal(res.chunks.length, 1)

  res.accept = true
  res.drain()
  assert.equal(writer.blocked, false)
  assert.equal(writer.queuedBytes, 0)
  assert.equal(res.chunks.length, 2)
  assert.match(res.chunks[1], /"n":2/)
  writer.close()
})

test('sse writer asks the caller to close when the queue overflows', () => {
  const res = fakeRes()
  res.accept = false
  let overflows = 0
  const writer = createSseWriter(res, { maxQueueBytes: 12, onOverflow: () => { overflows += 1 } })
  writer.raw('0123456789')
  assert.equal(writer.raw('abcdefghij'), true)
  assert.equal(writer.raw('klmnopqrst'), false)
  assert.equal(overflows, 1)
  writer.close()
  assert.equal(writer.queuedBytes, 0)
})
