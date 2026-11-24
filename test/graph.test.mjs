import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraph, stepUsesVariable, stepIndexForRequest, stepIndexForStepId } from '../src/client/graph/model.js'
import { pickGraphFlowId, activeRunForFlow } from '../src/client/model.js'
import { extractEntries, extractPreview } from '../src/client/run.js'
import { layoutGraph, NODE_WIDTH, NODE_HEIGHT } from '../src/client/graph/layout.js'
import { aggregateRunSteps, clampCursor, isRunLive, nextCursor, runViewAt } from '../src/client/timeline.js'
import { buildHistoryOptions, runForHistory, runHistoryLabel } from '../src/client/runHistory.js'

test('run history options keep the live entry first and label each saved run', () => {
  const now = new Date().toISOString()
  const options = buildHistoryOptions([
    { id: 'run_1', status: 'passed', startedAt: now, ms: 22 },
    { id: '', status: 'failed', startedAt: now, ms: 1 },
    null,
    { id: 'run_2', status: 'cancelled', startedAt: now, ms: 9 },
  ], '最近一次 / 实时')
  assert.deepEqual(options.map((item) => item.value), ['', 'run_1', 'run_2'])
  assert.equal(options[0].label, '最近一次 / 实时')
  assert.match(options[1].label, /流程通过/)
  assert.match(options[1].label, /22 ms/)
  assert.match(options[2].label, /已取消/)
  assert.equal(runHistoryLabel(null), '')
})

test('run history selection switches between the live run and a saved snapshot', () => {
  const active = { id: 'run_live', status: 'running' }
  const saved = { id: 'run_saved', status: 'passed' }
  assert.equal(runForHistory(active, '', saved), active)
  assert.equal(runForHistory(active, null, saved), active)
  assert.equal(runForHistory(active, 'run_saved', saved), saved)
})

test('graph recovery prefers the flow of an active run', () => {
  const flows = [{ id: 'f_first' }, { id: 'f_live' }]
  assert.equal(pickGraphFlowId(flows, '', null), 'f_first')
  assert.equal(pickGraphFlowId(flows, 'f_first', null), 'f_first')
  assert.equal(pickGraphFlowId(flows, 'f_first', { flowId: 'f_live' }), 'f_live')
  assert.equal(activeRunForFlow({ flowId: 'f_live' }, 'f_live'), true)
  assert.equal(activeRunForFlow({ flowId: 'f_live' }, 'f_first'), false)
  assert.equal(activeRunForFlow(null, 'f_first'), false)
})

function request(id, overrides = {}) {
  return {
    id,
    name: id.toUpperCase(),
    method: 'GET',
    url: 'https://example.test/' + id,
    params: [],
    headers: [],
    body: { type: 'none', raw: '', urlencoded: [], formdata: [], binaryBase64: '' },
    auth: { type: 'none' },
    variables: [],
    ...overrides,
  }
}

function step(requestId, overrides = {}) {
  return {
    id: 's_' + requestId,
    requestId,
    name: '',
    enabled: true,
    delayMs: 0,
    variables: [],
    assertions: [],
    extract: [],
    ...overrides,
  }
}

test('buildGraph derives sequence, variable and manual edges', () => {
  const requests = [
    request('a'),
    request('b', { headers: [{ key: 'x-auth', value: '{{token}}', enabled: true }] }),
    request('c', { variables: [{ key: 'auth', value: '{{token}}', enabled: true }] }),
  ]
  const flow = {
    id: 'f_1',
    name: 'login',
    steps: [
      step('a', { extract: [{ variable: 'token', from: 'json', path: '$.token', required: true }] }),
      step('b'),
      step('c'),
    ],
  }
  const graph = {
    layout: { a: { x: 12, y: 34 } },
    annotations: { edges: [{ id: 'ge_1', from: 'a', to: 'c', label: 'note' }], notes: [] },
    mutes: [],
  }
  const built = buildGraph({ requests, flow, graph, selectedRequestId: 'b' })
  assert.equal(built.nodes.length, 3)
  assert.equal(built.nodes.find((node) => node.id === 's_b').selected, true)
  assert.equal(built.nodes.find((node) => node.id === 's_b').data.selected, true)
  assert.equal(built.nodes.find((node) => node.id === 's_a').selected, false)
  assert.equal(built.orphanCount, 0)
  assert.equal(built.stepCount, 3)
  const ids = built.edges.map((edge) => edge.id)
  assert.ok(ids.includes('seq:s_a->s_b'))
  assert.ok(ids.includes('seq:s_b->s_c'))
  assert.ok(ids.includes('var:s_a->s_b'))
  assert.ok(ids.includes('var:s_a->s_c'))
  assert.ok(ids.includes('manual:ge_1'))
  const variable = built.edges.find((edge) => edge.id === 'var:s_a->s_b')
  assert.deepEqual(variable.data.variables, ['token'])
  assert.equal(variable.animated, true)
  assert.equal(stepIndexForRequest(flow, 'b'), 1)
  assert.equal(stepIndexForStepId(flow, 's_b'), 1)
})

