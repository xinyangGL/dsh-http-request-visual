import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-http-visual-routes-'))
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const targetHits = { json: 0, echo: 0 }
const target = http.createServer((req, res) => {
  if (req.url.startsWith('/json')) {
    targetHits.json += 1
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, id: 'u1', method: req.method }))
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
const { performSend } = await import('../src/host/service.js')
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
  const res = await fetch(base + ROUTE_PREFIX + pathname, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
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
})

test('cross-origin requests are rejected', async () => {
  const res = await call('/health', { headers: { origin: 'http://evil.example' } })
  assert.equal(res.status, 403)
  assert.equal(res.json.code, 'cross_origin')
  const site = await call('/health', { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(site.status, 403)
})

test('bootstrap proposes a project for an unknown workspace', async () => {
  const res = await call('/bootstrap?cwd=' + encodeURIComponent(workspace))
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.state.schemaVersion, 5)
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
})

test('send runs assertions and records history', async () => {
  const before = targetHits.json
  const sent = await call('/send', {
    method: 'POST',
    body: { requestId, request: { assertions: [{ type: 'status', op: 'eq', expected: '200' }] } },
  })
  assert.equal(sent.status, 200)
  assert.equal(sent.json.ok, true)
  assert.equal(sent.json.result.response.status, 200)
  assert.equal(sent.json.result.assertions.passed, 1)
  assert.ok(sent.json.historyId.startsWith('h_'))
  assert.equal(targetHits.json, before + 1)

  const history = await call('/history?projectId=' + projectId)
  assert.equal(history.status, 200)
  const entry = history.json.history.find((item) => item.id === sent.json.historyId)
  assert.ok(entry)
  assert.equal(entry.source, 'panel')
  assert.equal(entry.status, 200)
  assert.equal(entry.response.bodyText.includes('"id":"u1"'), true)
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
  assert.equal(start.method, 'GET')
  assert.equal(start.url, targetBase + '/json')
  const end = live.json.events.find((event) => event.kind === 'request' && event.phase === 'end')
  assert.ok(end)
  assert.equal(end.status, 200)
  assert.equal(end.ok, true)
  assert.equal(typeof end.ms, 'number')
  assert.equal(end.body, undefined)
  assert.equal(end.response, undefined)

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

test('graph routes persist layout, annotations and mutes', async () => {
  const second = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Graph second', method: 'GET', url: targetBase + '/json' },
  })
  assert.equal(second.status, 200)
  const secondId = second.json.request.id

  const empty = await call('/graph?projectId=' + projectId)
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.json.graph.layout, {})
  assert.deepEqual(empty.json.graph.annotations, { edges: [], notes: [] })
  assert.deepEqual(empty.json.graph.mutes, [])
  assert.equal(empty.json.graph.layoutRev, 0)

  const layout = await call('/graph/layout', {
    method: 'PATCH',
    body: { projectId, moves: { [requestId]: { x: 10.4, y: 20.6 } }, baseLayoutRev: 0 },
  })
  assert.equal(layout.status, 200)
  assert.equal(layout.json.updated, 1)
  assert.deepEqual(layout.json.graph.layout[requestId], { x: 10, y: 21 })
  assert.equal(layout.json.graph.layoutRev, 1)

  const conflict = await call('/graph/layout', {
    method: 'PATCH',
    body: { projectId, moves: { [requestId]: { x: 1, y: 2 } }, baseLayoutRev: 0 },
  })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.json.code, 'layout_conflict')
  assert.equal(conflict.json.details.layoutRev, 1)

  const edge = await call('/graph/annotations', {
    method: 'POST',
    body: { projectId, annotation: { from: requestId, to: secondId, label: '依赖', note: '' } },
  })
  assert.equal(edge.status, 200)
  assert.ok(edge.json.annotation.id.startsWith('ge_'))
  assert.equal(edge.json.annotation.from, requestId)
  assert.equal(edge.json.annotation.to, secondId)

  const note = await call('/graph/annotations', {
    method: 'POST',
    body: { projectId, annotation: { type: 'note', x: 3.4, y: 4.6, text: '画布备注' } },
  })
  assert.equal(note.status, 200)
  assert.equal(note.json.annotation.text, '画布备注')
  assert.deepEqual({ x: note.json.annotation.x, y: note.json.annotation.y }, { x: 3, y: 5 })

  const renamed = await call('/graph/annotations/' + edge.json.annotation.id, {
    method: 'PATCH',
    body: { projectId, patch: { label: '新标签' } },
  })
  assert.equal(renamed.status, 200)
  assert.equal(renamed.json.annotation.label, '新标签')

  const key = 'seq:' + requestId + '->' + secondId
  const muted = await call('/graph/mutes', { method: 'POST', body: { projectId, key } })
  assert.equal(muted.status, 200)
  assert.deepEqual(muted.json.graph.mutes, [key])

  const persisted = await call('/graph?projectId=' + projectId)
  assert.equal(persisted.json.graph.layoutRev, 1)
  assert.equal(persisted.json.graph.annotations.edges.length, 1)
  assert.equal(persisted.json.graph.annotations.notes.length, 1)
  assert.deepEqual(persisted.json.graph.mutes, [key])

  const unmuted = await call('/graph/mutes/' + encodeURIComponent(key) + '?projectId=' + projectId, { method: 'DELETE' })
  assert.equal(unmuted.status, 200)
  assert.deepEqual(unmuted.json.graph.mutes, [])

  const deletedEdge = await call('/graph/annotations/' + edge.json.annotation.id + '?projectId=' + projectId, { method: 'DELETE' })
  assert.equal(deletedEdge.status, 200)
  const deletedNote = await call('/graph/annotations/' + note.json.annotation.id + '?projectId=' + projectId, { method: 'DELETE' })
  assert.equal(deletedNote.status, 200)
  const gone = await call('/graph/annotations/' + edge.json.annotation.id + '?projectId=' + projectId, { method: 'DELETE' })
  assert.equal(gone.status, 404)
  assert.equal(gone.json.code, 'annotation_not_found')

  const missingProject = await call('/graph')
  assert.equal(missingProject.status, 400)
  assert.equal(missingProject.json.code, 'project_required')
  const unknown = await call('/graph?projectId=p_missing')
  assert.equal(unknown.status, 404)
  assert.equal(unknown.json.code, 'project_not_found')
})

