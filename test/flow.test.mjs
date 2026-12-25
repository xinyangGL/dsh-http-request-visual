import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { makeTempRoot } from './helpers.mjs'

const root = makeTempRoot('dsh-http-visual-flow-')
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const seen = { secure: [], whoami: [] }
let slowStarted = 0
let retryHits = 0
const target = http.createServer((req, res) => {
  if (req.url.startsWith('/token')) {
    res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req-42' })
    res.end(JSON.stringify({ token: 'abc123', nested: { id: 'u9' }, count: 2 }))
    return
  }
  if (req.url.startsWith('/trace')) {
    res.writeHead(200, { 'content-type': 'application/json', 'x-trace': 'trace-secret-42' })
    res.end(JSON.stringify({ ok: true }))
    return
  }
  if (req.url.startsWith('/secret-header')) {
    res.writeHead(200, { 'content-type': 'application/json', 'x-auth': 'abc123' })
    res.end(JSON.stringify({ ok: true }))
    return
  }
  if (req.url.startsWith('/secure')) {
    const auth = req.headers['x-auth'] || ''
    seen.secure.push(auth)
    const ok = auth === 'abc123'
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok, seen: auth }))
    return
  }
  if (req.url.startsWith('/slow')) {
    slowStarted += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"ok":')
    const timer = setTimeout(() => {
      if (!res.writableEnded) res.end('true}')
    }, 900)
    req.on('close', () => clearTimeout(timer))
    return
  }
  if (req.url.startsWith('/very-slow')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"ok":')
    const timer = setTimeout(() => {
      if (!res.writableEnded) res.end('true}')
    }, 1300)
    req.on('close', () => clearTimeout(timer))
    return
  }
  if (req.url.startsWith('/fail')) {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('boom')
    return
  }
  if (req.url.startsWith('/plain')) {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('hello world 77')
    return
  }
  if (req.url.startsWith('/secret-body')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ secret: 'body-secret-123' }))
    return
  }
  if (req.url.startsWith('/login-cookie')) {
    res.writeHead(200, {
      'content-type': 'application/json',
      'set-cookie': ['sid=abc123; Path=/; HttpOnly', 'theme=dark; Path=/'],
    })
    res.end(JSON.stringify({ ok: true }))
    return
  }
  if (req.url.startsWith('/whoami')) {
    const cookie = req.headers.cookie || ''
    seen.whoami.push(cookie)
    const ok = cookie.split(';').map((part) => part.trim()).includes('sid=abc123')
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok, cookie }))
    return
  }
  if (req.url.startsWith('/retry')) {
    retryHits += 1
    if (retryHits % 2 === 1) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('try again')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, hit: retryHits }))
    return
  }
  res.writeHead(404)
  res.end()
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetBase = 'http://127.0.0.1:' + target.address().port

const store = await import('../src/host/store.js')
const service = await import('../src/host/service.js')
const flows = await import('../src/host/flows.js')
const live = await import('../src/host/live.js')

const ensured = await service.ensureProjectByCwd(workspace)
const project = ensured.project

async function makeRequest(name, url, headers) {
  const created = await service.createRequest({
    projectRef: project.id,
    input: { name, method: 'GET', url, headers: headers || [] },
  })
  return created.request
}

const tokenRequest = await makeRequest('token', targetBase + '/token')
const secureRequest = await makeRequest('secure', targetBase + '/secure', [
  { key: 'x-auth', value: '{{token}}', enabled: true },
])
const headerRequest = await makeRequest('secret header', targetBase + '/secret-header')
const cookieLogin = await makeRequest('cookie login', targetBase + '/login-cookie')
const cookieWho = await makeRequest('cookie whoami', targetBase + '/whoami')
const retryRequest = await makeRequest('retry', targetBase + '/retry')
const failRequest = await makeRequest('fail', targetBase + '/fail')
const plainRequest = await makeRequest('plain', targetBase + '/plain')

const liveProject = (await service.ensureProjectByCwd(path.join(workspace, 'live-runs'))).project
const liveSlow = (await service.createRequest({
  projectRef: liveProject.id,
  input: { name: 'live slow', method: 'GET', url: targetBase + '/slow' },
})).request
const liveToken = (await service.createRequest({
  projectRef: liveProject.id,
  input: { name: 'live token', method: 'GET', url: targetBase + '/token' },
})).request
const liveSecret = (await service.createRequest({
  projectRef: liveProject.id,
  input: { name: 'live secret', method: 'GET', url: targetBase + '/token?token=supersecret&x=1' },
})).request
const liveBodySecret = (await service.createRequest({
  projectRef: liveProject.id,
  input: {
    name: 'live body secret',
    method: 'GET',
    url: targetBase + '/secret-body',
    assertions: [{ type: 'body', op: 'contains', expected: 'not-present' }],
  },
})).request

const { createHandler } = await import('../src/host/routes.js')
const plugin = http.createServer(createHandler({ version: '0.0.0-test' }))
await new Promise((resolve) => plugin.listen(0, '127.0.0.1', resolve))
const pluginBase = 'http://127.0.0.1:' + plugin.address().port
const { ROUTE_PREFIX } = await import('../src/host/version.js')

