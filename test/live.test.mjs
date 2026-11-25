import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { clearLive, getLiveSnapshot, ingestLive, setLiveProject, subscribeLive, visibleLiveItems } from '../src/client/liveStore.js'
import { phaseKey, phaseTone } from '../src/client/liveStatus.js'
import { liveSnapshot, publishLive, subscribeLive as subscribeHostLive } from '../src/host/live.js'

beforeEach(() => {
  clearLive()
  setLiveProject('')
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
  ingestLive({ type: 'run.step', runId: 'run_agent', projectId: 'p1', step: { index: 0, name: 'Token', method: 'get', url: 'http://127.0.0.1:18080/token', ok: true, expectedHttpFailure: true, ms: 8, attempts: 2, response: { status: 404 } } })
  ingestLive({
    type: 'run.end',
    runId: 'run_agent',
    projectId: 'p1',
    run: {
      source: 'agent',
      status: 'passed',
      ms: 25,
      steps: [
        { index: 0, name: 'Token', method: 'get', url: 'http://127.0.0.1:18080/token', ok: true, expectedHttpFailure: true, ms: 8, response: { status: 404 } },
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
  assert.equal(run.steps[0].attempts, 2)
  assert.equal(run.steps[0].expectedHttpFailure, true)
  assert.equal(phaseTone(run.steps[0]), 'expected')
})

test('call ids separate concurrent sends of the same request', () => {
  ingestLive({ kind: 'request', id: 'r_1', projectId: 'p1', sessionId: 's1', callId: 'c_a', phase: 'start', at: '2026-11-24T10:00:00.000Z' })
  ingestLive({ kind: 'request', id: 'r_1', projectId: 'p1', sessionId: 's1', callId: 'c_b', phase: 'start', at: '2026-11-24T10:00:00.100Z' })
  assert.equal(getLiveSnapshot().items.length, 2)
  ingestLive({ kind: 'request', id: 'r_1', projectId: 'p1', sessionId: 's1', callId: 'c_a', phase: 'end', status: 200, ok: true, historyId: 'h_a', persisted: true, verdict: 'passed', assertions: { passed: 1, total: 1 } })
  ingestLive({ kind: 'request', id: 'r_1', projectId: 'p1', sessionId: 's1', callId: 'c_b', phase: 'end', status: 404, ok: true, expectedHttpFailure: true, historyId: 'h_b', persisted: true, verdict: 'passed', assertions: { passed: 1, total: 1 } })
  const items = getLiveSnapshot().items
  const a = items.find((item) => item.callId === 'c_a')
  const b = items.find((item) => item.callId === 'c_b')
  assert.equal(a.status, 200)
  assert.equal(a.historyId, 'h_a')
  assert.equal(a.persisted, true)
  assert.equal(b.status, 404)
  assert.equal(b.expectedHttpFailure, true)
  assert.equal(b.verdict, 'passed')
  assert.equal(phaseTone(b), 'expected')
  assert.equal(phaseTone(a), 'ok')
})

test('the same request id in two sessions stays two nodes and clear is scoped', () => {
  ingestLive({ kind: 'request', id: 'r_shared', projectId: 'p1', sessionId: 's1', phase: 'start', at: '2026-11-24T10:00:00.000Z' })
  ingestLive({ kind: 'request', id: 'r_shared', projectId: 'p1', sessionId: 's2', phase: 'start', at: '2026-11-24T10:00:01.000Z' })
  const both = getLiveSnapshot().items
  assert.equal(both.length, 2)
  assert.deepEqual(both.map((item) => item.sessionId), ['s1', 's2'])
  clearLive('s1')
  const left = getLiveSnapshot().items
  assert.equal(left.length, 1)
  assert.equal(left[0].sessionId, 's2')
  assert.equal(left[0].id, 'r_shared')
})

test('the panel filter combines session and project without hiding legacy nodes', () => {
  const items = [
    { id: 'a', sessionId: 's1', projectId: 'p1' },
    { id: 'b', sessionId: 's1', projectId: 'p2' },
    { id: 'c', sessionId: 's2', projectId: 'p1' },
    { id: 'legacy' },
  ]
  assert.deepEqual(visibleLiveItems(items, 's1', 'p1').map((item) => item.id), ['a', 'legacy'])
  assert.deepEqual(visibleLiveItems(items, 's1', '').map((item) => item.id), ['a', 'b', 'legacy'])
  assert.deepEqual(visibleLiveItems(items, 's1', 'p1', { allSessions: true }).map((item) => item.id), ['a', 'c', 'legacy'])
})

test('all-session clear stays inside the active project', () => {
  ingestLive({ kind: 'request', id: 'r_s1', projectId: 'p1', sessionId: 's1', phase: 'start' })
  ingestLive({ kind: 'request', id: 'r_s2', projectId: 'p1', sessionId: 's2', phase: 'start' })
  ingestLive({ kind: 'request', id: 'r_s3', projectId: 'p2', sessionId: 's3', phase: 'start' })
  clearLive('', { allSessions: true, projectId: 'p1' })
  assert.deepEqual(getLiveSnapshot().items.map((item) => item.id), ['r_s3'])
})

test('a failed run renders with the failed label and failure tone', () => {
  const failed = { kind: 'run', status: 'failed', phase: 'end', ok: false }
  const passed = { kind: 'run', status: 'passed', phase: 'end' }
  const running = { kind: 'run', status: 'running', phase: 'running' }
  assert.equal(phaseKey(failed), 'liveFailed')
  assert.equal(phaseTone(failed), 'failed')
  assert.equal(phaseKey(passed), 'liveOk')
  assert.equal(phaseTone(passed), 'ok')
  assert.equal(phaseKey(running), 'liveRunning')
  assert.equal(phaseTone(running), 'running')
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
