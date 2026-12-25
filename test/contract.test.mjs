import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const root = path.join(repoRoot, '.tmp-contract-' + process.pid)
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(root, { recursive: true })
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
process.env.DSH_HTTP_VISUAL_STRICT_OUTPUT = '1'
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const target = http.createServer((req, res) => {
  if (req.url.startsWith('/fail')) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'boom' }))
    return
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, id: 'u1' }))
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetBase = 'http://127.0.0.1:' + target.address().port

const hostFixture = JSON.parse(fs.readFileSync(new URL('./fixtures/dsh-schema-contract.json', import.meta.url), 'utf8'))
const mod = await import('../src/host/index.js')
const contract = await import('../src/host/output-contract.js')
const store = await import('../src/host/store.js')
const safety = await import('../scripts/e2e-safety.mjs')
const tools = new Map()
const ctx = {
  effect(fn) {
    return fn()
  },
  tools: {
    register(tool) {
      tools.set(tool.name, tool)
      return () => {}
    },
  },
  inject() {},
}
mod.apply(ctx)
const exec = { agent: { session: { header: { id: 'sess_contract' } } } }

after(() => {
  target.closeAllConnections()
  target.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function check(name, value) {
  const tool = tools.get(name)
  assert.ok(tool, 'missing tool ' + name)
  contract.assertLossless(value)
  contract.assertSupportedOutputSchema(tool.output.schema)
  const errors = contract.validateOutput(value, tool.output.schema)
  assert.deepEqual(errors, [], name + ' output schema')
  return value
}

let lastHistoryId = ''
let flowId = ''

test('sanitizer removes undefined keys and repairs non-finite values', () => {
  const repaired = contract.sanitizeOutput({ a: undefined, b: [undefined, NaN, Infinity, -0], c: { d: undefined } })
  assert.deepEqual(repaired, { b: [null, null, null, 0], c: {} })
})

test('sanitizer strict mode rejects undefined with a path', () => {
  assert.throws(
    () => contract.sanitizeOutput({ a: undefined }, { strict: true }),
    (error) => error.code === 'invalid_tool_output' && error.path === '$.a',
  )
})

test('sanitizer rejects values JSON cannot represent', () => {
  assert.throws(() => contract.assertLossless({ n: 1n }), /bigint/)
  const cycle = {}
  cycle.self = cycle
  assert.throws(() => contract.assertLossless(cycle), /循环引用/)
  class Box {
    constructor() {
      this.x = 1
    }
  }
  assert.throws(() => contract.assertLossless({ box: new Box() }), /非普通对象/)
})

test('validateOutput reports missing required, wrong type and extra keys', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['ok', 'summary'],
    properties: { ok: { type: 'boolean' }, summary: { type: 'string' } },
  }
  const errors = contract.validateOutput({ ok: 'yes', extra: 1 }, schema)
  assert.deepEqual(errors, [
    'missing required property "summary"',
    '"ok" must be a boolean',
    '"extra" is not a declared property (additionalProperties: false)',
  ])
})