after(() => {
  plugin.closeAllConnections()
  plugin.close()
  target.closeAllConnections()
  target.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function call(pathname, options = {}) {
  const { method = 'GET', body, headers = {} } = options
  const write = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
  const res = await fetch(pluginBase + ROUTE_PREFIX + pathname, {
    method,
    headers: {
      ...(write ? { 'x-dsh-http-visual': '1' } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try {
    json = text === '' ? null : JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.status, json, text }
}

async function waitFor(condition, timeout = 3000) {
  const deadline = Date.now() + timeout
  while (condition() !== true) {
    if (Date.now() >= deadline) throw new Error('timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function fakeResult(bodyText, extra = {}) {
  return {
    ok: true,
    response: {
      status: 200,
      headers: [
        { key: 'Content-Type', value: 'application/json' },
        { key: 'X-Request-Id', value: 'req-42' },
      ],
      bodyText,
      binary: false,
      ...extra,
    },
  }
}

test('normalizeExtractor infers from and defaults required', () => {
  assert.deepEqual(store.normalizeExtractor({ variable: 'token', path: 'a.b' }), {
    variable: 'token',
    from: 'json',
    path: 'a.b',
    header: '',
    regex: '',
    required: true,
    defaultValue: '',
  })
  assert.equal(store.normalizeExtractor({ variable: 'x' }).from, 'status')
  assert.equal(store.normalizeExtractor({ variable: 'x', from: 'body' }).from, 'body')
  assert.equal(store.normalizeExtractor({ variable: 'x', from: 'nope' }).from, 'status')
  assert.equal(store.normalizeExtractor({ variable: 'x', required: false }).required, false)
})

test('normalizeFlow keeps step defaults and drops unnamed extractors', () => {
  const flow = store.normalizeFlow({
    projectId: project.id,
    name: '  流程一  ',
    steps: [
      { requestId: 'r1', extract: [{ variable: 'token', path: 'token' }, { variable: '' }], delayMs: 99999 },
      { requestId: 'r2', enabled: false },
    ],
  })
  assert.equal(flow.name, '流程一')
  assert.equal(flow.stopOnFailure, true)
  assert.equal(flow.steps.length, 2)
  assert.equal(flow.steps[0].extract.length, 1)
  assert.equal(flow.steps[0].extract[0].from, 'json')
  assert.equal(flow.steps[0].delayMs, 10000)
  assert.equal(flow.steps[1].enabled, false)
  assert.equal(flow.steps[0].requestId, 'r1')
  const duplicate = store.normalizeFlow({
    projectId: project.id,
    steps: [{ id: 'same', requestId: 'r1' }, { id: 'same', requestId: 'r2' }],
  })
  assert.equal(duplicate.steps[0].id, 'same')
  assert.notEqual(duplicate.steps[1].id, 'same')
  assert.match(flow.id, /^f_/)
  assert.throws(() => store.normalizeFlow({ name: 'x' }), /projectId is required/)
})

test('extractValue reads json path, header, status, regex body and fallbacks', () => {
  const result = fakeResult(JSON.stringify({ token: 'abc123', nested: { id: 'u9' }, count: 2 }))
  assert.deepEqual(flows.extractValue({ variable: 't', from: 'json', path: 'token' }, result), { ok: true, value: 'abc123' })
  assert.deepEqual(flows.extractValue({ variable: 'n', from: 'json', path: 'nested.id' }, result), { ok: true, value: 'u9' })
  assert.deepEqual(flows.extractValue({ variable: 'c', from: 'json', path: 'count' }, result), { ok: true, value: '2' })
  assert.deepEqual(flows.extractValue({ variable: 'h', from: 'header', header: 'x-request-id' }, result), { ok: true, value: 'req-42' })
  assert.deepEqual(flows.extractValue({ variable: 's', from: 'status' }, result), { ok: true, value: '200' })
  assert.deepEqual(flows.extractValue({ variable: 'r', from: 'body', regex: 'hello (\\w+)' }, fakeResult('hello world 77')), { ok: true, value: 'world' })

  assert.equal(flows.extractValue({ variable: 't', from: 'json', path: 'missing' }, result).ok, false)
  assert.match(flows.extractValue({ variable: 't', from: 'json', path: 'missing' }, result).error, /路径不存在/)
  assert.equal(flows.extractValue({ variable: 'h', from: 'header', header: 'nope' }, result).ok, false)
  assert.equal(flows.extractValue({ variable: 'h', from: 'header', header: '' }, result).error, '缺少响应头名称')
  assert.equal(flows.extractValue({ variable: 'b', from: 'json', path: 'a' }, fakeResult('not json')).error, '响应不是合法 JSON')
  assert.equal(flows.extractValue({ variable: 'b', from: 'body', regex: '[' }, fakeResult('x')).ok, false)
  assert.equal(flows.extractValue({ variable: 'b', from: 'body', regex: 'zzz' }, fakeResult('x')).error, '正文未匹配正则')
  assert.equal(flows.extractValue({ variable: 'b', from: 'json', path: 'a' }, fakeResult('{}', { binary: true })).error, '二进制响应不能按文本提取')
  assert.equal(flows.extractValue({ variable: 'b', from: 'status' }, { ok: false, response: null }).error, '没有响应可提取')
})

test('createFlow stores steps, masks secret variables and lists lastRun', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '创建测试',
      description: 'desc',
      steps: [
        {
          requestId: tokenRequest.id,
          variables: [{ key: 'secret', value: 's3cret', secret: true, enabled: true }],
        },
      ],
    },
  })
  assert.equal(created.flow.name, '创建测试')
  assert.equal(created.flow.steps[0].variables[0].value, '***')
  assert.equal(created.flow.steps[0].variables[0].masked, true)

  const listed = flows.listFlows(project.id)
  assert.ok(listed.some((flow) => flow.id === created.flow.id))
  assert.equal(flows.resolveFlow(store.loadStore(), '创建测试', project.id).id, created.flow.id)

  const updated = await flows.updateFlow(created.flow.id, { name: '创建测试改', stopOnFailure: false })
  assert.equal(updated.flow.name, '创建测试改')
  assert.equal(updated.flow.stopOnFailure, false)
  assert.equal(updated.flow.steps.length, 1)

  await assert.rejects(
    flows.updateFlow(created.flow.id, { name: '过期写入', baseRev: created.flow.rev }),
    (err) => err.code === 'flow_rev_conflict' && err.status === 409 && err.details.rev === updated.flow.rev,
  )
  const fresh = await flows.updateFlow(created.flow.id, { name: '创建测试再改', baseRev: updated.flow.rev })
  assert.equal(fresh.flow.name, '创建测试再改')
})

test('runFlow extracts a value and injects it into the next step', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '认证链路',
      steps: [
        {
          requestId: tokenRequest.id,
          extract: [
            { variable: 'token', from: 'json', path: 'token' },
            { variable: 'rid', from: 'header', header: 'x-request-id' },
          ],
        },
        {
          requestId: secureRequest.id,
          assertions: [{ type: 'status', op: 'eq', expected: '200', enabled: true }],
          extract: [{ variable: 'seen', from: 'json', path: 'seen' }],
        },
      ],
    },
  })
  const out = await flows.runFlow({ flowId: created.flow.id, source: 'agent', sessionId: 's1' })
  assert.equal(out.run.status, 'passed')
  assert.equal(out.run.source, 'agent')
  assert.equal(out.run.sessionId, 's1')
  assert.equal(out.run.steps.length, 2)
  assert.equal(out.run.steps[0].ok, true)
  assert.deepEqual(out.run.steps[0].extract.token, { ok: true, value: '***', from: 'json', masked: true })
  assert.equal(out.run.variables.token, '***')
  assert.equal(out.run.steps[1].ok, true)
  assert.equal(out.run.steps[1].status, 200)
  assert.equal(out.run.steps[1].assertions.passed, 1)
  assert.equal(out.run.steps[0].extract.rid.value, 'req-42')
  assert.equal(out.run.steps[1].extract.seen.value, 'abc123')
  assert.deepEqual(seen.secure.at(-1), 'abc123')
  assert.ok(out.run.steps[1].request.headers.length > 0)
  const authHeader = out.run.steps[1].request.headers.find((row) => row.key.toLowerCase() === 'x-auth')
  assert.equal(authHeader.value, '***')
  assert.equal(out.run.steps[1].response.bodyText.includes('abc123'), true)

  const summaries = flows.listFlowRuns(created.flow.id)
  assert.equal(summaries.length, 1)
  assert.equal(summaries[0].stepCount, 2)
  assert.equal(summaries[0].executedSteps, 2)
  assert.equal(summaries[0].passedSteps, 2)
  assert.equal(summaries[0].steps, undefined)
  assert.equal(summaries[0].status, 'passed')

  const detail = flows.getFlowRun(summaries[0].id)
  assert.equal(detail.steps.length, 2)
  assert.equal(detail.variables.token, '***')
  assert.throws(() => flows.getFlowRun('run_missing'), /运行记录不存在/)
})