test('buildGraph marks only the steps already replayed', () => {
  const requests = [request('a'), request('b')]
  const flow = { id: 'f_run', name: 'run', steps: [step('a'), step('b')] }
  const partial = buildGraph({
    requests,
    flow,
    activeRun: {
      id: 'run_1',
      steps: [{ index: 0, ok: true, ms: 3, response: { status: 200 }, extract: [{ variable: 'token' }] }],
    },
  })
  const first = partial.nodes.find((node) => node.id === 's_a')
  const second = partial.nodes.find((node) => node.id === 's_b')
  assert.equal(first.data.runStep.response.status, 200)
  assert.equal(second.data.runStep, null)

  const full = buildGraph({
    requests,
    flow,
    activeRun: {
      id: 'run_1',
      steps: [
        { index: 0, ok: true, ms: 3, response: { status: 200 } },
        { index: 1, ok: true, ms: 2, response: { status: 200 } },
      ],
    },
  })
  assert.equal(full.nodes.find((node) => node.id === 's_b').data.runStep.response.status, 200)
})

test('buildGraph keeps every occurrence of a repeated request as its own step node', () => {
  const requests = [request('a'), request('b'), request('c')]
  const flow = { id: 'f_2', name: 'dup', steps: [step('a', { id: 's1' }), step('a', { id: 's2' }), step('b', { id: 's3' })] }
  const built = buildGraph({ requests, flow })
  const firstA = built.nodes.find((node) => node.id === 's1')
  const secondA = built.nodes.find((node) => node.id === 's2')
  const nodeB = built.nodes.find((node) => node.id === 's3')
  const nodeC = built.nodes.find((node) => node.id === 'c')
  assert.equal(built.nodes.length, 4)
  assert.equal(firstA.data.occurrence, 1)
  assert.equal(secondA.data.occurrence, 2)
  assert.equal(firstA.data.duplicates, 1)
  assert.equal(secondA.data.duplicates, 1)
  assert.equal(firstA.data.stepIndex, 1)
  assert.equal(secondA.data.stepIndex, 2)
  assert.equal(nodeB.data.orphan, false)
  assert.equal(nodeC.data.orphan, true)
  assert.equal(built.orphanCount, 1)
  const first = built.edges.find((edge) => edge.id === 'seq:s1->s2')
  const second = built.edges.find((edge) => edge.id === 'seq:s2->s3')
  assert.deepEqual(first.data.steps, [1])
  assert.deepEqual(second.data.steps, [2])
})

test('buildGraph includes step-level variable dependencies and honors mutes', () => {
  const requests = [request('a'), request('b', { url: 'https://example.test/b?auth={{auth}}' })]
  const flow = {
    id: 'f_3',
    name: 'indirect',
    steps: [
      step('a', { extract: [{ variable: 'token', from: 'json', path: '$.token' }] }),
      step('b', { variables: [{ key: 'auth', value: '{{token}}', enabled: true }] }),
    ],
  }
  const withEdge = buildGraph({ requests, flow })
  assert.ok(withEdge.edges.some((edge) => edge.id === 'var:s_a->s_b'))
  const muted = buildGraph({ requests, flow, graph: { mutes: ['var:s_a->s_b'] } })
  assert.equal(muted.edges.some((edge) => edge.id === 'var:s_a->s_b'), false)
  const sequenceMuted = buildGraph({ requests, flow, graph: { mutes: ['seq:s_a->s_b'] } })
  assert.equal(sequenceMuted.edges.some((edge) => edge.id === 'seq:s_a->s_b'), false)
  assert.equal(stepUsesVariable(flow.steps[1], requests[1], 'token'), true)
  assert.equal(stepUsesVariable(flow.steps[0], requests[0], 'token'), false)
})

