import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { makeTempRoot } from './helpers.mjs'

const root = makeTempRoot('dsh-http-visual-routes-')
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const targetHits = { json: 0, echo: 0 }
const target = http.createServer((req, res) => {
  if (req.url.startsWith('/hop-secret')) {
    res.writeHead(302, { location: '/json?token=redirect-secret' })
    res.end()
    return
  }
  if (req.url.startsWith('/json')) {
    targetHits.json += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, id: 'u1', method: req.method }))
    return
  }
  if (req.url.startsWith('/secret-json')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ token: 'report-body-secret', ok: true }))
    return
  }
  if (req.url.startsWith('/trace')) {
    res.writeHead(200, { 'content-type': 'application/json', 'x-trace': 'trace-secret-42' })
    res.end(JSON.stringify({ privateKey: 'private-body-secret', token: 'trace-token-secret', ok: true }))
    return
  }
  if (req.url.startsWith('/echo')) {
    targetHits.echo += 1
    res.writeHead(201, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ method: req.method }))
    return
  }
  res.writeHead(404)
  res.end()
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetPort = target.address().port
const targetBase = 'http://127.0.0.1:' + targetPort

const { createHandler } = await import('../src/host/routes.js')
const { performSend, listCases, listSuites } = await import('../src/host/service.js')
const { loadStore, mutate } = await import('../src/host/store.js')
const plugin = http.createServer(createHandler({ version: '0.0.0-test' }))
await new Promise((resolve) => plugin.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + plugin.address().port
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
  const res = await fetch(base + ROUTE_PREFIX + pathname, {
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
  return { status: res.status, json, text, headers: res.headers }
}

function rawGet(pathname, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: plugin.address().port,
      path: ROUTE_PREFIX + pathname,
      method: 'GET',
      headers: { host },
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = text === '' ? null : JSON.parse(text)
        } catch {
          json = null
        }
        resolve({ status: res.statusCode, json, text })
      })
    })
    req.on('error', reject)
    req.end()
  })
}

async function finishRun(started) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + started.json.runId)
    if (snapshot.json.run.status !== 'running') return snapshot.json.run
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return null
}

let projectId = ''
let requestId = ''

test('health reports version and store stats', async () => {
  const res = await call('/health')
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.name, 'dsh-http-request-visual')
  assert.equal(res.json.version, '0.0.0-test')
  assert.equal(res.json.clientBuilt, true)
  assert.equal(res.json.store.path, undefined)
})