test('flow extracts sensitive response headers from the raw response', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '敏感头提取',
      steps: [
        { requestId: headerRequest.id, extract: [{ variable: 'token', from: 'header', header: 'x-auth' }] },
        { requestId: secureRequest.id, assertions: [{ type: 'status', op: 'eq', expected: '200', enabled: true }] },
      ],
    },
  })
  const out = await flows.runFlow({ flowId: created.flow.id, source: 'agent', sessionId: 's-header' })
  assert.equal(out.run.status, 'passed')
  assert.equal(out.run.steps[0].extract.token.value, '***')
  assert.equal(out.run.steps[0].extract.token.masked, true)
  assert.equal(out.run.steps[1].status, 200)
  assert.equal(seen.secure.at(-1), 'abc123')
})

test('flow runs mask project custom sensitive response headers', async () => {
  await service.updateProjectSettings(project.id, { sensitiveHeaders: ['x-trace'], captureBodyBytes: 64 })
  const traceRequest = await makeRequest('trace', targetBase + '/trace')
  const created = await flows.createFlow({
    projectRef: project.id,
    input: { name: '自定义敏感头', steps: [{ requestId: traceRequest.id }] },
  })
  const out = await flows.runFlow({ flowId: created.flow.id, source: 'agent', sessionId: 's-trace' })
  assert.equal(out.run.status, 'passed')
  const header = out.run.steps[0].response.headers.find((row) => String(row.key).toLowerCase() === 'x-trace')
  assert.equal(header.value, '***')
  const detail = flows.getFlowRun(out.run.id)
  assert.equal(detail.steps[0].response.headers.find((row) => String(row.key).toLowerCase() === 'x-trace').value, '***')
  assert.equal(JSON.stringify(detail.steps[0].response.headers).includes('trace-secret-42'), false)

  const assertionRequest = (await service.createRequest({
    projectRef: project.id,
    input: {
      name: '自定义敏感断言',
      method: 'GET',
      url: targetBase + '/trace',
      assertions: [{ type: 'header', op: 'eq', header: 'X-Trace', expected: 'trace-secret-42' }],
    },
  })).request
  const asserted = await flows.createFlow({
    projectRef: project.id,
    input: { name: '自定义敏感断言流程', steps: [{ requestId: assertionRequest.id }] },
  })
  const assertedRun = await flows.runFlow({ flowId: asserted.flow.id, source: 'agent', sessionId: 's-trace-assert' })
  assert.equal(assertedRun.run.status, 'passed')
  const assertionRow = assertedRun.run.steps[0].assertions.results.find((row) => row.type === 'header')
  assert.equal(assertionRow.expected, '***')
  assert.equal(JSON.stringify(assertedRun).includes('trace-secret-42'), false)
  const assertedDetail = flows.getFlowRun(assertedRun.run.id)
  assert.equal(assertedDetail.steps[0].assertions.results.find((row) => row.type === 'header').expected, '***')
  assert.equal(JSON.stringify(assertedDetail).includes('trace-secret-42'), false)

  await service.updateProjectSettings(project.id, { sensitiveHeaders: [] })
})

