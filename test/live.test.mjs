import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { clearLive, getLiveSnapshot, ingestLive, subscribeLive } from '../src/client/liveStore.js'
import { liveSnapshot, publishLive, subscribeLive as subscribeHostLive } from '../src/host/live.js'

beforeEach(() => {
  clearLive()
})

test('request events upsert one node and never keep the start timestamp reset', () => {
  let notifications = 0
  const unsubscribe = subscribeLive(() => { notifications += 1 })
  ingestLive({ kind: 'request', id: 'r_1', name: 'Get token', method: 'get', url: 'http://127.0.0.1:18080/token?x=1', phase: 'start', at: '2026-11-24T10:00:00.000Z' })
  let snapshot = getLiveSnapshot()
  assert.equal(snapshot.items.length, 1)
  assert.equal(snapshot.items[0].method, 'GET')
  assert.equal(snapshot.items[0].url, '/token?x=1')
  assert.equal(snapshot.items[0].phase, 'start')
  assert.equal(snapshot.items[0].status, null)

  ingestLive({ kind: 'request', id: 'r_1', phase: 'end', status: 200, ms: 12, ok: true, at: '2026-11-24T10:00:00.120Z' })
  snapshot = getLiveSnapshot()
  assert.equal(snapshot.items.length, 1)
  assert.equal(snapshot.items[0].phase, 'end')
  assert.equal(snapshot.items[0].status, 200)
  assert.equal(snapshot.items[0].ms, 12)
  assert.equal(snapshot.items[0].startedAt, '2026-11-24T10:00:00.000Z')
  assert.equal(notifications, 2)
  unsubscribe()
})

test('only agent runs create run nodes and end events map every step phase', () => {
  ingestLive({ type: 'run.start', runId: 'run_panel', projectId: 'p1', run: { source: 'panel', flowName: 'Panel flow' }, total: 1 })
  assert.equal(getLiveSnapshot().items.length, 0)

  ingestLive({ type: 'run.start', runId: 'run_agent', projectId: 'p1', run: { source: 'agent', flowName: 'Agent flow' }, total: 3 })
  ingestLive({ type: 'run.step.start', runId: 'run_agent', projectId: 'p1', step: { index: 0, name: 'Token', method: 'get', url: 'http://127.0.0.1:18080/token' } })
  ingestLive({ type: 'run.step', runId: 'run_agent', projectId: 'p1', step: { index: 0, name: 'Token', method: 'get', url: 'http://127.0.0.1:18080/token', ok: true, ms: 8, response: { status: 200 } } })
  ingestLive({
    type: 'run.end',
    runId: 'run_agent',
    projectId: 'p1',
    run: {
      source: 'agent',
      status: 'passed',
      ms: 25,
      steps: [
        { index: 0, name: 'Token', method: 'get', url: 'http://127.0.0.1:18080/token', ok: true, ms: 8, response: { status: 200 } },
        { index: 1, name: 'Secure', method: 'get', url: 'http://127.0.0.1:18080/secure', queued: true },
        { index: 2, name: 'Cancel', method: 'post', url: 'http://127.0.0.1:18080/cancel', cancelled: true },
      ],
    },
  })
  const snapshot = getLiveSnapshot()
  const run = snapshot.items.find((item) => item.kind === 'run')
  assert.ok(run)
  assert.equal(run.runId, 'run_agent')
  assert.equal(run.name, 'Agent flow')
  assert.equal(run.status, 'passed')
  assert.equal(run.total, 3)
  assert.equal(run.steps.length, 3)
  assert.equal(run.steps[0].phase, 'end')
  assert.equal(run.steps[1].phase, 'queued')
  assert.equal(run.steps[2].phase, 'cancelled')
  assert.equal(run.steps[0].url, '/token')
})

test('live nodes keep their session id and clear can be scoped to one session', () => {
  ingestLive({ kind: 'request', id: 'r_s1', sessionId: 's1', phase: 'start', at: '2026-11-24T10:00:00.000Z' })
  ingestLive({ kind: 'request', id: 'r_s2', sessionId: 's2', phase: 'start', at: '2026-11-24T10:00:01.000Z' })
  assert.equal(getLiveSnapshot().items[0].sessionId, 's1')
  clearLive('s1')
  const left = getLiveSnapshot().items
  assert.equal(left.length, 1)
  assert.equal(left[0].id, 'r_s2')
})

test('a replayed run.start does not duplicate a run or clear its steps', () => {
  const start = { type: 'run.start', runId: 'run_replay', projectId: 'p1', run: { source: 'agent', flowName: 'Replay flow' }, total: 1 }
  ingestLive(start)
  ingestLive({ type: 'run.step', runId: 'run_replay', projectId: 'p1', step: { index: 0, name: 'Token', url: 'http://127.0.0.1:18080/token', ok: true, ms: 8, response: { status: 200 } } })
  ingestLive(start)
  const items = getLiveSnapshot().items.filter((item) => item.kind === 'run')
  assert.equal(items.length, 1)
  assert.equal(items[0].steps.length, 1)
})

test('a snapshot array restores events in order', () => {
  ingestLive({ events: [
    { kind: 'request', id: 'r_a', phase: 'start', name: 'A' },
    { kind: 'request', id: 'r_b', phase: 'start', name: 'B' },
  ] })
  const items = getLiveSnapshot().items
  assert.deepEqual(items.map((item) => item.id), ['r_a', 'r_b'])
})

test('host live feed stamps sequence numbers and filters by project', () => {
  const project = 'p_live_' + String(Date.now())
  const seen = []
  const unsubscribe = subscribeHostLive((event) => seen.push(event))
  const event = publishLive({ kind: 'request', id: 'r_live', projectId: project, phase: 'start' })
  unsubscribe()
  assert.equal(event.v, 1)
  assert.ok(Number.isInteger(event.seq))
  assert.equal(typeof event.at, 'string')
  assert.equal(seen.length, 1)
  const snapshot = liveSnapshot(project)
  assert.equal(snapshot.events.length, 1)
  assert.equal(snapshot.events[0].id, 'r_live')
  assert.equal(liveSnapshot('p_other_' + String(Date.now())).events.length, 0)
})