test('layoutGraph is deterministic and keeps saved positions', () => {
  const requests = [request('a'), request('b'), request('c')]
  const flow = { id: 'f_4', name: 'layout', steps: [step('a'), step('b')] }
  const built = buildGraph({ requests, flow })
  const first = layoutGraph(built.nodes, built.edges, { s_a: { x: 5, y: 6 } })
  const second = layoutGraph(built.nodes, built.edges, { s_a: { x: 5, y: 6 } })
  const a = first.find((node) => node.id === 's_a')
  const c = first.find((node) => node.id === 'c')
  assert.deepEqual(a.position, { x: 5, y: 6 })
  assert.deepEqual(first.map((node) => node.position), second.map((node) => node.position))
  assert.ok(c.position.x >= 5 + NODE_WIDTH)
  assert.ok(first.every((node) => Number.isFinite(node.position.x) && Number.isFinite(node.position.y)))
})

test('layoutGraph places 200 chained nodes quickly', () => {
  const requests = []
  const steps = []
  for (let index = 0; index < 200; index += 1) {
    requests.push(request('r' + index))
    steps.push(step('r' + index))
  }
  const built = buildGraph({ requests, flow: { id: 'f_5', name: 'big', steps } })
  const started = Date.now()
  const laidOut = layoutGraph(built.nodes, built.edges)
  const elapsed = Date.now() - started
  assert.equal(laidOut.length, 200)
  assert.ok(elapsed < 500, 'layout took ' + elapsed + 'ms')
  assert.ok(laidOut.every((node) => Number.isFinite(node.position.y)))
  assert.ok(NODE_HEIGHT > 0)
})

test('extractEntries accepts saved rules and completed run maps', () => {
  const rules = extractEntries({
    extract: [
      { variable: 'token', from: 'json', path: '$.token' },
      { variable: 'rid', from: 'header', header: 'x-request-id' },
    ],
  })
  assert.deepEqual(rules.map((entry) => entry.variable), ['token', 'rid'])
  assert.equal(rules[0].ok, true)
  assert.equal(rules[1].from, 'header')

  const values = extractEntries({
    extract: {
      token: { ok: true, value: 'abc123', from: 'json' },
      seen: 'abc123',
      missing: { ok: false, error: 'not found', from: 'json' },
    },
  })
  assert.deepEqual(values.map((entry) => entry.variable), ['token', 'seen', 'missing'])
  assert.equal(values[0].value, 'abc123')
  assert.equal(values[1].ok, true)
  assert.equal(values[2].ok, false)
  assert.equal(values[2].error, 'not found')
  assert.equal(extractPreview({ extract: { token: { ok: true, value: 'abc123' } } }), 'token')
  assert.deepEqual(extractEntries(null), [])
})

test('run timeline is shared by live and replayed views', () => {
  const run = {
    id: 'run_t',
    status: 'running',
    steps: [
      { index: 0, ok: true, ms: 4, response: { status: 200 } },
      { index: 1, ok: true, ms: 6, response: { status: 201 }, extract: { token: { ok: true, value: 'abc', from: 'json' } } },
      { index: 2, phase: 'queued' },
    ],
  }
  assert.equal(isRunLive(run), true)
  assert.equal(isRunLive({ status: 'passed' }), false)
  assert.equal(clampCursor(null, 3), null)
  assert.equal(clampCursor(2, 3), 2)
  assert.equal(clampCursor(9, 3), 3)
  assert.equal(nextCursor(1, 3), 2)
  assert.equal(nextCursor(3, 3), 3)
  assert.equal(nextCursor(null, 3), null)
  assert.equal(runViewAt(run, null).steps.length, 3)
  assert.equal(runViewAt(run, 2).steps.length, 2)
  const aggregate = aggregateRunSteps(run.steps)
  assert.equal(aggregate.count, 3)
  assert.equal(aggregate.executed, 2)
  assert.equal(aggregate.ms, 10)
  assert.equal(aggregate.phase, 'queued')
  assert.equal(aggregate.entries[0].variable, 'token')
  assert.equal(aggregate.entries[0].value, 'abc')
})