test('flow step assertions restore by id when a duplicate is deleted and appended', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '重复断言流程回写',
      steps: [{
        requestId: tokenRequest.id,
        assertions: [
          { type: 'header', header: 'Authorization', op: 'eq', expected: 'flow-one' },
          { type: 'header', header: 'Authorization', op: 'eq', expected: 'flow-two' },
        ],
      }],
    },
  })
  const step = created.flow.steps[0]
  assert.deepEqual(step.assertions.map((item) => item.expected), ['***', '***'])
  const updated = await flows.updateFlow(created.flow.id, {
    baseRev: created.flow.rev,
    steps: [{
      id: step.id,
      requestId: tokenRequest.id,
      assertions: [
        step.assertions[1],
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'flow-three' },
      ],
    }],
  })
  assert.deepEqual(updated.flow.steps[0].assertions.map((item) => item.expected), ['***', '***'])
  const raw = store.loadStore({ reload: true }).flows.find((item) => item.id === created.flow.id)
  assert.deepEqual(raw.steps[0].assertions.map((item) => item.expected), ['flow-two', 'flow-three'])
})

test('a flow run carries cookies from one step to the next', async () => {
  const before = seen.whoami.length
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: 'Cookie 串联',
      steps: [
        { requestId: cookieLogin.id },
        { requestId: cookieWho.id, assertions: [{ type: 'status', op: 'eq', expected: '200', enabled: true }] },
      ],
    },
  })
  const out = await flows.runFlow({ flowId: created.flow.id })
  assert.equal(out.run.status, 'passed')
  assert.equal(out.run.steps[0].status, 200)
  assert.equal(out.run.steps[1].status, 200)
  assert.equal(seen.whoami.length, before + 1)
  assert.match(seen.whoami.at(-1), /sid=abc123/)
  assert.equal(out.run.steps[1].response.bodyText.includes('"ok":true'), true)
})

test('flow steps retry failed attempts and record the attempt count', async () => {
  const before = retryHits
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '重试',
      steps: [{ requestId: retryRequest.id, retries: 1, retryDelayMs: 10 }],
    },
  })
  const out = await flows.runFlow({ flowId: created.flow.id })
  assert.equal(out.run.status, 'passed')
  assert.equal(out.run.steps[0].status, 200)
  assert.equal(out.run.steps[0].attempts, 2)
  assert.equal(retryHits, before + 2)
})

test('flow steps honor timeoutMs from the step', async () => {
  const slow = await makeRequest('flow timeout', targetBase + '/very-slow')
  const created = await flows.createFlow({
    projectRef: project.id,
    input: { name: '步骤超时', steps: [{ requestId: slow.id, timeoutMs: 1000 }] },
  })
  const out = await flows.runFlow({ flowId: created.flow.id })
  assert.equal(out.run.status, 'failed')
  assert.equal(out.run.steps[0].ok, false)
  assert.equal(out.run.steps[0].error.code, 'timeout')
})

test('required extractors still use defaultValue when extraction fails', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '必填默认值',
      steps: [
        {
          requestId: tokenRequest.id,
          extract: [{ variable: 'token', from: 'json', path: '$.missing', required: true, defaultValue: 'abc123' }],
        },
        { requestId: secureRequest.id, assertions: [{ type: 'status', op: 'eq', expected: '200', enabled: true }] },
      ],
    },
  })
  const out = await flows.runFlow({ flowId: created.flow.id })
  assert.equal(out.run.status, 'passed')
  assert.equal(out.run.steps[0].extract.token.fallback, true)
  assert.equal(out.run.steps[1].status, 200)
  assert.equal(seen.secure.at(-1), 'abc123')
})

test('runFlow fails on assertion and stopOnFailure halts later steps', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '失败停止',
      stopOnFailure: true,
      steps: [
        { requestId: failRequest.id, assertions: [{ type: 'status', op: 'eq', expected: '200', enabled: true }] },
        { requestId: tokenRequest.id },
      ],
    },
  })
  const out = await flows.runFlow({ flowId: created.flow.id })
  assert.equal(out.run.status, 'failed')
  assert.equal(out.run.steps.length, 2)
  assert.equal(out.run.steps[0].ok, false)
  assert.equal(out.run.steps[0].status, 500)
  assert.equal(out.run.steps[0].error.code, 'assertion_failed')
  assert.equal(out.run.steps[1].notRun, true)
  assert.equal(out.run.steps[1].reason, 'stop_on_failure')
  assert.equal(out.run.error.code, 'flow_failed')

  const summary = flows.listFlowRuns(created.flow.id)[0]
  assert.equal(summary.stepCount, 2)
  assert.equal(summary.executedSteps, 1)
  assert.equal(summary.failedSteps, 1)
  assert.equal(summary.notRunSteps, 1)

  const relaxed = await flows.runFlow({ flowId: created.flow.id, stopOnFailure: false })
  assert.equal(relaxed.run.status, 'failed')
  assert.equal(relaxed.run.steps.length, 2)
  assert.equal(relaxed.run.steps[1].ok, true)
})

