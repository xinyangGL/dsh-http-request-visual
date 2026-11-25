import test from 'node:test'
import assert from 'node:assert/strict'

class FakeEventSource {
  static instances = []
  static reset() {
    FakeEventSource.instances = []
  }

  constructor(url) {
    this.url = url
    this.readyState = 0
    this.listeners = new Map()
    this.onopen = null
    this.onerror = null
    this.closed = false
    FakeEventSource.instances.push(this)
  }

  addEventListener(type, listener) {
    const set = this.listeners.get(type) || new Set()
    set.add(listener)
    this.listeners.set(type, set)
  }

  close() {
    this.closed = true
    this.readyState = 2
  }

  emit(type, data) {
    const event = { data: typeof data === 'string' ? data : JSON.stringify(data) }
    for (const listener of this.listeners.get(type) || []) listener(event)
  }

  open() {
    this.readyState = 1
    if (this.onopen) this.onopen()
  }

  fail(closed) {
    this.readyState = closed ? 2 : 0
    if (this.onerror) this.onerror()
  }
}

globalThis.EventSource = FakeEventSource
const { subscribeEvents, subscribeStreamStatus, getStreamStatus, closeEventStream } = await import('../src/client/eventStream.js')

test('one EventSource fans out to every subscriber and closes with the last', () => {
  closeEventStream()
  FakeEventSource.reset()
  const statuses = []
  const stopStatus = subscribeStreamStatus((next) => statuses.push(next.state))
  const first = []
  const second = []
  const stopFirst = subscribeEvents('live', (event) => first.push(event))
  const stopSecond = subscribeEvents('live', (event) => second.push(event))
  assert.equal(FakeEventSource.instances.length, 1)
  const source = FakeEventSource.instances[0]
  assert.match(source.url, /\/events/)

  source.open()
  assert.equal(getStreamStatus().state, 'live')
  assert.equal(statuses.at(-1), 'live')
  source.emit('live', { n: 1 })
  assert.deepEqual(first, [{ n: 1 }])
  assert.deepEqual(second, [{ n: 1 }])
  source.emit('live', 'not-json')
  assert.equal(first.length, 1)

  stopFirst()
  assert.equal(source.closed, false)
  stopSecond()
  assert.equal(source.closed, true)
  assert.equal(getStreamStatus().state, 'idle')
  stopStatus()
  closeEventStream()
})

test('a reconnect error marks the stream and closes only when the source ends', () => {
  closeEventStream()
  FakeEventSource.reset()
  const stop = subscribeEvents('state', () => {})
  const source = FakeEventSource.instances[0]
  source.open()
  source.fail(false)
  assert.equal(getStreamStatus().state, 'reconnecting')
  source.fail(true)
  assert.equal(getStreamStatus().state, 'offline')
  assert.equal(source.closed, true)
  stop()
  closeEventStream()
})