test('cases and suites run through the shared run engine', async () => {
  const createdCase = await call('/cases', {
    method: 'POST',
    body: {
      projectId,
      key: 'smoke-case',
      name: 'Smoke case',
      requestId,
      tags: ['smoke', 'auth'],
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  assert.equal(createdCase.status, 200)
  const caseId = createdCase.json.case.id
  assert.ok(caseId.startsWith('c_'))
  assert.equal(createdCase.json.case.key, 'smoke-case')
  assert.deepEqual(createdCase.json.case.tags, ['smoke', 'auth'])

  const duplicateCase = await call('/cases', { method: 'POST', body: { projectId, key: 'smoke-case', name: 'Other case' } })
  assert.equal(duplicateCase.status, 409)
  assert.equal(duplicateCase.json.code, 'duplicate_key')

  const fetchedCase = await call('/cases/' + caseId)
  assert.equal(fetchedCase.status, 200)
  assert.equal(fetchedCase.json.case.id, caseId)

  const updatedCase = await call('/cases/' + caseId, { method: 'PATCH', body: { baseRev: 1, name: 'Smoke case v2' } })
  assert.equal(updatedCase.status, 200)
  assert.equal(updatedCase.json.case.name, 'Smoke case v2')
  assert.equal(updatedCase.json.case.rev, 2)

  const createdSuite = await call('/suites', {
    method: 'POST',
    body: {
      projectId,
      key: 'smoke-suite',
      name: 'Smoke suite',
      tags: ['smoke'],
      steps: [{ caseId, enabled: true, delayMs: 0 }],
    },
  })
  assert.equal(createdSuite.status, 200)
  const suiteId = createdSuite.json.suite.id
  assert.ok(suiteId.startsWith('su_'))
  assert.equal(createdSuite.json.suite.steps[0].caseId, caseId)

  const duplicateSuite = await call('/suites', { method: 'POST', body: { projectId, key: 'smoke-suite', name: 'Other suite' } })
  assert.equal(duplicateSuite.status, 409)
  assert.equal(duplicateSuite.json.code, 'duplicate_key')

  const fetchedSuite = await call('/suites/' + suiteId)
  assert.equal(fetchedSuite.status, 200)
  assert.equal(fetchedSuite.json.suite.id, suiteId)

  const updatedSuite = await call('/suites/' + suiteId, { method: 'PATCH', body: { baseRev: 1, description: 'suite note' } })
  assert.equal(updatedSuite.status, 200)
  assert.equal(updatedSuite.json.suite.description, 'suite note')
  assert.equal(updatedSuite.json.suite.rev, 2)

  const started = await call('/suites/' + suiteId + '/run', { method: 'POST', body: { select: 'all' } })
  assert.equal(started.status, 202)
  assert.ok(started.json.runId.startsWith('run_'))
  let finished = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + started.json.runId)
    assert.equal(snapshot.status, 200)
    if (snapshot.json.run.status !== 'running') {
      finished = snapshot.json.run
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(finished)
  assert.equal(finished.status, 'passed')
  assert.equal(finished.targetKind, 'suite')
  assert.equal(finished.suiteId, suiteId)
  assert.equal(finished.steps[0].caseId, caseId)
  assert.equal(finished.steps[0].status, 200)

  const verifiedSuite = await call('/suites/' + suiteId)
  assert.ok(verifiedSuite.json.suite.lastVerifiedAt)
  assert.equal(verifiedSuite.json.suite.lastRun.id, started.json.runId)

  const listed = await call('/runs?projectId=' + projectId + '&targetKind=suite')
  assert.equal(listed.status, 200)
  assert.ok(listed.json.runs.some((run) => run.id === started.json.runId))

  const report = await call('/runs/' + started.json.runId + '/report')
  assert.equal(report.status, 200)
  assert.equal(report.json.report.schemaVersion, 1)
  assert.equal(report.json.report.run.id, started.json.runId)
  assert.equal(report.json.report.steps[0].caseId, caseId)
  assert.deepEqual(report.json.report.variables, [])

  const caseRun = await call('/cases/' + caseId + '/run', { method: 'POST', body: {} })
  assert.equal(caseRun.status, 202)
  let caseFinished = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + caseRun.json.runId)
    if (snapshot.json.run.status !== 'running') {
      caseFinished = snapshot.json.run
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(caseFinished)
  assert.equal(caseFinished.status, 'passed')
  assert.equal(caseFinished.targetKind, 'case')

  const verifiedCase = await call('/cases/' + caseId)
  assert.ok(verifiedCase.json.case.lastVerifiedAt)
  assert.equal(verifiedCase.json.case.lastRun.id, caseRun.json.runId)
  const verifiedRequest = await call('/requests/' + requestId)
  assert.ok(verifiedRequest.json.request.lastVerifiedAt)
  assert.ok(verifiedRequest.json.request.stats.runs >= 1)
  assert.equal(verifiedRequest.json.request.stats.lastStatus, 200)

  const context = await call('/context?projectId=' + projectId)
  assert.equal(context.status, 200)
  assert.equal(context.json.counts.cases, 1)
  assert.equal(context.json.counts.suites, 1)
  assert.match(context.json.text, /用例/)
  assert.match(context.json.text, /套件/)

  const missing = await call('/context')
  assert.equal(missing.status, 400)
  assert.equal(missing.json.code, 'project_required')
})

test('suite select=case and failed-only use stable step ids', async () => {
  const passingCase = await call('/cases', {
    method: 'POST',
    body: {
      projectId,
      key: 'select-passing',
      name: 'Select passing case',
      requestId,
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  assert.equal(passingCase.status, 200)
  const passingId = passingCase.json.case.id

  const failingCase = await call('/cases', {
    method: 'POST',
    body: {
      projectId,
      key: 'select-failing',
      name: 'Select failing case',
      requestId,
      assertions: [{ type: 'status', op: 'eq', expected: '500' }],
    },
  })
  assert.equal(failingCase.status, 200)
  const failingId = failingCase.json.case.id

  const prefixSuite = await call('/suites', {
    method: 'POST',
    body: {
      projectId,
      key: 'disabled-prefix',
      name: 'Disabled prefix suite',
      steps: [
        { caseId: passingId, enabled: false },
        { caseId: failingId, enabled: true },
      ],
    },
  })
  const prefixSuiteId = prefixSuite.json.suite.id
  const prefixStepId = prefixSuite.json.suite.steps[1].id

  const firstRun = await call('/suites/' + prefixSuiteId + '/run', { method: 'POST', body: { select: 'all' } })
  assert.equal(firstRun.status, 202)
  let firstFinished = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + firstRun.json.runId)
    if (snapshot.json.run.status !== 'running') {
      firstFinished = snapshot.json.run
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(firstFinished)
  assert.equal(firstFinished.status, 'failed')
  assert.equal(firstFinished.suiteSelection, 'all')
  assert.equal(firstFinished.steps.length, 1)
  assert.equal(firstFinished.steps[0].stepId, prefixStepId)

  const retryFailed = await call('/suites/' + prefixSuiteId + '/run', { method: 'POST', body: { select: 'failed' } })
  assert.equal(retryFailed.status, 202)
  let retryFinished = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + retryFailed.json.runId)
    if (snapshot.json.run.status !== 'running') {
      retryFinished = snapshot.json.run
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(retryFinished)
  assert.equal(retryFinished.status, 'failed')
  assert.equal(retryFinished.suiteSelection, 'failed')
  assert.equal(retryFinished.steps.length, 1)
  assert.equal(retryFinished.steps[0].stepId, prefixStepId)

  const fullSuite = await call('/suites', {
    method: 'POST',
    body: {
      projectId,
      key: 'select-case-suite',
      name: 'Select case suite',
      steps: [
        { caseId: passingId, enabled: true },
        { caseId: failingId, enabled: true },
      ],
    },
  })
  const fullSuiteId = fullSuite.json.suite.id

  const fullRun = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'all' } })
  assert.equal(fullRun.status, 202)
  const fullFinished = await finishRun(fullRun)
  assert.ok(fullFinished)
  assert.equal(fullFinished.status, 'failed')
  assert.equal(fullFinished.suiteSelection, 'all')
  assert.equal(fullFinished.steps.length, 2)
  const failingStepId = fullSuite.json.suite.steps[1].id
  assert.equal(fullFinished.steps[1].stepId, failingStepId)

  const missingCase = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'case' } })
  assert.equal(missingCase.status, 400)
  assert.equal(missingCase.json.code, 'case_required')

  const selected = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'case', caseId: passingId } })
  assert.equal(selected.status, 202)
  let selectedFinished = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + selected.json.runId)
    if (snapshot.json.run.status !== 'running') {
      selectedFinished = snapshot.json.run
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(selectedFinished)
  assert.equal(selectedFinished.status, 'passed')
  assert.equal(selectedFinished.suiteSelection, 'case')
  assert.equal(selectedFinished.steps.length, 1)
  assert.equal(selectedFinished.steps[0].caseId, passingId)

  const partialSuite = await call('/suites/' + fullSuiteId)
  assert.equal(partialSuite.json.suite.lastRun.status, 'passed')
  assert.equal(partialSuite.json.suite.lastVerifiedAt, '')

  const retryAfterPartial = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'failed' } })
  assert.equal(retryAfterPartial.status, 202)
  const retryAfterPartialFinished = await finishRun(retryAfterPartial)
  assert.ok(retryAfterPartialFinished)
  assert.equal(retryAfterPartialFinished.status, 'failed')
  assert.equal(retryAfterPartialFinished.suiteSelection, 'failed')
  assert.equal(retryAfterPartialFinished.steps.length, 1)
  assert.equal(retryAfterPartialFinished.steps[0].stepId, failingStepId)
  const retryReport = await call('/runs/' + retryAfterPartial.json.runId + '/report')
  assert.equal(retryReport.status, 200)
  assert.equal(retryReport.json.report.baseline.runId, fullRun.json.runId)
  assert.equal(retryReport.json.report.baseline.suiteSelection, 'all')

  const failedCase = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'case', caseId: failingId } })
  assert.equal(failedCase.status, 202)
  const failedCaseFinished = await finishRun(failedCase)
  assert.ok(failedCaseFinished)
  assert.equal(failedCaseFinished.status, 'failed')
  assert.equal(failedCaseFinished.suiteSelection, 'case')
  assert.equal(failedCaseFinished.steps.length, 1)
  assert.equal(failedCaseFinished.steps[0].stepId, failingStepId)

  const retryFailedCase = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'failed' } })
  assert.equal(retryFailedCase.status, 202)
  const retryFailedCaseFinished = await finishRun(retryFailedCase)
  assert.ok(retryFailedCaseFinished)
  assert.equal(retryFailedCaseFinished.steps.length, 1)
  assert.equal(retryFailedCaseFinished.steps[0].stepId, failingStepId)

  const secondFailingCase = await call('/cases', {
    method: 'POST',
    body: {
      projectId,
      key: 'select-failing-two',
      name: 'Select failing case two',
      requestId,
      assertions: [{ type: 'status', op: 'eq', expected: '500' }],
    },
  })
  assert.equal(secondFailingCase.status, 200)
  const secondFailingId = secondFailingCase.json.case.id
  const twoFailingSuite = await call('/suites', {
    method: 'POST',
    body: {
      projectId,
      key: 'two-failing-suite',
      name: 'Two failing suite',
      stopOnFailure: false,
      steps: [
        { caseId: failingId, enabled: true },
        { caseId: secondFailingId, enabled: true },
      ],
    },
  })
  assert.equal(twoFailingSuite.status, 200)
  const twoFailingSuiteId = twoFailingSuite.json.suite.id
  const twoAll = await call('/suites/' + twoFailingSuiteId + '/run', { method: 'POST', body: { select: 'all' } })
  const twoAllFinished = await finishRun(twoAll)
  assert.ok(twoAllFinished)
  assert.equal(twoAllFinished.status, 'failed')
  assert.equal(twoAllFinished.steps.length, 2)
  const twoFailedStepIds = twoAllFinished.steps.map((step) => step.stepId).sort()

  const twoPartial = await call('/suites/' + twoFailingSuiteId + '/run', { method: 'POST', body: { select: 'case', caseId: failingId } })
  const twoPartialFinished = await finishRun(twoPartial)
  assert.ok(twoPartialFinished)
  assert.equal(twoPartialFinished.status, 'failed')
  assert.equal(twoPartialFinished.steps.length, 1)

  const twoRetry = await call('/suites/' + twoFailingSuiteId + '/run', { method: 'POST', body: { select: 'failed' } })
  const twoRetryFinished = await finishRun(twoRetry)
  assert.ok(twoRetryFinished)
  assert.equal(twoRetryFinished.steps.length, 2)
  assert.deepEqual(twoRetryFinished.steps.map((step) => step.stepId).sort(), twoFailedStepIds)

  const legacySelected = await call('/suites/' + fullSuiteId + '/run', { method: 'POST', body: { select: 'case', case: passingId } })
  assert.equal(legacySelected.status, 202)
  let legacyFinished = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const snapshot = await call('/runs/' + legacySelected.json.runId)
    if (snapshot.json.run.status !== 'running') {
      legacyFinished = snapshot.json.run
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(legacyFinished)
  assert.equal(legacyFinished.steps.length, 1)

  const byFlow = await call('/runs?projectId=' + projectId + '&flowId=' + fullSuiteId)
  assert.equal(byFlow.status, 200)
  assert.ok(byFlow.json.runs.length >= 2)
  assert.ok(byFlow.json.runs.every((run) => run.flowId === fullSuiteId))
})