test('runFlow records cancellation and leaves remaining steps not run', async () => {
  const created = await flows.createFlow({
    projectRef: project.id,
    input: { name: '取消流程', steps: [{ requestId: tokenRequest.id }, { requestId: plainRequest.id }] },
  })
  const controller = new AbortController()
  controller.abort()
  const out = await flows.runFlow({ flowId: created.flow.id, signal: controller.signal })
  assert.equal(out.run.status, 'cancelled')
  assert.equal(out.run.steps.length, 2)
  assert.equal(out.run.steps[0].cancelled, true)
  assert.equal(out.run.steps[0].notRun, false)
  assert.equal(out.run.steps[1].notRun, true)
  assert.equal(out.run.steps[1].reason, 'cancelled')
  const summary = flows.listFlowRuns(created.flow.id)[0]
  assert.equal(summary.cancelledSteps, 1)
  assert.equal(summary.notRunSteps, 1)
  assert.equal(summary.executedSteps, 0)
})

test('runFlow marks an in-flight request cancelled and stops remaining steps', async () => {
  const slowProject = (await service.ensureProjectByCwd(path.join(workspace, 'slow-cancel'))).project
  const slowCreated = await service.createRequest({
    projectRef: slowProject.id,
    input: { name: 'slow', method: 'GET', url: targetBase + '/slow' },
  })
  const slowRequest = slowCreated.request
  for (const stopOnFailure of [true, false]) {
    const created = await flows.createFlow({
      projectRef: slowProject.id,
      input: {
        name: '在途取消 ' + stopOnFailure,
        stopOnFailure,
        steps: [{ requestId: slowRequest.id }, { requestId: tokenRequest.id }],
      },
    })
    const before = slowStarted
    const controller = new AbortController()
    const pending = flows.runFlow({ flowId: created.flow.id, signal: controller.signal })
    const deadline = Date.now() + 3000
    while (slowStarted === before && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(slowStarted, before + 1)
    controller.abort()
    const out = await pending
    assert.equal(out.run.status, 'cancelled')
    assert.equal(out.run.steps.length, 2)
    assert.equal(out.run.steps[0].cancelled, true)
    assert.equal(out.run.steps[0].notRun, false)
    assert.equal(out.run.steps[0].error.code, 'cancelled')
    assert.equal(out.run.steps[0].ms >= 0, true)
    assert.equal(out.run.steps[1].notRun, true)
    assert.equal(out.run.steps[1].reason, 'cancelled')
    const summary = flows.listFlowRuns(created.flow.id)[0]
    assert.equal(summary.cancelledSteps, 1)
    assert.equal(summary.notRunSteps, 1)
    assert.equal(summary.failedSteps, 0)
    assert.equal(summary.executedSteps, 0)
  }
})

test('runFlow reports extract_failed and supports optional fallback', async () => {
  const required = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '必需提取失败',
      steps: [{ requestId: tokenRequest.id, extract: [{ variable: 'nope', from: 'json', path: 'nope' }] }],
    },
  })
  const failed = await flows.runFlow({ flowId: required.flow.id })
  assert.equal(failed.run.status, 'failed')
  assert.equal(failed.run.steps[0].ok, false)
  assert.equal(failed.run.steps[0].error.code, 'extract_failed')
  assert.equal(failed.run.steps[0].extract.nope.ok, false)
  assert.equal(failed.run.steps[0].extract.nope.required, true)

  const optional = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '可选提取兜底',
      steps: [{
        requestId: tokenRequest.id,
        extract: [{ variable: 'nope', from: 'json', path: 'nope', required: false, defaultValue: 'fallback' }],
      }],
    },
  })
  const out = await flows.runFlow({ flowId: optional.flow.id })
  assert.equal(out.run.status, 'passed')
  assert.equal(out.run.variables.nope, 'fallback')
  assert.deepEqual(out.run.steps[0].extract.nope, { ok: true, value: 'fallback', from: 'json', fallback: true })
})

test('runFlow reports request_not_found and disabled steps are skipped', async () => {
  const missing = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '缺失请求',
      steps: [{ requestId: 'r_missing' }],
    },
  })
  const out = await flows.runFlow({ flowId: missing.flow.id })
  assert.equal(out.run.status, 'failed')
  assert.equal(out.run.steps[0].error.code, 'request_not_found')
  assert.equal(out.run.steps[0].requestId, 'r_missing')

  const foreignProject = (await service.ensureProjectByCwd(path.join(workspace, 'foreign-flow'))).project
  const foreignRequest = (await service.createRequest({
    projectRef: foreignProject.id,
    input: { name: 'Foreign request', method: 'GET', url: targetBase + '/token' },
  })).request
  const legacy = await flows.createFlow({ projectRef: project.id, input: { name: '旧跨项目流程', steps: [{ requestId: plainRequest.id }] } })
  await store.mutate((draft) => {
    const flow = draft.flows.find((item) => item.id === legacy.flow.id)
    flow.steps[0].requestId = foreignRequest.id
    return {}
  }, { domains: ['flows'], projectId: project.id })
  const blocked = await flows.runFlow({ flowId: legacy.flow.id })
  assert.equal(blocked.run.status, 'failed')
  assert.equal(blocked.run.steps[0].error.code, 'request_project_mismatch')
  assert.equal(blocked.run.steps[0].status, null)

  const skipped = await flows.createFlow({
    projectRef: project.id,
    input: {
      name: '禁用步骤',
      steps: [
        { requestId: tokenRequest.id, enabled: false },
        { requestId: plainRequest.id, extract: [{ variable: 'word', from: 'body', regex: 'hello (\\w+)' }] },
      ],
    },
  })
  const skippedRun = await flows.runFlow({ flowId: skipped.flow.id })
  assert.equal(skippedRun.run.status, 'passed')
  assert.equal(skippedRun.run.steps[0].skipped, true)
  assert.equal(skippedRun.run.steps[0].ok, true)
  assert.equal(skippedRun.run.steps[1].ok, true)
  assert.equal(skippedRun.run.variables.word, 'world')
  const skippedSummary = flows.listFlowRuns(skipped.flow.id)[0]
  assert.equal(skippedSummary.stepCount, 1)
  assert.equal(skippedSummary.disabledSteps, 1)
  assert.equal(skippedSummary.skippedSteps, 0)
  assert.equal(skippedSummary.executedSteps, 1)
})