test('cross-origin requests are rejected', async () => {
  const res = await call('/health', { headers: { origin: 'http://evil.example' } })
  assert.equal(res.status, 403)
  assert.equal(res.json.code, 'cross_origin')
  const site = await call('/health', { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(site.status, 403)
})

test('writes require the plugin header and allowed hosts', async () => {
  const missing = await fetch(base + ROUTE_PREFIX + '/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(missing.status, 403)
  const missingJson = await missing.json()
  assert.equal(missingJson.code, 'write_header_required')

  const wrongHost = await rawGet('/health', 'evil.example')
  assert.equal(wrongHost.status, 403)
  assert.equal(wrongHost.json.code, 'host_not_allowed')
})

test('bootstrap proposes a project for an unknown workspace', async () => {
  const res = await call('/bootstrap?cwd=' + encodeURIComponent(workspace))
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.state.schemaVersion, 6)
  assert.equal(res.json.resolved.project, null)
  assert.equal(res.json.resolved.proposed.willCreate, true)
})

test('projects are created once per workspace path', async () => {
  const first = await call('/projects', { method: 'POST', body: { cwd: workspace } })
  assert.equal(first.status, 200)
  assert.equal(first.json.created, true)
  projectId = first.json.project.id
  assert.ok(projectId.startsWith('p_'))
  const again = await call('/projects', { method: 'POST', body: { cwd: workspace } })
  assert.equal(again.status, 200)
  assert.equal(again.json.created, false)
  assert.equal(again.json.project.id, projectId)
})

test('bootstrap can ensure a workspace project once', async () => {
  const ensureWorkspace = path.join(root, 'ensure-workspace')
  fs.mkdirSync(ensureWorkspace, { recursive: true })
  const first = await call('/bootstrap?cwd=' + encodeURIComponent(ensureWorkspace) + '&ensure=1')
  assert.equal(first.status, 200)
  assert.ok(first.json.resolved.project)
  assert.equal(first.json.ensured.created, true)
  assert.equal(first.json.ensured.project.id, first.json.resolved.project.id)
  const second = await call('/bootstrap?cwd=' + encodeURIComponent(ensureWorkspace) + '&ensure=1')
  assert.equal(second.status, 200)
  assert.equal(second.json.ensured.created, false)
  assert.equal(second.json.ensured.project.id, first.json.ensured.project.id)
  const plain = await call('/bootstrap?cwd=' + encodeURIComponent(ensureWorkspace))
  assert.equal(plain.json.resolved.project.id, first.json.ensured.project.id)
})

test('environment secrets are masked on read', async () => {
  const created = await call('/environments', {
    method: 'POST',
    body: {
      projectId,
      name: 'Secret env',
      variables: [
        { key: 'apiToken', value: 'super-secret', secret: true },
        { key: 'baseUrl', value: 'https://api.example.com', secret: false },
      ],
    },
  })
  assert.equal(created.status, 200)
  const listed = await call('/environments')
  assert.equal(listed.status, 200)
  const environment = listed.json.environments.find((item) => item.id === created.json.environment.id)
  assert.ok(environment)
  const secret = environment.variables.find((item) => item.key === 'apiToken')
  assert.equal(secret.value, '')
  assert.equal(secret.masked, true)
  const plain = environment.variables.find((item) => item.key === 'baseUrl')
  assert.equal(plain.value, 'https://api.example.com')
  assert.equal(plain.masked, undefined)
})

test('requests can be created, listed and renamed', async () => {
  const created = await call('/requests', {
    method: 'POST',
    body: {
      projectId,
      name: 'Smoke get',
      method: 'GET',
      url: targetBase + '/json',
      headers: [{ key: 'Authorization', value: 'Bearer token-value', enabled: true }],
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  assert.equal(created.status, 200)
  requestId = created.json.request.id
  assert.ok(requestId.startsWith('r_'))
  assert.equal(created.json.request.headers[0].value, '***')

  const duplicate = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Smoke get', method: 'GET', url: targetBase + '/json' },
  })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.json.code, 'duplicate_name')
  assert.equal(duplicate.json.details.id, requestId)

  const list = await call('/requests?projectId=' + projectId)
  assert.equal(list.status, 200)
  assert.equal(list.json.requests.length, 1)

  const renamed = await call('/requests/' + requestId, { method: 'PATCH', body: { name: 'Smoke get renamed' } })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.json.request.name, 'Smoke get renamed')

  const stale = await call('/requests/' + requestId, { method: 'PATCH', body: { name: 'stale', baseRev: 0 } })
  assert.equal(stale.status, 409)
  assert.equal(stale.json.code, 'conflict')

  const wrongMethod = await call('/projects', { method: 'PUT', body: {} })
  assert.equal(wrongMethod.status, 405)
  assert.match(String(wrongMethod.headers.get('allow')), /GET/)
})

test('send runs assertions and records history', async () => {
  const before = targetHits.json
  const sent = await call('/send', {
    method: 'POST',
    body: { projectId, requestId, request: { assertions: [{ type: 'status', op: 'eq', expected: '200' }] } },
  })
  assert.equal(sent.status, 200)
  assert.equal(sent.json.ok, true)
  assert.equal(sent.json.result.response.status, 200)
  assert.equal(sent.json.result.assertions.passed, 1)
  assert.ok(sent.json.historyId.startsWith('h_'))
  assert.match(sent.json.callId, /^c_[0-9a-f]{16}$/)
  assert.equal(targetHits.json, before + 1)

  const history = await call('/history?projectId=' + projectId)
  assert.equal(history.status, 200)
  const entry = history.json.history.find((item) => item.id === sent.json.historyId)
  assert.ok(entry)
  assert.equal(entry.source, 'panel')
  assert.equal(entry.callId, sent.json.callId)
  assert.equal(entry.status, 200)
  assert.equal(entry.response.bodyText.includes('"id":"u1"'), true)

  const byWorkspace = await call('/history?project=' + encodeURIComponent(workspace))
  assert.equal(byWorkspace.status, 200)
  assert.ok(byWorkspace.json.history.some((item) => item.id === sent.json.historyId))
})

test('live feed receives agent requests without response bodies', async () => {
  const out = await performSend({ requestId, projectRef: projectId, source: 'agent', sessionId: 'session-live' })
  assert.equal(out.result.response.status, 200)
  const live = await call('/live?projectId=' + projectId)
  assert.equal(live.status, 200)
  assert.equal(live.json.ok, true)
  const start = live.json.events.find((event) => event.kind === 'request' && event.phase === 'start')
  assert.ok(start)
  assert.equal(start.id, requestId)
  assert.equal(start.sessionId, 'session-live')
  assert.match(start.callId, /^c_/)
  assert.equal(start.method, 'GET')
  assert.equal(start.url, targetBase + '/json')
  const end = live.json.events.find((event) => event.kind === 'request' && event.phase === 'end')
  assert.ok(end)
  assert.equal(end.status, 200)
  assert.equal(end.ok, true)
  assert.equal(end.callId, start.callId)
  assert.equal(end.historyId, out.historyId)
  assert.equal(end.persisted, true)
  assert.equal(end.verdict, 'passed')
  assert.equal(typeof end.ms, 'number')
  assert.equal(end.body, undefined)
  assert.equal(end.response, undefined)

  const failed = await performSend({
    projectRef: projectId,
    source: 'agent',
    sessionId: 'session-live',
    request: {
      method: 'GET',
      url: targetBase + '/json',
      assertions: [{ type: 'status', op: 'eq', expected: '500' }],
    },
  })
  assert.equal(failed.result.ok, false)
  assert.equal(failed.result.code, 'assertion_failed')
  assert.equal(failed.result.assertions.passed, 0)
  const failedEnd = (await call('/live?projectId=' + projectId)).json.events
    .filter((event) => event.kind === 'request' && event.phase === 'end')
    .at(-1)
  assert.equal(failedEnd.ok, false)
  assert.equal(failedEnd.code, 'assertion_failed')
  assert.equal(failedEnd.verdict, 'failed')
  assert.equal(failedEnd.persisted, true)
  assert.match(failedEnd.historyId, /^h_/)
  assert.equal(failedEnd.assertions.passed, 0)
  assert.equal(failedEnd.assertions.total, 1)
  assert.equal(failedEnd.error, '断言未通过 (0/1)')

  await performSend({
    projectRef: projectId,
    source: 'agent',
    request: { method: 'GET', url: targetBase + '/json?token=secret&x=1' },
  })
  const redacted = (await call('/live?projectId=' + projectId)).json.events
    .filter((event) => event.kind === 'request' && event.phase === 'start')
    .at(-1)
  assert.equal(redacted.url, targetBase + '/json?token=***&x=1')
  assert.equal(redacted.url.includes('secret'), false)
  const other = await call('/live?projectId=missing-project')
  assert.equal(other.status, 200)
  assert.equal(other.json.events.length, 0)

  const cleared = await call('/live?projectId=' + projectId + '&sessionId=session-live', { method: 'DELETE' })
  assert.equal(cleared.status, 200)
  assert.equal(cleared.json.ok, true)
  assert.ok(cleared.json.cleared >= 2)
  assert.equal(cleared.json.events.length, 0)
  const afterClear = await call('/live?projectId=' + projectId)
  assert.equal(afterClear.json.events.length, 0)
})

test('concurrent sends keep distinct call ids in live events', async () => {
  const [first, second] = await Promise.all([
    performSend({ projectRef: projectId, source: 'agent', sessionId: 's-call', request: { method: 'GET', url: targetBase + '/json' } }),
    performSend({ projectRef: projectId, source: 'agent', sessionId: 's-call', request: { method: 'GET', url: targetBase + '/json' } }),
  ])
  assert.notEqual(first.callId, second.callId)
  const events = (await call('/live?projectId=' + projectId)).json.events.filter((event) => event.kind === 'request')
  for (const out of [first, second]) {
    const start = events.find((event) => event.phase === 'start' && event.callId === out.callId)
    const end = events.find((event) => event.phase === 'end' && event.callId === out.callId)
    assert.ok(start)
    assert.ok(end)
    assert.equal(end.historyId, out.historyId)
  }
})

test('undo refuses a different clear scope', async () => {
  await performSend({ projectRef: projectId, source: 'agent', sessionId: 's-undo-a', request: { method: 'GET', url: targetBase + '/json' } })
  await performSend({ projectRef: projectId, source: 'agent', sessionId: 's-undo-b', request: { method: 'GET', url: targetBase + '/json' } })
  const cleared = await call('/live?projectId=' + projectId + '&sessionId=s-undo-a', { method: 'DELETE' })
  assert.ok(cleared.json.cleared >= 1)
  const wrong = await call('/live/undo?projectId=' + projectId + '&sessionId=s-undo-b', { method: 'POST' })
  assert.equal(wrong.json.restored, 0)
  assert.equal(wrong.json.scopeMismatch, true)
  const right = await call('/live/undo?projectId=' + projectId + '&sessionId=s-undo-a', { method: 'POST' })
  assert.ok(right.json.restored >= 1)
})

test('state returns 304 when the revision is current', async () => {
  const state = await call('/state')
  assert.equal(state.status, 200)
  const current = state.json.revision
  const unchanged = await call('/state?since=' + current)
  assert.equal(unchanged.status, 304)
  assert.equal(unchanged.text, '')
})

test('history promotes into a saved request', async () => {
  const history = await call('/history?projectId=' + projectId)
  const entry = history.json.history[0]
  const promoted = await call('/history/' + entry.id + '/promote', { method: 'POST', body: { name: 'Promoted request' } })
  assert.equal(promoted.status, 200)
  assert.equal(promoted.json.request.name, 'Promoted request')
  const list = await call('/requests?projectId=' + projectId)
  assert.equal(list.json.requests.length, 2)
})

test('curl import and export round-trip', async () => {
  const parsed = await call('/curl', {
    method: 'POST',
    body: { command: "curl -X POST 'https://example.com/api/items' -H 'Content-Type: application/json' -H 'X-Trace: abc' -d '{\"name\":\"demo\"}'" },
  })
  assert.equal(parsed.status, 200)
  assert.equal(parsed.json.ok, true)
  assert.equal(parsed.json.request.method, 'POST')
  assert.match(parsed.json.request.url, /example\.com\/api\/items/)

  const exported = await call('/curl/export', {
    method: 'POST',
    body: { request: parsed.json.request, redact: true },
  })
  assert.equal(exported.status, 200)
  assert.match(exported.json.curl, /^curl/)
  assert.match(exported.json.curl, /example\.com/)

  const bad = await call('/curl', { method: 'POST', body: { command: "curl 'http://unterminated" } })
  assert.equal(bad.status, 400)
})

test('postman collections import into a new collection', async () => {
  const collection = {
    info: {
      name: 'Imported demo',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: [
      {
        name: 'List items',
        request: {
          method: 'GET',
          header: [{ key: 'Accept', value: 'application/json' }],
          url: { raw: targetBase + '/json', protocol: 'http', host: ['127', '0', '0', '1'], port: String(targetPort), path: ['json'] },
        },
      },
    ],
    variable: [{ key: 'baseUrl', value: targetBase }],
  }
  const res = await call('/import/postman', { method: 'POST', body: { projectId, collection } })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.collection.name, 'Imported demo')
  assert.equal(res.json.imported, 1)
  assert.ok(res.json.environment)
  const requests = await call('/requests?projectId=' + projectId)
  const imported = requests.json.requests.find((item) => item.name === 'List items')
  assert.ok(imported)
  assert.equal(imported.headers[0].value, 'application/json')
})

test('sse stream pushes the initial state', async () => {
  const controller = new AbortController()
  const res = await fetch(base + ROUTE_PREFIX + '/events', { signal: controller.signal })
  assert.equal(res.status, 200)
  const reader = res.body.getReader()
  try {
    const first = await Promise.race([
      reader.read(),
      new Promise((resolve) => setTimeout(() => resolve({ value: null }), 3000)),
    ])
    const text = first && first.value ? Buffer.from(first.value).toString('utf8') : ''
    assert.match(text, /event: state/)
    assert.match(text, /revision/)
  } finally {
    controller.abort()
  }
})

test('sse resyncs when the client is behind', async () => {
  const controller = new AbortController()
  const res = await fetch(base + ROUTE_PREFIX + '/events', {
    signal: controller.signal,
    headers: { 'last-event-id': '1' },
  })
  assert.equal(res.status, 200)
  const reader = res.body.getReader()
  try {
    const first = await Promise.race([
      reader.read(),
      new Promise((resolve) => setTimeout(() => resolve({ value: null }), 3000)),
    ])
    const text = first && first.value ? Buffer.from(first.value).toString('utf8') : ''
    assert.match(text, /event: resync/)
    assert.match(text, /lastEventId/)
    assert.match(text, /"reason":"(gap|reconnect)"/)
  } finally {
    controller.abort()
  }
})

test('deleting a space cascades flows, runs and history', async () => {
  const cascadeWorkspace = path.join(root, 'cascade-workspace')
  fs.mkdirSync(cascadeWorkspace, { recursive: true })
  const created = await call('/projects', { method: 'POST', body: { cwd: cascadeWorkspace } })
  const cascadeId = created.json.project.id

  const request = await call('/requests', {
    method: 'POST',
    body: { projectId: cascadeId, name: 'Cascade request', method: 'GET', url: targetBase + '/json' },
  })
  const cascadeRequestId = request.json.request.id
  const flow = await call('/flows', {
    method: 'POST',
    body: { projectId: cascadeId, name: 'Cascade flow', steps: [{ requestId: cascadeRequestId }] },
  })
  assert.equal(flow.status, 200)
  const ran = await call('/flows/' + flow.json.flow.id + '/run', { method: 'POST', body: {} })
  assert.equal(ran.status, 200)
  const sent = await call('/send', { method: 'POST', body: { projectId: cascadeId, requestId: cascadeRequestId } })
  assert.equal(sent.status, 200)
  const before = await call('/state')
  assert.ok(before.json.state.flows.some((item) => item.projectId === cascadeId))
  assert.ok(before.json.state.flowRuns.some((item) => item.projectId === cascadeId))
  assert.ok(before.json.state.history.some((item) => item.projectId === cascadeId))

  const deleted = await call('/projects/' + cascadeId + '?confirm=1', { method: 'DELETE' })
  assert.equal(deleted.status, 200)

  const after = await call('/state')
  assert.equal(after.json.state.projects.some((item) => item.id === cascadeId), false)
  assert.equal(after.json.state.requests.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.flows.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.flowRuns.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.history.some((item) => item.projectId === cascadeId), false)
})

test('deleting a request used by a flow is rejected', async () => {
  const inUseWorkspace = path.join(root, 'in-use-workspace')
  fs.mkdirSync(inUseWorkspace, { recursive: true })
  const created = await call('/projects', { method: 'POST', body: { cwd: inUseWorkspace } })
  const project = created.json.project.id
  const request = await call('/requests', {
    method: 'POST',
    body: { projectId: project, name: 'Flow-only request', method: 'GET', url: targetBase + '/json' },
  })
  const requestId = request.json.request.id
  const flow = await call('/flows', {
    method: 'POST',
    body: { projectId: project, name: 'Flow guard', steps: [{ requestId }] },
  })
  const blocked = await call('/requests/' + requestId, { method: 'DELETE' })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.json.code, 'request_in_use')
  assert.equal(blocked.json.details.flows[0].id, flow.json.flow.id)
  const removed = await call('/flows/' + flow.json.flow.id, { method: 'DELETE' })
  assert.equal(removed.status, 200)
  const free = await call('/requests/' + requestId, { method: 'DELETE' })
  assert.equal(free.status, 200)
})