test('case data rows expand into stable steps and preserve row secrets', async () => {
  const created = await call('/cases', {
    method: 'POST',
    body: {
      projectId,
      key: 'row-case',
      name: 'Row case',
      requestId,
      rows: [
        { id: 'row-one', name: 'alice', variables: [{ key: 'user', value: 'alice' }] },
        { name: 'bob', variables: [{ key: 'password', value: 's3cret', secret: true }] },
      ],
    },
  })
  assert.equal(created.status, 200)
  assert.equal(created.json.case.rows.length, 2)
  assert.equal(created.json.case.rows[0].id, 'row-one')
  assert.ok(created.json.case.rows[1].id.startsWith('row_'))
  assert.equal(created.json.case.rows[1].variables[0].value, '***')
  assert.equal(created.json.case.rows[1].variables[0].masked, true)
  const caseId = created.json.case.id
  const secondRowId = created.json.case.rows[1].id

  const started = await call('/cases/' + caseId + '/run', { method: 'POST' })
  assert.equal(started.status, 202)
  const finished = await finishRun(started)
  assert.ok(finished)
  assert.equal(finished.status, 'passed')
  assert.equal(finished.steps.length, 2)
  assert.equal(finished.steps[0].stepId, 'case_' + caseId + '__row-one')
  assert.equal(finished.steps[0].rowName, 'alice')
  assert.equal(finished.steps[1].stepId, 'case_' + caseId + '__' + secondRowId)
  assert.equal(finished.steps[1].rowName, 'bob')

  const report = await call('/runs/' + started.json.runId + '/report?format=json')
  assert.equal(report.status, 200)
  assert.equal(report.json.report.steps[1].rowId, secondRowId)
  assert.equal(report.json.report.steps[1].rowName, 'bob')

  const patched = await call('/cases/' + caseId, {
    method: 'PATCH',
    body: { name: 'Row case updated', rows: created.json.case.rows, baseRev: created.json.case.rev },
  })
  assert.equal(patched.status, 200)
  const raw = (await import('../src/host/store.js')).loadStore()
  const stored = raw.cases.find((item) => item.id === caseId)
  assert.equal(stored.rows[1].variables[0].value, 's3cret')

  const suite = await call('/suites', {
    method: 'POST',
    body: { projectId, key: 'row-suite', name: 'Row suite', steps: [{ caseId }] },
  })
  assert.equal(suite.status, 200)
  const suiteStepId = suite.json.suite.steps[0].id
  const suiteRun = await call('/suites/' + suite.json.suite.id + '/run', { method: 'POST', body: { select: 'all' } })
  assert.equal(suiteRun.status, 202)
  const suiteFinished = await finishRun(suiteRun)
  assert.ok(suiteFinished)
  assert.equal(suiteFinished.status, 'passed')
  assert.equal(suiteFinished.steps.length, 2)
  assert.equal(suiteFinished.steps[0].stepId, suiteStepId + '__row-one')
  assert.equal(suiteFinished.steps[0].rowName, 'alice')
  assert.equal(suiteFinished.steps[1].rowId, secondRowId)

  const repeated = await call('/suites/' + suite.json.suite.id + '/run', { method: 'POST', body: { select: 'all' } })
  assert.equal(repeated.status, 202)
  const repeatedFinished = await finishRun(repeated)
  assert.ok(repeatedFinished)
  const compared = await call('/runs/' + repeated.json.runId + '/report?format=json')
  assert.equal(compared.status, 200)
  assert.equal(compared.json.report.baseline.runId, suiteRun.json.runId)
  assert.equal(compared.json.report.comparison.newFailures, 0)
  assert.equal(compared.json.report.steps[0].baseline.status, 'passed')
  assert.equal(compared.json.report.steps[0].flake.state, 'stable')
  assert.ok(compared.json.report.flake.historyCount >= 2)
})