test('runFlow resolves flows by name and rejects unknown flow', async () => {
  const created = await flows.createFlow({ projectRef: project.id, input: { name: '按名运行', steps: [{ requestId: plainRequest.id }] } })
  const out = await flows.runFlow({ flowId: created.flow.id })
  assert.equal(out.flow.name, '按名运行')
  await assert.rejects(flows.runFlow({ flowId: 'f_missing' }), /流程不存在/)
})

test('startRun publishes ordered live events and persists the running plan', async () => {
  const created = await flows.createFlow({
    projectRef: liveProject.id,
    input: {
      name: '实时事件',
      steps: [
        { requestId: liveToken.id, delayMs: 300 },
        { requestId: liveToken.id },
      ],
    },
  })
  const events = []
  const unsubscribe = flows.subscribeRunEvents((event) => {
    if (event.flowId === created.flow.id) events.push(event)
  })
  let started = null
  try {
    started = await flows.startRun({ flowId: created.flow.id, source: 'agent', sessionId: 'session-live' })
    const active = flows.listActiveRuns(liveProject.id)
    const running = active.find((run) => run.id === started.runId)
    assert.ok(running)
    assert.equal(running.status, 'running')
    assert.equal(running.steps.length, 2)
    assert.equal(running.steps[0].queued === true || running.steps[0].phase === 'delaying' || running.steps[0].phase === 'sending', true)
    assert.equal(running.steps[1].queued, true)

    const stored = store.loadStore().flowRuns.find((run) => run.id === started.runId)
    assert.equal(stored.status, 'running')
    assert.equal(stored.steps.length, 2)
    assert.equal(stored.steps[0].queued, true)

    const out = await started.done
    assert.equal(out.run.status, 'passed')
    assert.equal(flows.listActiveRuns(liveProject.id).filter((run) => run.flowId === created.flow.id).length, 0)

    const types = events.map((event) => event.type)
    assert.equal(types[0], 'run.start')
    assert.equal(types[1], 'run.step.start')
    assert.ok(types.includes('run.step'))
    assert.equal(types[types.length - 1], 'run.end')
    for (let index = 1; index < events.length; index += 1) {
      assert.equal(events[index].seq, events[index - 1].seq + 1)
    }

    const log = flows.getRunEvents(started.runId, 0)
    assert.equal(log.events.length, events.length)
    assert.equal(log.events[0].type, 'run.start')
    const tail = flows.getRunEvents(started.runId, log.events[0].seq)
    assert.equal(tail.events[0].seq, log.events[0].seq + 1)

    const final = events[events.length - 1]
    assert.equal(final.status, 'passed')
    assert.equal(final.run.steps[0].response.bodyText, '')
    assert.equal(final.run.steps[0].request.bodyText, undefined)
  } finally {
    unsubscribe()
    if (started) {
      try {
        await started.done
      } catch {
        /* the run result was already asserted */
      }
    }
  }
})

test('run events redact secret query values on start, step and end frames', async () => {
  const created = await flows.createFlow({
    projectRef: liveProject.id,
    input: { name: '脱敏事件', steps: [{ requestId: liveSecret.id }] },
  })
  const events = []
  const unsubscribe = flows.subscribeRunEvents((event) => {
    if (event.flowId === created.flow.id) events.push(event)
  })
  let started = null
  try {
    started = await flows.startRun({ flowId: created.flow.id, source: 'agent', sessionId: 'session-secret' })
    await started.done
    const stepStart = events.find((event) => event.type === 'run.step.start')
    const stepEnd = events.find((event) => event.type === 'run.step')
    const runEnd = events.find((event) => event.type === 'run.end')
    assert.ok(stepStart && stepEnd && runEnd)
    for (const event of [stepStart, stepEnd, runEnd]) {
      const text = JSON.stringify(event)
      assert.equal(text.includes('supersecret'), false)
      assert.equal(text.includes('token=***'), true)
    }
    assert.equal(stepStart.step.url.includes('token=***'), true)
    assert.equal(stepEnd.step.request.url.includes('token=***'), true)
    assert.equal(runEnd.run.steps[0].request.url.includes('token=***'), true)
  } finally {
    unsubscribe()
    if (started) {
      try {
        await started.done
      } catch {
        /* the run result was already asserted */
      }
    }
  }
})