test('history filters by session, call id and outcome', async () => {
  const passed = await performSend({
    projectRef: projectId,
    source: 'agent',
    sessionId: 's-hist-a',
    request: { method: 'GET', url: targetBase + '/json', assertions: [{ type: 'status', op: 'eq', expected: '200' }] },
  })
  const failed = await performSend({
    projectRef: projectId,
    source: 'agent',
    sessionId: 's-hist-a',
    request: { method: 'GET', url: targetBase + '/json', assertions: [{ type: 'status', op: 'eq', expected: '500' }] },
  })
  await performSend({
    projectRef: projectId,
    source: 'agent',
    sessionId: 's-hist-b',
    request: { method: 'GET', url: targetBase + '/json' },
  })

  const bySession = await call('/history?projectId=' + projectId + '&sessionId=s-hist-a&limit=10')
  assert.equal(bySession.status, 200)
  assert.ok(bySession.json.total >= 2)
  assert.equal(bySession.json.history.every((entry) => entry.sessionId === 's-hist-a'), true)

  const byCall = await call('/history?projectId=' + projectId + '&callId=' + passed.callId)
  assert.equal(byCall.status, 200)
  assert.equal(byCall.json.history.length, 1)
  assert.equal(byCall.json.history[0].id, passed.historyId)
  assert.equal(byCall.json.history[0].verdict, 'passed')

  const failures = await call('/history?projectId=' + projectId + '&sessionId=s-hist-a&ok=false')
  assert.equal(failures.status, 200)
  assert.ok(failures.json.history.some((entry) => entry.id === failed.historyId))
  assert.equal(failures.json.history.every((entry) => entry.ok === false), true)

  const byQuery = await call('/history?projectId=' + projectId + '&q=SMOKE')
  assert.equal(byQuery.status, 200)
  assert.ok(byQuery.json.history.length >= 1)
  assert.equal(byQuery.json.history.every((entry) => JSON.stringify(entry.request).toLowerCase().includes('smoke') || String(entry.id).toLowerCase().includes('smoke')), true)
  const noMatch = await call('/history?projectId=' + projectId + '&q=no-such-history-text')
  assert.equal(noMatch.status, 200)
  assert.equal(noMatch.json.history.length, 0)

  const badOk = await call('/history?ok=maybe')
  assert.equal(badOk.status, 400)
  assert.equal(badOk.json.code, 'invalid_ok')
  const badSince = await call('/history?since=not-a-date')
  assert.equal(badSince.status, 400)
  assert.equal(badSince.json.code, 'invalid_since')
})