test('suggestions propose keys and tags and apply only on request', async () => {
  const created = await call('/requests', {
    method: 'POST',
    body: { projectId, name: 'Suggest users', method: 'GET', url: targetBase + '/suggest-users' },
  })
  assert.equal(created.status, 200)
  const id = created.json.request.id
  assert.equal(created.json.request.key, '')
  assert.deepEqual(created.json.request.tags, [])

  const listed = await call('/suggestions?projectId=' + projectId)
  assert.equal(listed.status, 200)
  const keySuggestion = listed.json.suggestions.find((item) => item.target === 'request' && item.targetId === id && item.field === 'key')
  assert.ok(keySuggestion)
  assert.equal(keySuggestion.value, 'get-suggest-users')
  const tagSuggestion = listed.json.suggestions.find((item) => item.target === 'request' && item.targetId === id && item.field === 'tags')
  assert.ok(tagSuggestion)
  assert.ok(tagSuggestion.value.includes('get'))

  const applied = await call('/suggestions/apply', {
    method: 'POST',
    body: { projectId, target: 'request', targetId: id, field: 'key', value: keySuggestion.value },
  })
  assert.equal(applied.status, 200)
  assert.equal(applied.json.asset.key, 'get-suggest-users')
  const tags = await call('/suggestions/apply', {
    method: 'POST',
    body: { projectId, target: 'request', targetId: id, field: 'tags', value: tagSuggestion.value },
  })
  assert.equal(tags.status, 200)
  assert.deepEqual(tags.json.asset.tags, tagSuggestion.value)
  const after = await call('/suggestions?projectId=' + projectId)
  assert.equal(after.json.suggestions.some((item) => item.targetId === id && item.field === 'key'), false)
  assert.equal(after.json.suggestions.some((item) => item.targetId === id && item.field === 'tags'), false)

  const missing = await call('/suggestions')
  assert.equal(missing.status, 400)
  assert.equal(missing.json.code, 'project_required')
})