test('agent flow runs publish live events without bodies', async () => {
  const created = await flows.createFlow({
    projectRef: liveProject.id,
    input: { name: '实时事件流程', steps: [{ requestId: liveToken.id }] },
  })
  const events = []
  const unsubscribe = live.subscribeLive((event) => {
    if (event.flowId === created.flow.id) events.push(event)
  })
  let started = null
  try {
    started = await flows.startRun({ flowId: created.flow.id, source: 'agent', sessionId: 'session-flow-live' })
    await started.done
    const types = events.map((event) => event.type)
    assert.equal(types[0], 'run.start')
    assert.ok(types.includes('run.step.start'))
    assert.ok(types.includes('run.step'))
    assert.equal(types[types.length - 1], 'run.end')
    for (const event of events) {
      assert.equal(event.runId, started.runId)
      assert.equal(event.projectId, liveProject.id)
      assert.equal(event.sessionId, 'session-flow-live')
      const text = JSON.stringify(event)
      assert.equal(text.includes('abc123'), false)
    }
    assert.equal(events[0].run.source, 'agent')
    assert.equal(events[events.length - 1].run.status, 'passed')
    assert.equal(events[events.length - 1].persisted, true)
  } finally {
    unsubscribe()
    if (started) {
      try {
        await started.done
      } catch {
        /* the run result was already asserted */
      }
    }
  }
})

test('run events drop assertion actual response bodies', async () => {
  const created = await flows.createFlow({
    projectRef: liveProject.id,
    input: { name: '断言正文脱敏', steps: [{ requestId: liveBodySecret.id }] },
  })
  const events = []
  const unsubscribe = flows.subscribeRunEvents((event) => {
    if (event.flowId === created.flow.id) events.push(event)
  })
  let started = null
  try {
    started = await flows.startRun({ flowId: created.flow.id, source: 'agent', sessionId: 'session-body' })
    await started.done
    const stepEnd = events.find((event) => event.type === 'run.step')
    const runEnd = events.find((event) => event.type === 'run.end')
    assert.ok(stepEnd && runEnd)
    for (const event of [stepEnd, runEnd]) {
      assert.equal(JSON.stringify(event).includes('body-secret-123'), false)
    }
    assert.deepEqual(stepEnd.step.assertions.results, [])
    assert.equal(stepEnd.step.assertions.total, 1)
    assert.equal(stepEnd.step.assertions.passed, 0)
    assert.deepEqual(runEnd.run.steps[0].assertions.results, [])
  } finally {
    unsubscribe()
    if (started) {
      try {
        await started.done
      } catch {
        /* the failed assertion is the expected run result */
      }
    }
  }
})

test('startRun rejects a second run for the same flow and cancelRun aborts it', async () => {
  const created = await flows.createFlow({
    projectRef: liveProject.id,
    input: {
      name: '并发取消',
      steps: [{ requestId: liveSlow.id }, { requestId: liveToken.id }],
    },
  })
  const started = await flows.startRun({ flowId: created.flow.id, source: 'panel' })
  await assert.rejects(
    flows.startRun({ flowId: created.flow.id }),
    (error) => error.code === 'run_in_progress' && error.details && error.details.runId === started.runId,
  )
  const before = slowStarted
  await waitFor(() => slowStarted > before)
  const cancelled = flows.cancelRun(started.runId)
  assert.equal(cancelled.status, 'cancelling')
  const out = await started.done
  assert.equal(out.run.status, 'cancelled')
  assert.equal(out.run.steps.length, 2)
  assert.equal(out.run.steps[0].cancelled, true)
  assert.equal(out.run.steps[0].notRun, false)
  assert.equal(out.run.steps[1].notRun, true)
  assert.equal(out.run.steps[1].reason, 'cancelled')
  const log = flows.getRunEvents(started.runId, 0)
  assert.ok(log.events.some((event) => event.type === 'run.cancel'))
  assert.equal(log.events[log.events.length - 1].type, 'run.end')
  assert.equal(log.events[log.events.length - 1].status, 'cancelled')
  assert.equal(flows.listActiveRuns(liveProject.id).filter((run) => run.flowId === created.flow.id).length, 0)
  await assert.rejects(async () => flows.cancelRun(started.runId), (error) => error.code === 'run_not_running')
})