test('history replay reuses saved requests and falls back to snapshots', async () => {
  const sent = await call('/send', { method: 'POST', body: { projectId, requestId } })
  assert.equal(sent.status, 200)
  const before = targetHits.json
  const replayed = await call('/history/' + sent.json.historyId + '/replay', { method: 'POST', body: { sessionId: 's-replay' } })
  assert.equal(replayed.status, 200)
  assert.equal(replayed.json.ok, true)
  assert.equal(replayed.json.replay.from, 'request')
  assert.equal(replayed.json.replay.snapshot, false)
  assert.equal(replayed.json.replay.sourceHistoryId, sent.json.historyId)
  assert.notEqual(replayed.json.historyId, sent.json.historyId)
  assert.equal(targetHits.json, before + 1)

  const snapshotSend = await call('/send', { method: 'POST', body: { projectId, request: { method: 'GET', url: targetBase + '/json?snapshot=1' } } })
  assert.equal(snapshotSend.status, 200)
  const beforeSnapshot = targetHits.json
  const snapshot = await call('/history/' + snapshotSend.json.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(snapshot.status, 200)
  assert.equal(snapshot.json.replay.from, 'snapshot')
  assert.equal(snapshot.json.replay.snapshot, true)
  assert.equal(targetHits.json, beforeSnapshot + 1)

  const env = await call('/environments', {
    method: 'POST',
    body: {
      projectId,
      name: 'Replay secret env',
      variables: [{ key: 'replayToken', value: 'replay-secret', secret: true }],
    },
  })
  assert.equal(env.status, 200)
  const maskedSend = await call('/send', {
    method: 'POST',
    body: {
      projectId,
      environment: env.json.environment.id,
      request: {
        method: 'GET',
        url: targetBase + '/json?t={{replayToken}}&masked=1',
        headers: [{ key: 'x-auth', value: 'replay-secret' }],
      },
    },
  })
  assert.equal(maskedSend.status, 200)
  const beforeMasked = targetHits.json
  const masked = await call('/history/' + maskedSend.json.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(masked.status, 409)
  assert.equal(masked.json.code, 'replay_needs_saved_request')
  assert.equal(targetHits.json, beforeMasked)

  const tracedEnv = await call('/environments', {
    method: 'POST',
    body: { projectId, name: 'Trace env', variables: [{ key: 'traceBase', value: targetBase }] },
  })
  const tracedRequest = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Traced request', method: 'GET', url: '{{traceBase}}/json?traced=1' },
  })
  const tracedSend = await call('/send', {
    method: 'POST',
    body: { projectId, requestId: tracedRequest.json.request.id, environment: tracedEnv.json.environment.id },
  })
  assert.equal(tracedSend.status, 200)
  const tracedEntry = await call('/history?projectId=' + projectId + '&callId=' + tracedSend.json.callId)
  assert.equal(tracedEntry.json.history[0].environment.id, tracedEnv.json.environment.id)
  assert.equal(tracedEntry.json.history[0].variables.traceBase, targetBase)
  assert.equal(tracedEntry.json.history[0].masked, false)
  const patched = await call('/environments/' + tracedEnv.json.environment.id, { method: 'PATCH', body: { name: 'Trace env v2' } })
  assert.equal(patched.status, 200)
  assert.equal(patched.json.environment.rev, 2)
  const changed = await call('/history/' + tracedSend.json.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(changed.status, 200)
  assert.equal(changed.json.replay.from, 'request')
  assert.equal(changed.json.replay.environmentChanged, true)

  const goneEnv = await call('/environments', {
    method: 'POST',
    body: { projectId, name: 'Gone env', variables: [{ key: 'goneBase', value: targetBase }] },
  })
  const goneRequest = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Gone request', method: 'GET', url: '{{goneBase}}/json?gone=1' },
  })
  const goneSend = await call('/send', {
    method: 'POST',
    body: { projectId, requestId: goneRequest.json.request.id, environment: goneEnv.json.environment.id },
  })
  await call('/environments/' + goneEnv.json.environment.id, { method: 'DELETE' })
  const gone = await call('/history/' + goneSend.json.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(gone.status, 409)
  assert.equal(gone.json.code, 'replay_environment_missing')

  const secretEnv = await call('/environments', {
    method: 'POST',
    body: { projectId, name: 'Secret base env', variables: [{ key: 'secretBase', value: targetBase, secret: true }] },
  })
  const secretRequest = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Secret base request', method: 'GET', url: '{{secretBase}}/json?secret=1' },
  })
  const secretSend = await call('/send', {
    method: 'POST',
    body: { projectId, requestId: secretRequest.json.request.id, environment: secretEnv.json.environment.id },
  })
  assert.equal(secretSend.status, 200)
  const secretEntry = await call('/history?projectId=' + projectId + '&callId=' + secretSend.json.callId)
  assert.equal(secretEntry.json.history[0].masked, true)
  assert.ok(secretEntry.json.history[0].secretKeys.includes('secretBase'))
  await call('/environments/' + secretEnv.json.environment.id, { method: 'PATCH', body: { name: 'Secret base env v2' } })
  const secretChanged = await call('/history/' + secretSend.json.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(secretChanged.status, 409)
  assert.equal(secretChanged.json.code, 'replay_environment_changed')
  const confirmed = await call('/history/' + secretSend.json.historyId + '/replay', { method: 'POST', body: { confirm: true } })
  assert.equal(confirmed.status, 200)
  assert.equal(confirmed.json.replay.environmentChanged, true)

  const literalEnv = await call('/environments', {
    method: 'POST',
    body: { projectId, name: 'Literal env', variables: [{ key: 'literalToken', value: 'abc123', secret: true }] },
  })
  const literalSend = await call('/send', {
    method: 'POST',
    body: {
      projectId,
      environment: literalEnv.json.environment.id,
      request: {
        name: 'Literal secret',
        method: 'GET',
        url: targetBase + '/json?secret={{literalToken}}',
        headers: [{ key: 'x-test', value: 'abc123' }],
        assertions: [{ type: 'status', op: 'eq', expected: '200' }],
      },
    },
  })
  assert.equal(literalSend.status, 200)
  const literalEntry = await call('/history?projectId=' + projectId + '&callId=' + literalSend.json.callId)
  assert.equal(literalEntry.json.history[0].masked, true)
  assert.ok(literalEntry.json.history[0].request.headers.some((row) => row.value.includes('***')))
  const literalPromote = await call('/history/' + literalSend.json.historyId + '/promote', { method: 'POST', body: { name: 'literal' } })
  assert.equal(literalPromote.status, 409)
  assert.equal(literalPromote.json.code, 'promote_masked_snapshot')

  const legacySent = await performSend({
    projectRef: projectId,
    source: 'panel',
    request: {
      name: 'Legacy masked',
      method: 'GET',
      url: targetBase + '/json',
      headers: [{ key: 'Authorization', value: 'Bearer live-value' }],
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  await mutate((draft) => {
    const entry = draft.history.find((item) => item.id === legacySent.historyId)
    entry.masked = undefined
    entry.request.headers = [{ key: 'Authorization', value: '***', enabled: true }]
  }, { domains: ['history'], projectId })
  const legacyList = await call('/history?projectId=' + projectId + '&callId=' + legacySent.callId)
  assert.equal(legacyList.json.history[0].masked, true)
  const legacyPromote = await call('/history/' + legacySent.historyId + '/promote', { method: 'POST', body: { name: 'legacy' } })
  assert.equal(legacyPromote.status, 409)
  assert.equal(legacyPromote.json.code, 'promote_masked_snapshot')

  const literalOnly = await performSend({
    projectRef: projectId,
    source: 'panel',
    request: {
      name: 'Literal only',
      method: 'GET',
      url: targetBase + '/json?token=plain-query&page=2',
      headers: [{ key: 'Authorization', value: 'Bearer plain-header', enabled: true }],
      params: [{ key: 'api_key', value: 'plain-param', enabled: true }],
      auth: { type: 'bearer', token: 'plain-auth-token' },
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  const rawEntry = loadStore({ reload: true }).history.find((item) => item.id === literalOnly.historyId)
  assert.equal(rawEntry.masked, true)
  assert.equal(rawEntry.request.headers.find((row) => row.key === 'Authorization').value, '***')
  assert.match(rawEntry.url, /token=\*\*\*/)
  assert.equal(rawEntry.url.includes('plain-query'), false)
  assert.match(rawEntry.request.url, /token=\*\*\*/)
  assert.match(rawEntry.request.url, /page=2/)
  assert.equal(rawEntry.request.params.find((row) => row.key === 'api_key').value, '***')
  assert.equal(rawEntry.request.auth.token, '***')
  const literalReplay = await call('/history/' + literalOnly.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(literalReplay.status, 409)
  assert.equal(literalReplay.json.code, 'replay_needs_saved_request')

  const missing = await call('/history/h_missing/replay', { method: 'POST', body: {} })
  assert.equal(missing.status, 404)
  assert.equal(missing.json.code, 'history_not_found')
})

test('evidence export scopes calls and masks secrets', async () => {
  const sent = await performSend({
    projectRef: projectId,
    source: 'agent',
    sessionId: 's-evidence',
    request: {
      method: 'GET',
      url: targetBase + '/json?token=secret-value&page=2',
      headers: [{ key: 'Authorization', value: 'Bearer private-token', enabled: true }],
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  const res = await call('/evidence?projectId=' + projectId + '&sessionId=s-evidence')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.json.version, 1)
  assert.ok(res.json.counts.history >= 1)
  assert.equal(res.json.sessionId, 's-evidence')
  assert.equal(res.json.history.every((entry) => entry.sessionId === 's-evidence'), true)
  const entry = res.json.history.find((item) => item.id === sent.historyId)
  assert.ok(entry)
  assert.match(entry.url, /token=\*\*\*/)
  assert.equal(entry.url.includes('secret-value'), false)
  const auth = entry.request.headers.find((header) => header.key === 'Authorization')
  assert.equal(auth.value, '***')
  assert.equal(entry.request.headers.some((header) => String(header.value).includes('private-token')), false)
  assert.equal(Array.isArray(res.json.runs), true)
})

test('session report renders evidence and workspace export is deterministic', async () => {
  const md = await call('/evidence/report?projectId=' + projectId + '&format=md')
  assert.equal(md.status, 200)
  assert.match(md.headers.get('content-type'), /text\/markdown/)
  assert.match(md.headers.get('content-disposition'), /attachment; filename="api-console-evidence-/)
  assert.match(md.text, /# 接口证据报告/)
  assert.match(md.text, /## 最近请求证据/)
  const html = await call('/evidence/report?projectId=' + projectId + '&format=html')
  assert.match(html.headers.get('content-type'), /text\/html/)
  assert.match(html.text, /^<!doctype html>/)
  assert.match(html.text, /接口证据报告/)

  const env = await call('/environments', {
    method: 'POST',
    body: { projectId, name: 'Export env', variables: [{ key: 'exportToken', value: 'super-secret-value', secret: true }] },
  })
  assert.equal(env.status, 200)

  const first = await call('/workspace/export?projectId=' + projectId)
  assert.equal(first.status, 200)
  assert.match(first.headers.get('content-disposition'), /attachment; filename="workspace-/)
  const second = await call('/workspace/export?projectId=' + projectId)
  assert.equal(second.text, first.text)
  const pack = JSON.parse(first.text)
  assert.equal(pack.format, 'dsh-http-visual-workspace')
  assert.equal(pack.formatVersion, 2)
  assert.equal(pack.project.id, projectId)
  assert.match(pack.digest, /^[0-9a-f]{64}$/)
  assert.equal(pack.digest, JSON.parse(second.text).digest)
  assert.ok(pack.requests.length >= 1)
  assert.equal(pack.requests.some((item) => item.createdAt !== undefined), false)
  assert.equal(pack.environments.some((item) => item.createdAt !== undefined), false)
  assert.equal(first.text.includes('super-secret-value'), false)
  const exported = pack.requests.find((item) => item.id === requestId)
  assert.ok(exported)
  const auth = exported.headers.find((header) => header.key === 'Authorization')
  assert.equal(auth.value, '***')
  assert.equal(pack.environments.some((item) => item.variables.some((row) => row.secret === true && row.value === '')), true)
  const ids = pack.requests.map((item) => item.id)
  assert.deepEqual(ids, ids.slice().sort())

  const missingProject = await call('/workspace/export')
  assert.equal(missingProject.status, 400)
  assert.equal(missingProject.json.code, 'project_required')
})

test('send route forwards dryRun and idempotency keys', async () => {
  const before = await call('/history?projectId=' + projectId + '&limit=1')
  const dry = await call('/send', {
    method: 'POST',
    body: { projectId, dryRun: true, request: { method: 'GET', url: targetBase + '/json?token=dry-secret' } },
  })
  assert.equal(dry.status, 200)
  assert.equal(dry.json.dryRun, true)
  assert.match(dry.json.result.request.url, /token=\*\*\*/)
  assert.doesNotMatch(dry.json.result.request.url, /dry-secret/)
  assert.equal(dry.json.historyId, null)
  assert.equal(dry.json.result.response, null)
  const afterDry = await call('/history?projectId=' + projectId + '&limit=1')
  assert.equal(afterDry.json.total, before.json.total)

  const first = await call('/send', {
    method: 'POST',
    body: { projectId, idempotencyKey: 'route-idem-1', request: { method: 'GET', url: targetBase + '/json?idem=route' } },
  })
  const second = await call('/send', {
    method: 'POST',
    body: { projectId, idempotencyKey: 'route-idem-1', request: { method: 'GET', url: targetBase + '/json?idem=route' } },
  })
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  assert.equal(second.json.idempotent, true)
  assert.equal(second.json.historyId, first.json.historyId)

  const failFirst = await call('/send', {
    method: 'POST',
    body: {
      projectId,
      idempotencyKey: 'route-idem-fail',
      request: { method: 'POST', url: targetBase + '/missing?token=fail-secret', body: { type: 'json', raw: '{"password":"fail-body"}' } },
    },
  })
  assert.equal(failFirst.status, 200)
  assert.equal(failFirst.json.ok, false)
  const failSecond = await call('/send', {
    method: 'POST',
    body: {
      projectId,
      idempotencyKey: 'route-idem-fail',
      request: { method: 'POST', url: targetBase + '/missing?token=fail-secret', body: { type: 'json', raw: '{"password":"fail-body"}' } },
    },
  })
  assert.equal(failSecond.json.idempotent, true)
  assert.match(failSecond.json.result.failure.url, /token=\*\*\*/)
  assert.equal(JSON.stringify(failSecond.json).includes('fail-secret'), false)
  assert.equal(JSON.stringify(failSecond.json).includes('fail-body'), false)

  const patched = await call('/projects/' + projectId, {
    method: 'PATCH',
    body: { settings: { captureBodyBytes: 8192, sensitiveHeaders: ['X-Trace'], retention: { historyDays: 7, maxHistory: 100 } } },
  })
  assert.equal(patched.status, 200)
  assert.equal(patched.json.project.settings.captureBodyBytes, 8192)
  assert.deepEqual(patched.json.project.settings.sensitiveHeaders, ['x-trace'])
  assert.equal(patched.json.project.settings.retention.maxHistory, 100)

  const environment = await call('/environments', {
    method: 'POST',
    body: { projectId, name: 'Idem env', variables: [{ key: 'token', value: 'one', secret: true }] },
  })
  const environmentId = environment.json.environment.id
  await call('/environments/' + environmentId + '/activate', { method: 'POST', body: { projectId } })
  const firstEnvSend = await call('/send', {
    method: 'POST',
    body: { projectId, idempotencyKey: 'route-env-idem', request: { method: 'GET', url: targetBase + '/json?envidem=1' } },
  })
  assert.equal(firstEnvSend.status, 200)
  const rotated = await call('/environments/' + environmentId, {
    method: 'PATCH',
    body: { variables: [{ key: 'token', value: 'two', secret: true }] },
  })
  assert.equal(rotated.status, 200)
  const secondEnvSend = await call('/send', {
    method: 'POST',
    body: { projectId, idempotencyKey: 'route-env-idem', request: { method: 'GET', url: targetBase + '/json?envidem=1' } },
  })
  assert.equal(secondEnvSend.status, 409)
  assert.equal(secondEnvSend.json.code, 'idempotency_conflict')
})

test('workspace export redacts bodies and project deletion cascades assets', async () => {
  const leaky = await call('/requests', {
    method: 'POST',
    body: {
      projectId,
      name: 'Leaky body',
      method: 'POST',
      url: targetBase + '/echo',
      body: {
        type: 'json',
        raw: JSON.stringify({
          password: 'body-pass',
          token: 'body-token',
          ok: 1,
          message: 'Bearer bearer-body-secret',
          privateKey: 'pk-live-body-42',
          signingKey: 'sk-live-body-42',
          xml: '<password>xml-body-secret</password>',
          xmlAttr: '<password type="text" value="xml-attr-value-secret">xml-attributed-secret</password>',
          xmlNested: '<root><password>xml-nested-secret</password></root>',
          xmlCdata: '<password><![CDATA[xml-cdata-secret]]></password>',
          xmlSelfClosing: '<password value="xml-self-secret"/>',
          tokens: ['tok-live-array-secret'],
          nested: { privateKey: { value: 'nested-object-secret' } },
          short: 'tok-3',
          note: '{{sk-live}}',
        }),
      },
      assertions: [{ type: 'json', path: '$.token', op: 'eq', expected: 'tok-live-abc' }],
    },
  })
  assert.equal(leaky.status, 200)
  const binary = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Binary body', method: 'POST', url: targetBase + '/echo', body: { type: 'binary', binaryBase64: 'c2VjcmV0' } },
  })
  assert.equal(binary.status, 200)
  const webhook = await call('/requests', {
    method: 'POST',
    body: {
      projectId,
      name: 'Webhook path',
      method: 'POST',
      url: 'https://hooks.slack.com/services/' + 'T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX',
    },
  })
  assert.equal(webhook.status, 200)
  const botPath = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Bot path', method: 'GET', url: targetBase + '/bot123456:route-secret/send' },
  })
  assert.equal(botPath.status, 200)
  const normalPath = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Normal path', method: 'GET', url: targetBase + '/services/healthcheck' },
  })
  assert.equal(normalPath.status, 200)
  const normalId = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Normal resource id', method: 'GET', url: targetBase + '/v1/projects/01H8X9Y2Z3ABCDEF' },
  })
  assert.equal(normalId.status, 200)
  const credentialUrl = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Credential URL', method: 'GET', url: 'https://user:pass@example.com/path#access_token=secret' },
  })
  assert.equal(credentialUrl.status, 200)
  const paramRequest = await call('/requests', {
    method: 'POST',
    body: {
      projectId,
      name: 'Sensitive params',
      method: 'GET',
      url: targetBase + '/json',
      params: [{ key: 'api_key', value: 'param-secret' }, { key: 'page', value: '2' }],
    },
  })
  assert.equal(paramRequest.status, 200)
  assert.equal(paramRequest.json.request.params[0].value, '***')
  assert.equal(paramRequest.json.request.params[1].value, '2')
  const listedParams = await call('/requests?projectId=' + projectId)
  const listedParam = listedParams.json.requests.find((item) => item.id === paramRequest.json.request.id)
  assert.equal(listedParam.params[0].value, '***')

  const exported = await call('/workspace/export?projectId=' + projectId)
  const pack = JSON.parse(exported.text)
  assert.equal(pack.project.path, undefined)
  const body = pack.requests.find((item) => item.id === leaky.json.request.id)
  assert.equal(body.body.bodyRedacted, true)
  assert.equal(body.body.raw.includes('body-pass'), false)
  assert.equal(body.body.raw.includes('body-token'), false)
  assert.equal(body.body.raw.includes('bearer-body-secret'), false)
  assert.equal(body.body.raw.includes('pk-live-body-42'), false)
  assert.equal(body.body.raw.includes('sk-live-body-42'), false)
  assert.equal(body.body.raw.includes('xml-body-secret'), false)
  assert.equal(body.body.raw.includes('xml-attributed-secret'), false)
  assert.equal(body.body.raw.includes('xml-nested-secret'), false)
  assert.equal(body.body.raw.includes('xml-cdata-secret'), false)
  assert.equal(body.body.raw.includes('xml-attr-value-secret'), false)
  assert.equal(body.body.raw.includes('xml-self-secret'), false)
  assert.equal(body.body.raw.includes('tok-live-array-secret'), false)
  assert.equal(body.body.raw.includes('nested-object-secret'), false)
  assert.equal(body.body.raw.includes('tok-3'), false)
  assert.equal(body.body.raw.includes('{{sk-live}}'), true)
  assert.match(body.body.raw, /\*\*\*/)
  assert.equal(body.assertions[0].expected, '***')
  const binaryOut = pack.requests.find((item) => item.id === binary.json.request.id)
  assert.equal(binaryOut.body.binaryBase64, '')
  assert.equal(binaryOut.body.binaryOmitted, true)
  const webhookOut = pack.requests.find((item) => item.id === webhook.json.request.id)
  assert.equal(webhookOut.url.includes('XXXX'), false)
  assert.match(webhookOut.url, /\/services\/\*\*\*\/\*\*\*\/\*\*\*/)
  const botOut = pack.requests.find((item) => item.id === botPath.json.request.id)
  assert.equal(botOut.url.includes('route-secret'), false)
  assert.match(botOut.url, /bot\*\*\*\//)
  const normalOut = pack.requests.find((item) => item.id === normalPath.json.request.id)
  assert.equal(normalOut.url, targetBase + '/services/healthcheck')
  const normalIdOut = pack.requests.find((item) => item.id === normalId.json.request.id)
  assert.equal(normalIdOut.url, targetBase + '/v1/projects/01H8X9Y2Z3ABCDEF')
  const credentialOut = pack.requests.find((item) => item.id === credentialUrl.json.request.id)
  assert.equal(credentialOut.url.includes('user:pass'), false)
  assert.equal(credentialOut.url.includes('secret'), false)
  assert.match(credentialOut.url, /\*\*\*:\*\*\*@example\.com\/path#access_token=\*\*\*/)
  const paramOut = pack.requests.find((item) => item.id === paramRequest.json.request.id)
  assert.equal(paramOut.params[0].value, '***')
  assert.equal(paramOut.params[1].value, '2')

  await performSend({
    projectRef: projectId,
    source: 'agent',
    request: {
      method: 'GET',
      url: targetBase + '/secret-json',
      assertions: [{ type: 'json', path: '$.token', op: 'eq', expected: 'expected-token' }],
    },
  })
  await call('/projects/' + projectId, {
    method: 'PATCH',
    body: { settings: { sensitiveHeaders: ['x-trace'] } },
  })
  await performSend({
    projectRef: projectId,
    source: 'agent',
    request: {
      method: 'GET',
      url: targetBase + '/trace',
      assertions: [
        { type: 'json', path: '$.privateKey', op: 'eq', expected: 'expected-private' },
        { type: 'header', header: 'x-trace', op: 'eq', expected: 'trace-secret-42' },
      ],
    },
  })
  const botSend = await call('/send', {
    method: 'POST',
    body: { projectId, request: { method: 'GET', url: targetBase + '/bot123456:state-secret/send?x-trace=state-query-secret' } },
  })
  assert.equal(botSend.status, 200)
  const variableSend = await call('/send', {
    method: 'POST',
    body: {
      projectId,
      request: {
        method: 'GET',
        url: targetBase + '/json',
        params: [{ key: 'api_key', value: 'history-param-secret' }],
        variables: [{ key: 'apiKey', value: 'SUPERSECRET', secret: true }],
      },
    },
  })
  assert.equal(variableSend.status, 200)
  const unfollowed = await call('/send', {
    method: 'POST',
    body: { projectId, followRedirects: false, request: { method: 'GET', url: targetBase + '/hop-secret' } },
  })
  assert.equal(unfollowed.status, 200)
  const locationHeader = unfollowed.json.result.response.headers.find((row) => String(row.key).toLowerCase() === 'location')
  assert.match(locationHeader.value, /token=\*\*\*/)
  assert.equal(JSON.stringify(unfollowed.json.result.response.headers).includes('redirect-secret'), false)
  const state = await call('/state')
  const stateEntry = state.json.state.history.find((item) => item.id === botSend.json.historyId)
  assert.equal(stateEntry.request.url.includes('state-secret'), false)
  assert.equal(stateEntry.request.url.includes('state-query-secret'), false)
  assert.equal(stateEntry.url.includes('state-query-secret'), false)
  assert.match(stateEntry.request.url, /bot\*\*\*\//)
  assert.equal(stateEntry.masked, true)
  const replayMaskedPath = await call('/history/' + botSend.json.historyId + '/replay', { method: 'POST', body: {} })
  assert.equal(replayMaskedPath.status, 409)
  assert.equal(replayMaskedPath.json.code, 'replay_needs_saved_request')
  const variableState = state.json.state.history.find((item) => item.id === variableSend.json.historyId)
  assert.equal(variableState.request.variables[0].value, '')
  assert.equal(variableState.request.variables[0].masked, true)
  assert.equal(JSON.stringify(variableState).includes('SUPERSECRET'), false)
  assert.equal(variableState.request.params[0].value, '***')
  const traceState = state.json.state.history.find((item) => item.request.url.endsWith('/trace'))
  assert.equal(traceState.request.assertions[1].expected, '***')
  assert.equal(traceState.assertions.results[1].expected, '***')
  assert.equal(JSON.stringify(traceState).includes('trace-secret-42'), false)
  assert.equal(JSON.stringify(traceState.error || {}).includes('trace-secret-42'), false)
  const report = await call('/evidence/report?projectId=' + projectId + '&format=md')
  assert.equal(report.status, 200)
  assert.equal(report.text.includes('report-body-secret'), false)
  assert.equal(report.text.includes('expected-token'), false)
  assert.equal(report.text.includes('expected-private'), false)
  assert.equal(report.text.includes('trace-secret-42'), false)
  assert.equal(report.text.includes('private-body-secret'), false)
  assert.equal(report.text.includes('trace-token-secret'), false)
  const reportHtml = await call('/evidence/report?projectId=' + projectId + '&format=html')
  assert.match(reportHtml.text, /<table>/)
  assert.match(reportHtml.text, /<pre><code>/)
  const unknown = await call('/evidence/report?projectId=p_missing&format=md')
  assert.equal(unknown.status, 404)
  assert.equal(unknown.json.code, 'project_not_found')
  const unscoped = await call('/evidence/report?format=md')
  assert.equal(unscoped.status, 400)
  assert.equal(unscoped.json.code, 'project_required')

  const other = await performSend({
    projectRef: path.join(root, 'other'),
    cwd: path.join(root, 'other'),
    save: true,
    request: { name: 'Other request', method: 'GET', url: targetBase + '/json' },
  })
  const crossSuite = await call('/suites', {
    method: 'POST',
    body: { projectId, name: 'Cross suite', steps: [{ requestId: other.savedRequest.id }] },
  })
  assert.equal(crossSuite.status, 400)
  assert.equal(crossSuite.json.code, 'request_project_mismatch')

  const doomed = await performSend({
    projectRef: path.join(root, 'doomed'),
    cwd: path.join(root, 'doomed'),
    save: true,
    request: { name: 'Doomed request', method: 'GET', url: targetBase + '/json' },
  })
  const doomedProject = doomed.project.id
  const doomedCase = await call('/cases', { method: 'POST', body: { projectId: doomedProject, name: 'Doomed case', requestId: doomed.savedRequest.id } })
  assert.equal(doomedCase.status, 200)
  const doomedSuite = await call('/suites', { method: 'POST', body: { projectId: doomedProject, name: 'Doomed suite', steps: [{ caseId: doomedCase.json.case.id }] } })
  assert.equal(doomedSuite.status, 200)
  const deletedCase = await call('/cases/' + doomedCase.json.case.id, { method: 'DELETE' })
  assert.equal(deletedCase.status, 200)
  const suitesAfterCaseDelete = await call('/suites?projectId=' + doomedProject)
  const affectedSuite = suitesAfterCaseDelete.json.suites.find((item) => item.id === doomedSuite.json.suite.id)
  const disabledStep = affectedSuite.steps[0]
  assert.equal(disabledStep.caseId, null)
  assert.equal(disabledStep.enabled, false)
  assert.equal(affectedSuite.rev, doomedSuite.json.suite.rev + 1)
  const staleSuite = await call('/suites/' + doomedSuite.json.suite.id, {
    method: 'PATCH',
    body: { baseRev: doomedSuite.json.suite.rev, name: 'Stale suite write' },
  })
  assert.equal(staleSuite.status, 409)
  assert.equal(staleSuite.json.code, 'conflict')
  const removed = await call('/projects/' + doomedProject + '?confirm=1', { method: 'DELETE' })
  assert.equal(removed.status, 200)
  assert.equal(listCases('').some((item) => item.projectId === doomedProject), false)
  assert.equal(listSuites('').some((item) => item.projectId === doomedProject), false)

  const retained = await call('/projects/' + projectId, {
    method: 'PATCH',
    body: { settings: { retention: { historyDays: 7, maxHistory: 50 } } },
  })
  assert.equal(retained.status, 200)
  assert.equal(retained.json.project.settings.retention.maxHistory, 50)
  for (let index = 0; index < 55; index += 1) {
    await performSend({
      projectRef: projectId,
      source: 'agent',
      request: { method: 'GET', url: targetBase + '/json?retention=' + index },
    })
  }
  const history = await call('/history?projectId=' + projectId + '&limit=100')
  assert.equal(history.json.total, 50)

  // A project value above the historical global default must not be capped at 200.
  await call('/projects/' + projectId, { method: 'PATCH', body: { settings: { retention: { maxHistory: 250 } } } })
  await mutate((draft) => {
    const sample = draft.history.find((entry) => entry.projectId === projectId)
    const now = Date.now()
    for (let index = 0; index < 205; index += 1) {
      draft.history.push({
        ...sample,
        id: 'h_bulk_' + String(index).padStart(4, '0'),
        callId: 'call_bulk_' + index,
        createdAt: new Date(now + index).toISOString(),
        url: targetBase + '/json?bulk=' + index,
      })
    }
    return { ok: true }
  }, { domains: ['history'] })
  const retainedHistory = (await import('../src/host/store.js')).loadStore({ reload: true }).history.filter((entry) => entry.projectId === projectId)
  assert.equal(retainedHistory.length, 250)
})

test('clear history and unknown routes', async () => {
  const cleared = await call('/history?project=' + encodeURIComponent(workspace), { method: 'DELETE' })
  assert.equal(cleared.status, 200)
  assert.ok(cleared.json.removed >= 1)
  const unscoped = await call('/history', { method: 'DELETE' })
  assert.equal(unscoped.status, 400)
  const missing = await call('/nope')
  assert.equal(missing.status, 404)
  assert.equal(missing.json.code, 'not_found')
})