test('deleting a space cascades graph, flows, runs and history', async () => {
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
  const layout = await call('/graph/layout', {
    method: 'PATCH',
    body: { projectId: cascadeId, moves: { [cascadeRequestId]: { x: 5, y: 6 } } },
  })
  assert.equal(layout.status, 200)

  const before = await call('/state')
  assert.ok(before.json.state.flows.some((item) => item.projectId === cascadeId))
  assert.ok(before.json.state.flowRuns.some((item) => item.projectId === cascadeId))
  assert.ok(before.json.state.history.some((item) => item.projectId === cascadeId))
  assert.ok(before.json.state.graphs[cascadeId])

  const deleted = await call('/projects/' + cascadeId + '?confirm=1', { method: 'DELETE' })
  assert.equal(deleted.status, 200)

  const after = await call('/state')
  assert.equal(after.json.state.projects.some((item) => item.id === cascadeId), false)
  assert.equal(after.json.state.requests.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.flows.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.flowRuns.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.history.some((item) => item.projectId === cascadeId), false)
  assert.equal(after.json.state.graphs[cascadeId], undefined)
})

test('clear history and unknown routes', async () => {
  const cleared = await call('/history?projectId=' + projectId, { method: 'DELETE' })
  assert.equal(cleared.status, 200)
  assert.ok(cleared.json.removed >= 1)
  const unscoped = await call('/history', { method: 'DELETE' })
  assert.equal(unscoped.status, 400)
  const missing = await call('/nope')
  assert.equal(missing.status, 404)
  assert.equal(missing.json.code, 'not_found')
})