test('live run routes expose active runs and the event log', async () => {
  const created = await call('/flows', {
    method: 'POST',
    body: {
      projectId: liveProject.id,
      name: '路由实时',
      steps: [{ requestId: liveSlow.id }, { requestId: liveToken.id }],
    },
  })
  assert.equal(created.status, 200)
  const flowId = created.json.flow.id
  const started = await call('/flows/' + flowId + '/runs', { method: 'POST', body: { source: 'agent' } })
  assert.equal(started.status, 202)
  assert.equal(started.json.runId.startsWith('run_'), true)
  assert.match(started.json.eventsUrl, /\/runs\/.+\/events$/)

  const active = await call('/runs/active?projectId=' + encodeURIComponent(liveProject.id))
  assert.equal(active.status, 200)
  assert.ok(active.json.runs.some((run) => run.id === started.json.runId))

  const live = await call('/runs/' + started.json.runId)
  assert.equal(live.status, 200)
  assert.equal(live.json.live, true)
  assert.equal(live.json.run.status, 'running')

  const events = await call('/runs/' + started.json.runId + '/events?after=0')
  assert.equal(events.status, 200)
  assert.equal(events.json.events[0].type, 'run.start')
  assert.ok(events.json.lastSeq >= 1)

  const cancelled = await call('/runs/' + started.json.runId + '/cancel', { method: 'POST' })
  assert.equal(cancelled.status, 202)
  assert.equal(cancelled.json.status, 'cancelling')

  let detail = null
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    detail = await call('/runs/' + started.json.runId)
    if (detail.json.run.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(detail.json.run.status, 'cancelled')
  assert.equal(detail.json.live, false)

  const tail = await call('/runs/' + started.json.runId + '/events?after=' + events.json.lastSeq)
  assert.equal(tail.status, 200)
  assert.ok(tail.json.events.some((event) => event.type === 'run.end'))
  await waitFor(() => flows.listActiveRuns(liveProject.id).filter((run) => run.flowId === flowId).length === 0)
})

test('recoverInterruptedRuns marks stale running records interrupted', async () => {
  const staleId = 'run_stale_' + Date.now()
  await store.mutate((draft) => {
    draft.flowRuns.push({
      id: staleId,
      flowId: 'f_stale',
      flowName: 'stale',
      projectId: project.id,
      status: 'running',
      source: 'panel',
      sessionId: '',
      environmentId: null,
      environmentName: '',
      stopOnFailure: true,
      variables: {},
      startedAt: new Date().toISOString(),
      finishedAt: '',
      ms: 0,
      steps: [],
      error: null,
    })
    return {}
  }, { domains: ['flowRuns'] })
  const recovered = await flows.recoverInterruptedRuns()
  assert.ok(recovered >= 1)
  const stale = store.loadStore().flowRuns.find((run) => run.id === staleId)
  assert.equal(stale.status, 'interrupted')
  assert.equal(stale.error.code, 'interrupted')
})

test('flow routes create, list, run, inspect runs and clear them', async () => {
  const created = await call('/flows', {
    method: 'POST',
    body: {
      projectId: project.id,
      name: '路由流程',
      steps: [
        { requestId: tokenRequest.id, extract: [{ variable: 'token', from: 'json', path: 'token' }] },
        { requestId: secureRequest.id },
      ],
    },
  })
  assert.equal(created.status, 200)
  assert.equal(created.json.ok, true)
  const flowId = created.json.flow.id

  const listed = await call('/flows?projectId=' + encodeURIComponent(project.id))
  assert.equal(listed.status, 200)
  assert.ok(listed.json.flows.some((flow) => flow.id === flowId))

  const ran = await call('/flows/' + flowId + '/run', { method: 'POST', body: { source: 'panel' } })
  assert.equal(ran.status, 200)
  assert.equal(ran.json.ok, true)
  assert.equal(ran.json.run.status, 'passed')
  const runId = ran.json.run.id

  const runs = await call('/flows/' + flowId + '/runs?limit=5')
  assert.equal(runs.status, 200)
  assert.equal(runs.json.runs[0].id, runId)

  const detail = await call('/runs/' + runId)
  assert.equal(detail.status, 200)
  assert.equal(detail.json.run.steps.length, 2)
  assert.equal(detail.json.run.steps[1].status, 200)

  const cleared = await call('/flows/' + flowId + '/runs', { method: 'DELETE' })
  assert.equal(cleared.status, 200)
  assert.ok(cleared.json.removed >= 1)

  const gone = await call('/runs/' + runId)
  assert.equal(gone.status, 404)
  assert.equal(gone.json.code, 'run_not_found')

  const patched = await call('/flows/' + flowId, { method: 'PATCH', body: { name: '路由流程改' } })
  assert.equal(patched.status, 200)
  assert.equal(patched.json.flow.name, '路由流程改')

  const deleted = await call('/flows/' + flowId, { method: 'DELETE' })
  assert.equal(deleted.status, 200)
  assert.equal(deleted.json.deleted, true)
})

test('flow routes validate project and flow ids', async () => {
  const missingProject = await call('/flows', { method: 'POST', body: { projectId: 'p_missing', name: 'x', steps: [{ requestId: 'r1' }] } })
  assert.equal(missingProject.status, 404)
  assert.equal(missingProject.json.code, 'project_not_found')

  const missingRun = await call('/flows/f_missing/run', { method: 'POST', body: {} })
  assert.equal(missingRun.status, 404)
  assert.equal(missingRun.json.code, 'flow_not_found')

  const wrongMethod = await call('/flows', { method: 'PATCH' })
  assert.equal(wrongMethod.status, 405)
})

test('assets flow save, list and http_visual_run run a flow by project path', async () => {
  const { apply } = await import('../src/host/index.js')
  const registry = new Map()
  apply({
    get: () => null,
    effect: (fn) => {
      fn()
      return () => {}
    },
    inject: () => {},
    tools: {
      register: (tool) => {
        registry.set(tool.name, tool)
        return () => registry.delete(tool.name)
      },
    },
  })
  const assets = registry.get('http_visual_assets')
  const runTool = registry.get('http_visual_run')
  assert.ok(assets && runTool)

  const exec = { agent: { session: { header: { id: 'sess-flow-tool', cwd: workspace } } } }
  const saved = await assets.execute({
    action: 'save',
    kind: 'flow',
    project: workspace,
    input: {
      name: '工具流程',
      steps: [
        { request: 'token', extract: [{ variable: 'token', from: 'json', path: 'token' }] },
        { request: 'secure' },
      ],
    },
  }, exec)
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.equal(saved.flow.steps.length, 2)
  assert.equal(saved.flow.steps[0].requestId, tokenRequest.id)
  assert.equal(saved.flow.steps[1].requestId, secureRequest.id)

  const listed = await assets.execute({ action: 'list', kind: 'flow', project: workspace }, exec)
  assert.equal(listed.ok, true)
  assert.match(listed.summary, /工具流程/)

  const ran = await runTool.execute({ target: 'flow', ref: saved.flow.id, project: workspace }, exec)
  assert.equal(ran.ok, true)
  assert.equal(ran.run.status, 'passed')
  assert.match(ran.summary, /通过/)

  const missing = await runTool.execute({ target: 'flow', ref: 'x', project: 'no-such-project-xyz' }, exec)
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'project_not_found')
})