test('send success default projection is lossless and schema valid', async () => {
  const out = await tools.get('http_visual_send').execute({
    project: workspace,
    url: targetBase + '/ok',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  check('http_visual_send', out)
  assert.equal(out.ok, true)
  assert.equal(out.request, undefined)
  assert.equal(out.result.response.status, 200)
  assert.match(out.historyId, /^h_/)
  lastHistoryId = out.historyId
})

test('send select projections stay lossless', async () => {
  for (const select of ['summary', 'body', 'headers', 'all']) {
    const out = await tools.get('http_visual_send').execute({
      project: workspace,
      url: targetBase + '/ok?select=' + select,
      select,
    }, exec)
    check('http_visual_send', out)
    assert.equal(out.ok, true)
  }
})

test('send fields projection stays lossless', async () => {
  const out = await tools.get('http_visual_send').execute({
    project: workspace,
    url: targetBase + '/ok?fields=1',
    fields: ['result.response.status', 'historyId'],
  }, exec)
  check('http_visual_send', out)
  assert.equal(out.result.response.status, 200)
  assert.equal(out.request, undefined)
})

test('send assertion failure is lossless', async () => {
  const out = await tools.get('http_visual_send').execute({
    project: workspace,
    url: targetBase + '/fail',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  check('http_visual_send', out)
  assert.equal(out.ok, false)
  assert.equal(out.code, 'assertion_failed')
  assert.equal(out.verdict, 'failed')
})

test('send network error is lossless', async () => {
  const out = await tools.get('http_visual_send').execute({
    project: workspace,
    url: 'http://127.0.0.1:1/nope',
  }, exec)
  check('http_visual_send', out)
  assert.equal(out.ok, false)
  assert.ok(out.result.error)
})

test('send dryRun is lossless with null ids', async () => {
  const out = await tools.get('http_visual_send').execute({
    project: workspace,
    url: targetBase + '/ok?dry=1',
    variables: { who: 'agent' },
    headers: { 'x-who': '{{who}}' },
    dryRun: true,
  }, exec)
  check('http_visual_send', out)
  assert.equal(out.dryRun, true)
  assert.equal(out.callId, null)
  assert.equal(out.historyId, null)
  assert.equal(out.result.response, null)
})

test('send idempotency replay is lossless', async () => {
  const first = await tools.get('http_visual_send').execute({
    project: workspace,
    url: targetBase + '/ok?idem=1',
    idempotencyKey: 'contract-idem-1',
  }, exec)
  check('http_visual_send', first)
  const second = await tools.get('http_visual_send').execute({
    project: workspace,
    url: targetBase + '/ok?idem=1',
    idempotencyKey: 'contract-idem-1',
  }, exec)
  check('http_visual_send', second)
  assert.equal(second.idempotent, true)
  assert.equal(second.historyId, first.historyId)
})

test('history list across all projects is lossless', async () => {
  const out = await tools.get('http_visual_history').execute({ project: 'all', limit: 5 }, exec)
  check('http_visual_history', out)
  assert.ok(Array.isArray(out.entries))
  assert.ok(out.entries.length > 0)
  if (lastHistoryId === '') lastHistoryId = out.entries[0].id
})

test('history get and pagination are lossless', async () => {
  const out = await tools.get('http_visual_history').execute({
    project: workspace,
    action: 'get',
    id: lastHistoryId,
    maxBodyChars: 1000,
  }, exec)
  check('http_visual_history', out)
  assert.equal(out.entry.id, lastHistoryId)

  const page = await tools.get('http_visual_history').execute({ project: workspace, limit: 1 }, exec)
  check('http_visual_history', page)
  assert.equal(page.entries.length, 1)
  assert.ok(page.next === null || typeof page.next === 'object')
})

test('overview and list stay lossless', async () => {
  const assets = tools.get('http_visual_assets')
  const list = await assets.execute({ project: workspace }, exec)
  check('http_visual_assets', list)
  assert.equal(typeof list.total, 'number')

  const overview = await assets.execute({ project: workspace, action: 'overview' }, exec)
  check('http_visual_assets', overview)
  assert.ok(overview.counts)
  assert.equal(overview.text, undefined)
})

test('save and assets list stay lossless', async () => {
  const assets = tools.get('http_visual_assets')
  const saved = await assets.execute({
    project: workspace,
    kind: 'request',
    action: 'save',
    input: {
      name: 'Contract request',
      method: 'GET',
      url: targetBase + '/ok?save=1',
      key: 'contract-request',
    },
  }, exec)
  check('http_visual_assets', saved)
  assert.equal(saved.ok, true)

  const listed = await assets.execute({ project: workspace, kind: 'request' }, exec)
  check('http_visual_assets', listed)
  assert.ok(listed.total >= 1)
})

test('requestRef send, save upsert and assets get by key stay lossless', async () => {
  const send = tools.get('http_visual_send')
  const assets = tools.get('http_visual_assets')
  const reused = await send.execute({ project: workspace, requestRef: 'contract-request' }, exec)
  check('http_visual_send', reused)
  assert.equal(reused.ok, true)
  const renamed = await send.execute({ project: workspace, requestRef: 'contract-request', method: 'POST', body: { a: 1 }, save: true, saveName: 'Contract request renamed' }, exec)
  check('http_visual_send', renamed)
  assert.equal(renamed.ok, true, JSON.stringify(renamed).slice(0, 600))
  assert.equal(reused.savedRequest, null)
  const listedBefore = await assets.execute({ project: workspace, kind: 'request', q: 'contract-request' }, exec)
  check('http_visual_assets', listedBefore)
  const original = listedBefore.requests.find((row) => row.key === 'contract-request')
  assert.ok(original)
  assert.equal(renamed.savedRequest.id, original.id)
  assert.equal(renamed.savedRequest.name, 'Contract request renamed')
  const byKey = await assets.execute({ project: workspace, kind: 'request', action: 'get', id: 'contract-request' }, exec)
  check('http_visual_assets', byKey)
  assert.equal(byKey.request.id, original.id)
  const listed = await assets.execute({ project: workspace, kind: 'request' }, exec)
  check('http_visual_assets', listed)
})

test('flow save and both run verbosities stay lossless', async () => {
  const assets = tools.get('http_visual_assets')
  const run = tools.get('http_visual_run')
  const saved = await assets.execute({
    project: workspace,
    kind: 'flow',
    action: 'save',
    input: {
      name: 'Contract flow',
      steps: [{
        name: 'first',
        request: {
          key: 'contract-inline',
          name: 'Contract inline',
          method: 'GET',
          url: targetBase + '/ok?flow=1',
          assertions: [{ type: 'status', op: 'eq', expected: '200' }],
        },
      }],
    },
  }, exec)
  check('http_visual_assets', saved)
  assert.equal(saved.ok, true)
  flowId = saved.flow.id

  const summary = await run.execute({ project: workspace, target: 'flow', ref: flowId }, exec)
  check('http_visual_run', summary)
  assert.equal(summary.ok, true)
  assert.equal(summary.run.status, 'passed')
  assert.equal(summary.run.steps[0].request, undefined)

  const full = await run.execute({ project: workspace, target: 'flow', ref: flowId, verbosity: 'full' }, exec)
  check('http_visual_run', full)
  assert.equal(full.verbosity, 'full')
  assert.equal(full.run.steps[0].response.status, 200)
})

test('flow list and run list stay lossless', async () => {
  const assets = tools.get('http_visual_assets')
  const run = tools.get('http_visual_run')
  const flows = await assets.execute({ project: workspace, kind: 'flow', action: 'list' }, exec)
  check('http_visual_assets', flows)
  assert.ok(flows.flows.some((flow) => flow.id === flowId))

  const runs = await run.execute({ project: workspace, action: 'list', limit: 5 }, exec)
  check('http_visual_run', runs)
})

test('sanitizer rejects a top-level undefined result', () => {
  assert.throws(
    () => contract.sanitizeOutput(undefined),
    (error) => error.code === 'invalid_tool_output' && error.path === '$',
  )
  assert.throws(
    () => contract.sanitizeOutput(undefined, { strict: true }),
    (error) => error.code === 'invalid_tool_output' && error.path === '$',
  )
})

test('sanitizer preserves __proto__ as an own key', () => {
  const input = JSON.parse('{"__proto__":{"polluted":true},"ok":1}')
  const out = contract.sanitizeOutput(input)
  assert.equal(Object.getPrototypeOf(out), Object.prototype)
  assert.equal(Object.hasOwn(out, '__proto__'), true)
  assert.deepEqual(out['__proto__'], { polluted: true })
  assert.equal({}.polluted, undefined)
})

test('sanitizer reports repairs through onRepair', () => {
  const seen = []
  contract.sanitizeOutput({ a: undefined, b: [NaN] }, {
    onRepair(info) {
      seen.push(info.path + ':' + info.kind)
    },
  })
  assert.deepEqual(seen, ['$.a:undefined', '$.b[0]:NaN'])
})

test('validateOutput supports exactly-one nullable oneOf', () => {
  const schema = {
    type: 'object',
    required: ['callId'],
    properties: { callId: { oneOf: [{ type: 'string' }, { type: 'null' }] } },
  }
  assert.deepEqual(contract.validateOutput({ callId: 'c_1' }, schema), [])
  assert.deepEqual(contract.validateOutput({ callId: null }, schema), [])
  const errors = contract.validateOutput({ callId: 42 }, schema)
  assert.deepEqual(errors, ['"callId" must match exactly one oneOf branch (matched 0)'])
  assert.equal(contract.validateOutput({}, { oneOf: [{ type: 'object' }, { type: 'object' }] }).length, 1)
})

test('all tool output schemas are in the enforced subset and nullable fields are typed', () => {
  for (const [, tool] of tools) contract.assertSupportedOutputSchema(tool.output.schema)
  for (const [name, field] of [
    ['http_visual_send', 'callId'],
    ['http_visual_send', 'historyId'],
    ['http_visual_history', 'projectId'],
    ['http_visual_history', 'next'],
  ]) {
    const property = tools.get(name).output.schema.properties[field]
    assert.ok(Array.isArray(property.oneOf), name + '.' + field + ' oneOf')
    assert.deepEqual(property.oneOf.map((branch) => branch.type), field === 'next' ? ['object', 'null'] : ['string', 'null'])
  }
})

test('schema mirror rejects constructs the DSH host rejects with host wording', () => {
  const cases = [
    [{ oneOf: [{ type: 'object' }] }, 'unsupported JSON schema: schema.oneOf must be an array of at least two schemas'],
    [{ type: 'object', oneOf: [{ type: 'string' }, { type: 'null' }] }, 'unsupported JSON schema: schema cannot declare both type and oneOf'],
    [{ type: 'array', properties: {}, items: { type: 'string' } }, 'unsupported JSON schema: schema.properties is not supported on type "array"'],
    [{ type: 'object', additionalProperties: true, items: { type: 'string' } }, 'unsupported JSON schema: schema.items is not supported on type "object"'],
    [{ properties: { a: { type: 'string' } } }, 'unsupported JSON schema: schema.properties requires type or oneOf'],
    [{ type: 'object', additionalProperties: true, properties: { a: { type: ['string', 'null'] } } }, 'unsupported JSON schema: schema.properties.a.type must be a single type string (type arrays are not supported)'],
  ]
  for (const [schema, message] of cases) {
    assert.throws(() => contract.assertSupportedOutputSchema(schema), (error) => {
      assert.equal(error.message, message)
      return true
    })
  }
  assert.throws(
    () => contract.assertSupportedOutputSchema({ type: 'object', required: ['x'], properties: {} }),
    /schema.required names "x" which is not in properties/,
  )
  assert.throws(
    () => contract.assertSupportedOutputSchema({ type: 'string', default: undefined }),
    /schema.default annotation must be lossless JSON data/,
  )
  const circular = { type: 'object' }
  circular.properties = { self: circular }
  assert.throws(() => contract.assertSupportedOutputSchema(circular), /circular/)
})

test('validateOutput enforces scalar enum and const', () => {
  assert.deepEqual(contract.validateOutput('a', { type: 'string', const: 'a' }), [])
  assert.deepEqual(contract.validateOutput('b', { type: 'string', const: 'a' }), ['"arguments" must be "a"'])
  assert.deepEqual(contract.validateOutput('b', { type: 'string', enum: ['a', 'b'] }), [])
  assert.deepEqual(contract.validateOutput('c', { type: 'string', enum: ['a', 'b'] }), ['"arguments" must be one of ["a","b"]'])
  assert.deepEqual(contract.validateOutput(1.5, { type: 'integer' }), ['"arguments" must be an integer'])
  assert.deepEqual(contract.validateOutput(-0, { type: 'number' }), ['"arguments" must be a finite JSON number'])
})

test('local mirror handles sparse arrays, cross-realm records, and throwing getters', () => {
  const sparse = new Array(2)
  sparse[1] = 'x'
  assert.deepEqual(
    contract.validateOutput(sparse, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a dense lossless JSON array'],
  )
  const foreign = vm.runInNewContext('({ a: 1 })')
  assert.deepEqual(
    contract.validateOutput(foreign, {
      type: 'object',
      properties: { a: { type: 'number' } },
      required: ['a'],
      additionalProperties: false,
    }),
    [],
  )
  const throwing = {}
  Object.defineProperty(throwing, 'a', {
    enumerable: true,
    get() {
      throw new Error('getter exploded')
    },
  })
  assert.deepEqual(
    contract.validateOutput(throwing, { type: 'object', additionalProperties: true }),
    ['"arguments" must be a lossless JSON object'],
  )
  assert.throws(() => contract.sanitizeOutput(throwing), (error) => {
    assert.equal(error.code, 'invalid_tool_output')
    assert.equal(error.path, '$.a')
    return true
  })
  assert.deepEqual(
    contract.validateOutput(throwing, {
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
    }),
    ['"arguments" must be a lossless JSON value'],
  )
  const hidden = {}
  Object.defineProperty(hidden, 'hidden', { value: 1, enumerable: false })
  assert.deepEqual(
    contract.validateOutput(hidden, { type: 'object', additionalProperties: true }),
    ['"arguments" must be a lossless JSON object'],
  )
  assert.throws(() => contract.assertLossless(hidden), /non-enumerable or symbol key/)
  const symbolic = {}
  symbolic[Symbol('hidden')] = 1
  assert.deepEqual(
    contract.validateOutput(symbolic, { type: 'object', additionalProperties: true }),
    ['"arguments" must be a lossless JSON object'],
  )
  assert.throws(() => contract.assertLossless(symbolic), /non-enumerable or symbol key/)

  const arrayWithExtra = ['a']
  arrayWithExtra.extra = 'x'
  assert.deepEqual(
    contract.validateOutput(arrayWithExtra, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a dense lossless JSON array'],
  )
  assert.throws(() => contract.assertLossless(arrayWithExtra), /non-enumerable or extra array key/)
  let repairs = []
  assert.deepEqual(contract.sanitizeOutput(arrayWithExtra, { onRepair: (info) => repairs.push(info) }), ['a'])
  assert.deepEqual(repairs.map((info) => info.path + ':' + info.kind), ['$:non-enumerable or extra array key'])

  const arrayWithHidden = ['a']
  Object.defineProperty(arrayWithHidden, 'hidden', { value: 1, enumerable: false })
  assert.deepEqual(
    contract.validateOutput(arrayWithHidden, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a dense lossless JSON array'],
  )
  assert.throws(() => contract.assertLossless(arrayWithHidden), /non-enumerable or extra array key/)

  const arrayWithGetter = ['a']
  Object.defineProperty(arrayWithGetter, '0', {
    enumerable: true,
    get() {
      throw new Error('index exploded')
    },
  })
  assert.deepEqual(
    contract.validateOutput(arrayWithGetter, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a lossless JSON value'],
  )
  assert.throws(() => contract.sanitizeOutput(arrayWithGetter), (error) => {
    assert.equal(error.code, 'invalid_tool_output')
    assert.equal(error.path, '$[0]')
    return true
  })

  const crossRealmArray = vm.runInNewContext('["a","b"]')
  assert.deepEqual(
    contract.validateOutput(crossRealmArray, { type: 'array', items: { type: 'string' } }),
    [],
  )
  assert.doesNotThrow(() => contract.assertLossless(crossRealmArray))
  const crossRepairs = []
  assert.deepEqual(
    contract.sanitizeOutput(crossRealmArray, { onRepair: (info) => crossRepairs.push(info) }),
    ['a', 'b'],
  )
  assert.deepEqual(crossRepairs, [])
  assert.equal(Object.getPrototypeOf(contract.sanitizeOutput(crossRealmArray)), Array.prototype)

  const throwingLength = new Proxy(['a'], {
    get(target, key, receiver) {
      if (key === 'length') throw new Error('boom-length')
      return Reflect.get(target, key, receiver)
    },
  })
  const assertLengthError = (fn) => assert.throws(fn, (error) => {
    assert.equal(error.name, 'OutputContractError')
    assert.equal(error.code, 'invalid_tool_output')
    assert.equal(error.path, '$')
    return true
  })
  assertLengthError(() => contract.sanitizeOutput(throwingLength, { onRepair() {} }))
  assertLengthError(() => contract.sanitizeOutput(throwingLength, { strict: true }))
  assertLengthError(() => contract.assertLossless(throwingLength))
  assert.deepEqual(
    contract.validateOutput(throwingLength, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a lossless JSON value'],
  )

  const throwingPrototype = new Proxy(['a'], {
    getPrototypeOf() {
      throw new Error('prototype exploded')
    },
  })
  assert.deepEqual(
    contract.validateOutput(throwingPrototype, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a dense lossless JSON array'],
  )
  assert.throws(() => contract.assertLossless(throwingPrototype), /array prototype/)

  const throwingFlatMap = new Proxy(['a'], {
    get(target, key, receiver) {
      if (key === 'flatMap') throw new Error('flatMap exploded')
      return Reflect.get(target, key, receiver)
    },
  })
  assert.deepEqual(
    contract.validateOutput(throwingFlatMap, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a lossless JSON value'],
  )
  // flatMap is not read by lossless serialization, so strict sanitization still
  // copies the array; the host's isPlainJsonArray also accepts it.
  assert.deepEqual(contract.sanitizeOutput(throwingFlatMap, { strict: true }), ['a'])
  assert.doesNotThrow(() => contract.assertLossless(throwingFlatMap))

  const customFlatMap = ['a']
  customFlatMap.flatMap = () => [{ node: { type: 'string' }, value: 'a', path: '[0]' }]
  assert.deepEqual(
    contract.validateOutput(customFlatMap, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a dense lossless JSON array'],
  )

  const plainFlatMap = ['a']
  plainFlatMap.flatMap = () => ['a']
  assert.deepEqual(
    contract.validateOutput(plainFlatMap, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a lossless JSON value'],
  )

  const wrongValueFlatMap = ['a']
  wrongValueFlatMap.flatMap = () => [{ node: { type: 'string' }, value: 1, path: '[0]' }]
  assert.deepEqual(
    contract.validateOutput(wrongValueFlatMap, { type: 'array', items: { type: 'string' } }),
    ['"[0]" must be a string'],
  )

  // A malformed frame node is not a containment frame: the host walks it and
  // lets the failure escape to the enclosing array frame, so a primitive node
  // reports the array as dense-but-decorated and an unsupported node type
  // reports the array as lossy.
  const primitiveNodeFlatMap = ['a']
  primitiveNodeFlatMap.flatMap = () => [{ node: 'x', value: 'a', path: '[0]' }]
  assert.deepEqual(
    contract.validateOutput(primitiveNodeFlatMap, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a dense lossless JSON array'],
  )

  const badNodeTypeFlatMap = ['a']
  badNodeTypeFlatMap.flatMap = () => [{ node: { type: 'bogus' }, value: 'a', path: '[0]' }]
  assert.deepEqual(
    contract.validateOutput(badNodeTypeFlatMap, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a lossless JSON value'],
  )

  const throwingOwnKeys = new Proxy({ a: 1 }, {
    ownKeys() {
      throw new Error('boom-ownkeys')
    },
  })
  const assertOwnKeysError = (fn) => assert.throws(fn, (error) => {
    assert.equal(error.name, 'OutputContractError')
    assert.equal(error.code, 'invalid_tool_output')
    assert.equal(error.path, '$')
    return true
  })
  assertOwnKeysError(() => contract.sanitizeOutput(throwingOwnKeys, { onRepair() {} }))
  assertOwnKeysError(() => contract.sanitizeOutput(throwingOwnKeys, { strict: true }))
  assertOwnKeysError(() => contract.assertLossless(throwingOwnKeys))

  const arrayWithoutPrototype = ['a']
  Object.setPrototypeOf(arrayWithoutPrototype, null)
  assert.deepEqual(
    contract.validateOutput(arrayWithoutPrototype, { type: 'array', items: { type: 'string' } }),
    ['"arguments" must be a lossless JSON value'],
  )
  assert.throws(() => contract.assertLossless(arrayWithoutPrototype), /array prototype/)
  assert.deepEqual(contract.sanitizeOutput(arrayWithoutPrototype, { onRepair() {} }), ['a'])
  assert.equal(Object.getPrototypeOf(contract.sanitizeOutput(arrayWithoutPrototype, { onRepair() {} })), Array.prototype)
})

test('E2E work guard refuses unmarked non-empty directories and outside paths', () => {
  const unsafe = path.join(root, 'unsafe-work')
  fs.mkdirSync(unsafe, { recursive: true })
  fs.writeFileSync(path.join(unsafe, 'keep.txt'), 'keep')
  assert.throws(
    () => safety.assertSafeWorkDir(unsafe, { repo: repoRoot }),
    (error) => error.code === 'unsafe_work_dir',
  )
  assert.equal(fs.readFileSync(path.join(unsafe, 'keep.txt'), 'utf8'), 'keep')
  assert.equal(fs.existsSync(path.join(unsafe, safety.E2E_WORK_MARKER)), false)

  const safe = path.join(root, 'safe-work')
  safety.assertSafeWorkDir(safe, { repo: repoRoot })
  assert.equal(fs.existsSync(path.join(safe, safety.E2E_WORK_MARKER)), true)
  fs.writeFileSync(path.join(safe, 'scratch.txt'), 'scratch')
  assert.equal(safety.assertSafeWorkDir(safe, { repo: repoRoot }), safe)
  assert.equal(safety.assertInsideWork(safe, path.join(safe, 'dsh-home')), path.join(safe, 'dsh-home'))
  assert.throws(
    () => safety.assertInsideWork(safe, path.join(safe, '..', 'outside')),
    (error) => error.code === 'outside_work',
  )
  assert.throws(() => safety.assertSafeWorkDir(repoRoot, { repo: repoRoot }), (error) => error.code === 'unsafe_work_dir')
  assert.throws(() => safety.assertSafeWorkDir(path.parse(repoRoot).root, { repo: repoRoot }), (error) => error.code === 'unsafe_work_dir')
})

test('store projections omit null assertions at every level', () => {
  const values = [
    store.publicRequest({ id: 'r', name: 'n', method: 'GET', url: 'http://example.test', assertions: null, assertionFailures: null }),
    store.publicHistory({
      id: 'h',
      projectId: 'p',
      request: { method: 'GET', url: 'http://example.test', assertions: null },
      response: { status: 200 },
      assertions: null,
      assertionFailures: null,
      error: { code: 'assertion_failed', assertionFailures: null, details: { assertionFailures: null } },
    }),
    store.publicFlow({ id: 'f', name: 'n', assertionFailures: null, steps: [{ id: 's', assertions: null, assertionFailures: null }] }),
    store.publicRun({ id: 'run', flowId: 'f', assertionFailures: null, steps: [{ id: 's', status: 'passed', assertions: null, assertionFailures: null }] }),
    store.publicCase({ id: 'c', name: 'n', assertions: null, assertionFailures: null }),
    store.publicSuite({ id: 's', name: 'n', assertionFailures: null, steps: [{ caseId: 'c', assertions: null, assertionFailures: null }] }),
  ]
  function scan(value, at) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => scan(item, at + '[' + index + ']'))
      return
    }
    if (value === null || typeof value !== 'object') return
    assert.notEqual(value.assertions, null, at + '.assertions')
    assert.notEqual(value.assertionFailures, null, at + '.assertionFailures')
    for (const name of Object.keys(value)) scan(value[name], at + '.' + name)
  }
  values.forEach((value, index) => scan(value, 'value[' + index + ']'))
})

test('local schema mirror agrees with the recorded DSH host contract', () => {
  assert.equal(hostFixture.schemaVersion, 1)
  assert.deepEqual(hostFixture.acceptedSchemas, [...tools.keys()].sort())
  for (const name of hostFixture.acceptedSchemas) {
    contract.assertSupportedOutputSchema(tools.get(name).output.schema)
  }
  for (const item of hostFixture.invalidSchemas) {
    assert.throws(() => contract.assertSupportedOutputSchema(item.schema), (error) => {
      assert.equal(error.message, item.hostError, item.name)
      return true
    })
  }
  for (const item of hostFixture.values) {
    const schema = item.schema ?? tools.get(item.tool).output.schema
    assert.deepEqual(contract.validateOutput(item.value, schema), item.hostErrors, item.name)
  }
  function specialValue(kind) {
    if (kind === 'nonEnumerable') {
      const value = {}
      Object.defineProperty(value, 'hidden', { value: 1, enumerable: false })
      return value
    }
    if (kind === 'symbol') {
      const value = {}
      value[Symbol('hidden')] = 1
      return value
    }
    if (kind === 'arrayExtraKey') {
      const value = ['a']
      value.extra = 'x'
      return value
    }
    if (kind === 'arrayNonEnumerableKey') {
      const value = ['a']
      Object.defineProperty(value, 'hidden', { value: 1, enumerable: false })
      return value
    }
    if (kind === 'arraySymbolKey') {
      const value = ['a']
      value[Symbol('hidden')] = 1
      return value
    }
    if (kind === 'arrayThrowingGetter') {
      const value = ['a']
      Object.defineProperty(value, '0', {
        enumerable: true,
        get() {
          throw new Error('index exploded')
        },
      })
      return value
    }
    if (kind === 'arrayNullPrototype') {
      const value = ['a']
      Object.setPrototypeOf(value, null)
      return value
    }
    if (kind === 'arrayCrossRealm') return vm.runInNewContext('["a"]')
    if (kind === 'arrayThrowingLength') {
      return new Proxy(['a'], {
        get(target, key, receiver) {
          if (key === 'length') throw new Error('length exploded')
          return Reflect.get(target, key, receiver)
        },
      })
    }
    if (kind === 'arrayThrowingPrototype') {
      return new Proxy(['a'], {
        getPrototypeOf() {
          throw new Error('prototype exploded')
        },
      })
    }
    if (kind === 'arrayThrowingFlatMap') {
      return new Proxy(['a'], {
        get(target, key, receiver) {
          if (key === 'flatMap') throw new Error('flatMap exploded')
          return Reflect.get(target, key, receiver)
        },
      })
    }
    if (kind === 'arrayCustomFlatMap') {
      const value = ['a']
      value.flatMap = () => [{ node: { type: 'string' }, value: 'a', path: '[0]' }]
      return value
    }
    if (kind === 'arrayCustomFlatMapPrimitiveNode') {
      const value = ['a']
      value.flatMap = () => [{ node: 'x', value: 'a', path: '[0]' }]
      return value
    }
    if (kind === 'arrayCustomFlatMapBadNodeType') {
      const value = ['a']
      value.flatMap = () => [{ node: { type: 'bogus' }, value: 'a', path: '[0]' }]
      return value
    }
    const value = {}
    Object.defineProperty(value, 'a', {
      enumerable: true,
      get() {
        throw new Error('getter exploded')
      },
    })
    return value
  }
  for (const item of hostFixture.specialValues) {
    assert.deepEqual(
      contract.validateOutput(specialValue(item.kind), item.schema),
      item.hostErrors,
      item.name,
    )
  }
})
