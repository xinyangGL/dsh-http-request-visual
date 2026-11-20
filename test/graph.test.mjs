import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraph, stepUsesVariable, stepIndexForRequest } from '../src/client/graph/model.js'
import { layoutGraph, NODE_WIDTH, NODE_HEIGHT } from '../src/client/graph/layout.js'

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
  assert.equal(built.nodes.find((node) => node.id === 'b').selected, true)
  assert.equal(built.nodes.find((node) => node.id === 'b').data.selected, true)
  assert.equal(built.nodes.find((node) => node.id === 'a').selected, false)
  assert.equal(built.orphanCount, 0)
  assert.equal(built.stepCount, 3)
  const ids = built.edges.map((edge) => edge.id)
  assert.ok(ids.includes('seq:a->b'))
  assert.ok(ids.includes('seq:b->c'))
  assert.ok(ids.includes('var:a->b'))
  assert.ok(ids.includes('var:a->c'))
  assert.ok(ids.includes('manual:ge_1'))
  const variable = built.edges.find((edge) => edge.id === 'var:a->b')
  assert.deepEqual(variable.data.variables, ['token'])
  assert.equal(variable.animated, true)
  assert.equal(stepIndexForRequest(flow, 'b'), 1)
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
  const first = partial.nodes.find((node) => node.id === 'a')
  const second = partial.nodes.find((node) => node.id === 'b')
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
  assert.equal(full.nodes.find((node) => node.id === 'b').data.runStep.response.status, 200)
})

test('buildGraph merges duplicate steps and keeps unplanned requests separate', () => {
  const requests = [request('a'), request('b'), request('c')]
  const flow = { id: 'f_2', name: 'dup', steps: [step('a'), step('a'), step('b')] }
  const built = buildGraph({ requests, flow })
  const nodeA = built.nodes.find((node) => node.id === 'a')
  const nodeB = built.nodes.find((node) => node.id === 'b')
  const nodeC = built.nodes.find((node) => node.id === 'c')
  assert.equal(built.nodes.length, 3)
  assert.equal(nodeA.duplicates, 1)
  assert.equal(nodeA.data.stepIndex, 1)
  assert.equal(nodeB.data.orphan, false)
  assert.equal(nodeC.data.orphan, true)
  assert.equal(built.orphanCount, 1)
  const sequence = built.edges.find((edge) => edge.id === 'seq:a->b')
  assert.deepEqual(sequence.data.steps, [2])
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
  assert.ok(withEdge.edges.some((edge) => edge.id === 'var:a->b'))
  const muted = buildGraph({ requests, flow, graph: { mutes: ['var:a->b'] } })
  assert.equal(muted.edges.some((edge) => edge.id === 'var:a->b'), false)
  const sequenceMuted = buildGraph({ requests, flow, graph: { mutes: ['seq:a->b'] } })
  assert.equal(sequenceMuted.edges.some((edge) => edge.id === 'seq:a->b'), false)
  assert.equal(stepUsesVariable(flow.steps[1], requests[1], 'token'), true)
  assert.equal(stepUsesVariable(flow.steps[0], requests[0], 'token'), false)
})

test('layoutGraph is deterministic and keeps saved positions', () => {
  const requests = [request('a'), request('b'), request('c')]
  const flow = { id: 'f_4', name: 'layout', steps: [step('a'), step('b')] }
  const built = buildGraph({ requests, flow })
  const first = layoutGraph(built.nodes, built.edges, { a: { x: 5, y: 6 } })
  const second = layoutGraph(built.nodes, built.edges, { a: { x: 5, y: 6 } })
  const a = first.find((node) => node.id === 'a')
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