test('requests view aggregates repeated request steps into one node', () => {
  const requests = [request('a'), request('b'), request('c')]
  const flow = { id: 'f_req', name: 'request view', steps: [step('a', { id: 's1' }), step('a', { id: 's2' }), step('b', { id: 's3' })] }
  const run = {
    id: 'run_req',
    status: 'passed',
    steps: [
      { index: 0, ok: true, ms: 4, response: { status: 200 } },
      { index: 1, ok: true, ms: 6, response: { status: 200 }, extract: { late: { ok: true, value: 'x' } } },
      { index: 2, ok: false, ms: 3, response: { status: 500 } },
    ],
  }
  const built = buildGraph({ requests, flow, activeRun: run, view: 'requests', selectedStepId: 's2' })
  assert.equal(built.view, 'requests')
  assert.equal(built.nodes.length, 3)
  const a = built.nodes.find((node) => node.id === 'a')
  assert.equal(a.data.aggregate, true)
  assert.deepEqual(a.data.stepIndexes, [1, 2])
  assert.equal(a.data.stepIndex, 1)
  assert.equal(a.data.stepIndexes.length, 2)
  assert.equal(a.data.duplicates, 1)
  assert.equal(a.data.runStep.count, 2)
  assert.equal(a.data.runStep.executed, 2)
  assert.equal(a.data.runStep.ms, 10)
  assert.equal(a.data.runStep.status, 200)
  assert.equal(a.data.runStep.entries.length, 1)
  assert.equal(a.selected, true)
  assert.equal(a.data.selected, true)
  const b = built.nodes.find((node) => node.id === 'b')
  assert.equal(b.data.runStep.ok, false)
  assert.equal(built.edges.some((edge) => edge.id === 'seq:a->b'), true)
  assert.equal(built.edges.some((edge) => edge.id === 'seq:s1->s2'), false)
  assert.equal(built.nodes.find((node) => node.id === 'c').data.orphan, true)

  // A scrubbed replay keeps the full occurrence count but only exposes values from visible steps.
  const replay = buildGraph({ requests, flow, activeRun: runViewAt(run, 1), view: 'requests', selectedStepId: 's2' })
  const replayA = replay.nodes.find((node) => node.id === 'a')
  assert.equal(replayA.data.runStep.count, 2)
  assert.equal(replayA.data.runStep.executed, 1)
  assert.equal(replayA.data.runStep.entries.length, 0)
})

test('requests view reports cancelled and not-run steps without calling them failures', () => {
  const requests = [request('a'), request('b')]
  const flow = {
    id: 'f_cancel',
    name: 'cancel',
    steps: [step('a', { id: 's1' }), step('b', { id: 's2' }), step('a', { id: 's3' })],
  }
  const cancelled = {
    id: 'run_cancel',
    status: 'cancelled',
    steps: [
      { index: 0, cancelled: true, ok: false, phase: 'cancelled', ms: 5, response: { status: 0 } },
      { index: 1, ok: true, phase: 'passed', ms: 3, response: { status: 200 } },
      { index: 2, notRun: true, ok: false, phase: 'notRun' },
    ],
  }
  const built = buildGraph({ requests, flow, activeRun: cancelled, view: 'requests' })
  const a = built.nodes.find((node) => node.id === 'a').data.runStep
  assert.equal(a.count, 2)
  assert.equal(a.executed, 1)
  assert.equal(a.failed, 0)
  assert.equal(a.cancelled, 1)
  assert.equal(a.notRun, 1)
  assert.equal(a.phase, 'cancelled')
  assert.equal(a.ok, false)
  assert.equal(built.nodes.find((node) => node.id === 'b').data.runStep.phase, 'passed')

  const notRunFlow = { id: 'f_notrun', name: 'notrun', steps: [step('a', { id: 's4' })] }
  const notRunRun = { id: 'run_notrun', status: 'failed', steps: [{ index: 0, notRun: true, ok: false, phase: 'notRun' }] }
  const onlyNotRun = buildGraph({ requests, flow: notRunFlow, activeRun: notRunRun, view: 'requests' })
  const skipped = onlyNotRun.nodes.find((node) => node.id === 'a').data.runStep
  assert.equal(skipped.count, 1)
  assert.equal(skipped.executed, 0)
  assert.equal(skipped.phase, 'notRun')
  assert.equal(skipped.ok, false)
})
