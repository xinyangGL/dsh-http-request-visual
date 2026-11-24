import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { isLivePanelAvailable, openLivePanel, startLiveBridge } from '../src/client/liveBridge.js'
import { clearLive, getLiveSnapshot, setLiveProject } from '../src/client/liveStore.js'

const originalFetch = globalThis.fetch
const originalEventSource = globalThis.EventSource
const originalNow = Date.now

class FakeEventSource {
  static instances = []

  constructor(url) {
    this.url = url
    this.listeners = new Map()
    this.closed = false
    FakeEventSource.instances.push(this)
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener)
  }

  emit(type, payload) {
    const listener = this.listeners.get(type)
    if (listener) listener({ data: JSON.stringify(payload) })
  }

  close() {
    this.closed = true
  }
}

function mockFetch() {
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    return { status: 200, ok: true, text: async () => JSON.stringify({ events: [] }) }
  }
  return calls
}

beforeEach(() => {
  FakeEventSource.instances = []
  clearLive()
  setLiveProject('')
  mockFetch()
  globalThis.EventSource = FakeEventSource
})

afterEach(() => {
  globalThis.fetch = originalFetch
  globalThis.EventSource = originalEventSource
  Date.now = originalNow
})

test('only a request start or an agent run start opens the pane and only for this session', async () => {
  let now = 1000
  Date.now = () => now
  let activeSession = 's1'
  const opens = []
  const right = {
    mounted: { getSnapshot: () => activeSession, subscribe: () => () => {} },
    openTab(kind, options) {
      opens.push({ kind, options })
    },
  }
  const stop = startLiveBridge({ get: () => right }, 'live-kind')
  await new Promise((resolve) => setImmediate(resolve))
  const source = FakeEventSource.instances[0]
  assert.ok(source)

  source.emit('live', { kind: 'request', id: 'r_other', sessionId: 's2', projectId: 'p2', phase: 'start' })
  assert.equal(opens.length, 0, 'another session must not focus this pane')
  source.emit('live', { kind: 'request', id: 'r_mine', sessionId: 's1', projectId: 'p1', phase: 'start' })
  assert.equal(opens.length, 1)
  assert.equal(opens[0].options.params.projectId, 'p1')

  source.emit('live', { kind: 'request', id: 'r_mine', sessionId: 's1', projectId: 'p1', phase: 'end', status: 200 })
  assert.equal(opens.length, 1, 'request end must not take focus again')

  now += 5000
  source.emit('run', { type: 'run.start', runId: 'run_1', projectId: 'p1', run: { source: 'agent', sessionId: 's1', flowName: 'Flow' }, total: 2 })
  assert.equal(opens.length, 1, 'a second start in the same session must not steal focus')
  now += 5000
  source.emit('run', { type: 'run.step', runId: 'run_1', projectId: 'p1', step: { index: 0, url: 'http://127.0.0.1:18080/token' } })
  source.emit('run', { type: 'run.end', runId: 'run_1', projectId: 'p1', run: { source: 'agent', status: 'passed', steps: [] } })
  assert.equal(opens.length, 1, 'step and end frames must only update the store')
  activeSession = 's2'
  source.emit('live', { kind: 'request', id: 'r_next', sessionId: 's2', projectId: 'p2', phase: 'start' })
  assert.equal(opens.length, 2, 'a new session gets one automatic reveal')
  assert.equal(opens[1].options.params.projectId, 'p2')
  assert.equal(getLiveSnapshot().items.length, 4)
  stop()
})

test('a pane surface that is not mounted yet is watched and opened once it appears', async () => {
  let session = ''
  let listener = null
  const opens = []
  const right = {
    mounted: {
      getSnapshot: () => session,
      subscribe(callback) {
        listener = callback
        return () => { listener = null }
      },
    },
    openTab(kind, options) {
      opens.push({ kind, options })
    },
  }
  const stop = startLiveBridge({ get: () => right }, 'live-kind')
  await new Promise((resolve) => setImmediate(resolve))
  const source = FakeEventSource.instances[0]
  source.emit('live', { kind: 'request', id: 'r_wait', sessionId: 's1', projectId: 'p1', phase: 'start' })
  assert.equal(opens.length, 0)
  session = 's1'
  listener()
  assert.equal(opens.length, 1)
  stop()
})

test('openTab exceptions are retried instead of dropping the first event', async () => {
  const opens = []
  let attempts = 0
  const right = {
    mounted: { getSnapshot: () => 's1', subscribe: () => () => {} },
    openTab(kind, options) {
      attempts += 1
      if (attempts === 1) throw new Error('no session surface is mounted')
      opens.push({ kind, options })
    },
  }
  const stop = startLiveBridge({ get: () => right }, 'live-kind')
  await new Promise((resolve) => setImmediate(resolve))
  FakeEventSource.instances[0].emit('live', { kind: 'request', id: 'r_retry', sessionId: 's1', projectId: 'p1', phase: 'start' })
  assert.equal(opens.length, 0)
  await new Promise((resolve) => setTimeout(resolve, 550))
  assert.equal(opens.length, 1)
  assert.ok(attempts >= 2)
  stop()
})

test('the permanent page entry opens the pane with the active project', async () => {
  const opens = []
  const right = {
    mounted: { getSnapshot: () => 's1', subscribe: () => () => {} },
    openTab(kind, options) {
      opens.push({ kind, options })
    },
  }
  assert.equal(isLivePanelAvailable(), false)
  const stop = startLiveBridge({ get: () => right }, 'live-kind')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(isLivePanelAvailable(), true)
  assert.equal(openLivePanel('p_entry'), true)
  assert.equal(opens.length, 1)
  assert.equal(opens[0].options.params.projectId, 'p_entry')
  stop()
  assert.equal(isLivePanelAvailable(), false)
})
