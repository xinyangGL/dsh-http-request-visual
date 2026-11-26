import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-http-visual-tools-'))
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const lastBody = { body: '', contentType: '' }
let targetHits = 0
const target = http.createServer((req, res) => {
  targetHits += 1
  if (req.url.startsWith('/large')) {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('y'.repeat(8000))
    return
  }
  if (req.url.startsWith('/fail')) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'boom', detail: 'bad' }))
    return
  }
  if (req.url.startsWith('/echo-body')) {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      lastBody.body = Buffer.concat(chunks).toString('utf8')
      lastBody.contentType = req.headers['content-type'] || ''
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, length: lastBody.body.length }))
    })
    return
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, id: 'u1' }))
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetBase = 'http://127.0.0.1:' + target.address().port

const mod = await import('../src/host/index.js')
const { activateEnvironment, createCase, createEnvironment, createSuite, v2Fingerprint } = await import('../src/host/service.js')
const { loadStore, mutate } = await import('../src/host/store.js')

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
const exec = { agent: { session: { header: { id: 'sess_tools' } } } }

after(() => {
  target.closeAllConnections()
  target.close()
  fs.rmSync(root, { recursive: true, force: true })
})

test('save creates, upserts and reports duplicate keys', async () => {
  const save = tools.get('http_visual_save')
  const created = await save.execute({
    project: workspace,
    name: 'Tool smoke request',
    method: 'GET',
    url: targetBase + '/json',
    key: 'tool-smoke',
    tags: ['smoke', 'auth'],
    status: 'draft',
    purpose: 'tool test',
    expectation: '200',
    notes: [{ kind: 'gotcha', text: 'needs a token' }],
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  assert.equal(created.ok, true)
  assert.equal(created.created, true)
  assert.equal(created.request.key, 'tool-smoke')
  assert.deepEqual(created.request.tags, ['smoke', 'auth'])
  assert.equal(created.request.status, 'draft')
  assert.equal(created.request.notes[0].text, 'needs a token')

  const updated = await save.execute({
    project: workspace,
    key: 'tool-smoke',
    mode: 'upsert',
    name: 'Tool smoke request v2',
    tags: ['smoke'],
    status: 'active',
  }, exec)
  assert.equal(updated.ok, true)
  assert.equal(updated.created, false)
  assert.equal(updated.request.id, created.request.id)
  assert.equal(updated.request.name, 'Tool smoke request v2')
  assert.deepEqual(updated.request.tags, ['smoke'])
  assert.equal(updated.request.status, 'active')

  const duplicate = await save.execute({
    project: workspace,
    key: 'tool-smoke',
    mode: 'create',
    name: 'Another request',
    url: targetBase + '/json',
  }, exec)
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.code, 'duplicate_key')
})

test('list filters by tag and status and stays brief', async () => {
  const list = tools.get('http_visual_list')
  const byTag = await list.execute({ project: workspace, tag: 'smoke', detail: 'brief' }, exec)
  assert.equal(byTag.ok, true)
  assert.equal(byTag.total, 1)
  assert.equal(byTag.requests[0].key, 'tool-smoke')
  assert.equal(byTag.requests[0].stats.runs, 0)

  const byDraft = await list.execute({ project: workspace, status: 'draft' }, exec)
  assert.equal(byDraft.ok, true)
  assert.equal(byDraft.total, 0)

  const stale = await list.execute({ project: workspace, stale: true }, exec)
  assert.equal(stale.ok, true)
  assert.equal(stale.total, 1)
})

test('context and test tools use the same assets and run engine', async () => {
  const saved = await tools.get('http_visual_save').execute({
    project: workspace,
    key: 'tool-run',
    name: 'Tool run request',
    method: 'GET',
    url: targetBase + '/json',
    tags: ['run'],
  }, exec)
  assert.equal(saved.ok, true)

  await assert.rejects(
    createCase({
      projectRef: path.join(root, 'other-workspace'),
      input: { key: 'cross-project', name: 'Cross project', requestId: saved.request.id },
    }),
    (error) => error.code === 'request_project_mismatch',
  )

  const createdCase = await createCase({
    projectRef: workspace,
    input: {
      key: 'tool-case',
      name: 'Tool case',
      requestId: saved.request.id,
      tags: ['run'],
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  const caseId = createdCase.case.id
  const createdSuite = await createSuite({
    projectRef: workspace,
    input: {
      key: 'tool-suite',
      name: 'Tool suite',
      tags: ['run'],
      steps: [{ caseId, enabled: true }],
    },
  })
  const suiteId = createdSuite.suite.id

  const context = await tools.get('http_visual_context').execute({ project: workspace }, exec)
  assert.equal(context.ok, true)
  assert.equal(context.counts.requests, 2)
  assert.equal(context.counts.cases, 1)
  assert.equal(context.counts.suites, 1)
  assert.match(context.text, /Tool smoke request/)
  assert.match(context.text, /Tool case/)
  assert.match(context.text, /Tool suite/)

  const testTool = tools.get('http_visual_test')
  const neverRun = await createSuite({
    projectRef: workspace,
    input: { key: 'never-run', name: 'Never run suite', steps: [{ caseId, enabled: true }] },
  })
  const noHistory = await testTool.execute({ project: workspace, suite: neverRun.suite.id, select: 'failed' }, exec)
  assert.equal(noHistory.ok, false)
  assert.equal(noHistory.code, 'no_failed_history')
  const run = await testTool.execute({ project: workspace, suite: suiteId, verbosity: 'summary' }, exec)
  assert.equal(run.ok, true)
  assert.equal(run.status, 'passed')
  assert.equal(run.counts.total, 1)
  assert.equal(run.counts.passed, 1)
  assert.equal(run.failedStep, null)
  assert.equal(run.run.steps, undefined)

  const noFailed = await testTool.execute({ project: workspace, suite: suiteId, select: 'failed' }, exec)
  assert.equal(noFailed.ok, false)
  assert.equal(noFailed.code, 'no_failed_steps')

  const failures = await testTool.execute({ project: workspace, suite: suiteId, verbosity: 'full' }, exec)
  assert.equal(failures.ok, true)
  assert.equal(failures.run.steps.length, 1)
  assert.equal(failures.run.steps[0].response.status, 200)

  const listed = await testTool.execute({ project: workspace, action: 'list', limit: 5 }, exec)
  assert.equal(listed.ok, true)
  assert.ok(listed.runs.some((item) => item.id === run.runId))

  const report = await testTool.execute({ project: workspace, action: 'report', runId: run.runId }, exec)
  assert.equal(report.ok, true)
  assert.equal(report.report.schemaVersion, 1)
  assert.equal(report.report.steps[0].caseId, caseId)

  const failingCase = await createCase({
    projectRef: workspace,
    input: {
      key: 'tool-case-failing',
      name: 'Tool failing case',
      requestId: saved.request.id,
      assertions: [{ type: 'status', op: 'eq', expected: '500' }],
    },
  })
  const selectSuite = await createSuite({
    projectRef: workspace,
    input: {
      key: 'tool-select-suite',
      name: 'Tool select suite',
      steps: [
        { caseId, enabled: true },
        { caseId: failingCase.case.id, enabled: true },
      ],
    },
  })
  const selected = await testTool.execute({
    project: workspace,
    suite: selectSuite.suite.id,
    select: 'case',
    caseId,
    verbosity: 'full',
  }, exec)
  assert.equal(selected.ok, true)
  assert.equal(selected.status, 'passed')
  assert.equal(selected.counts.total, 1)
  assert.equal(selected.run.steps.length, 1)
  assert.equal(selected.run.steps[0].caseId, caseId)
})

test('flow save accepts inline request objects and reuses them', async () => {
  const flowTool = tools.get('http_visual_flow')
  const listTool = tools.get('http_visual_list')
  const inline = {
    key: 'inline-flow-key',
    name: 'Inline flow request',
    method: 'GET',
    url: targetBase + '/json?inline=1',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }
  const first = await flowTool.execute({
    project: workspace,
    action: 'save',
    name: 'Inline flow',
    steps: [{ request: inline, name: '第一步' }],
  }, exec)
  assert.equal(first.ok, true)
  assert.match(first.flow.steps[0].requestId, /^r_/)

  const before = await listTool.execute({ project: workspace }, exec)
  const requestId = first.flow.steps[0].requestId
  const foundInline = before.requests.find((item) => item.id === requestId)
  assert.ok(foundInline)
  assert.equal(foundInline.key, 'inline-flow-key')

  const second = await flowTool.execute({
    project: workspace,
    action: 'save',
    flow: first.flow.id,
    steps: [{ request: inline }],
  }, exec)
  assert.equal(second.ok, true)
  assert.equal(second.flow.steps[0].requestId, requestId)
  const after = await listTool.execute({ project: workspace }, exec)
  assert.equal(after.total, before.total)

  const run = await flowTool.execute({ project: workspace, flow: first.flow.id }, exec)
  assert.equal(run.ok, true)
  assert.equal(run.verbosity, 'summary')
  assert.equal(run.run.status, 'passed')
  assert.equal(run.run.steps[0].requestId, requestId)
  assert.equal(run.run.steps[0].status, 200)
  assert.equal(run.run.steps[0].response, undefined)
  assert.equal(run.run.steps[0].request, undefined)
  assert.match(run.summary, /✓ GET .+ → 200/)

  const fullRun = await flowTool.execute({ project: workspace, flow: first.flow.id, verbosity: 'full' }, exec)
  assert.equal(fullRun.verbosity, 'full')
  assert.equal(fullRun.run.steps[0].response.status, 200)

  const missing = await flowTool.execute({
    project: workspace,
    action: 'save',
    name: 'Inline flow missing url',
    steps: [{ request: { method: 'GET' } }],
  }, exec)
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'request_url_required')
})

test('send returns one compact result instead of two copies', async () => {
  const send = tools.get('http_visual_send')
  const out = await send.execute({
    project: workspace,
    url: targetBase + '/json?compact=1',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  assert.equal(out.ok, true)
  assert.equal(out.request, undefined)
  assert.equal(out.response, undefined)
  assert.equal(out.result.response.status, 200)
  assert.match(out.result.response.bodyText, /"id":"u1"/)
  assert.match(out.summary, /HTTP 200/)
  assert.match(out.summary, /断言: 1\/1 通过/)
  assert.equal(out.verdict, 'passed')
  assert.equal(out.httpOk, true)
  assert.equal(out.expectedHttpFailure, false)
  assert.equal(out.details, null)
  assert.match(out.callId, /^c_[0-9a-f]{16}$/)

  const large = await send.execute({ project: workspace, url: targetBase + '/large' }, exec)
  assert.equal(large.ok, true)
  assert.equal(large.result.response.bodyText.length, 8000)
  assert.ok(large.summary.length < 4000)
  // A successful call keeps the summary to metadata; the 8KB body lives only
  // in result.response so one tool result never carries two copies.
  assert.doesNotMatch(large.summary, /响应正文/)
  assert.equal(large.result.response.bodyText.length, 8000)
})

test('send accepts object bodies and rejects unknown body types', async () => {
  const send = tools.get('http_visual_send')
  const objectBody = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { hello: 'world' } }, exec)
  assert.equal(objectBody.ok, true)
  assert.equal(objectBody.result.response.status, 200)
  assert.deepEqual(JSON.parse(lastBody.body), { hello: 'world' })
  assert.match(lastBody.contentType, /application\/json/)

  const wrapped = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'json', raw: '{"a":1}' } }, exec)
  assert.equal(wrapped.ok, true)
  assert.equal(JSON.parse(lastBody.body).a, 1)

  const wrappedJson = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'json', body: { a: 1 } } }, exec)
  assert.equal(wrappedJson.ok, true)
  assert.deepEqual(JSON.parse(lastBody.body), { a: 1 })

  const jsonLike = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'message', body: 'hi' } }, exec)
  assert.equal(jsonLike.ok, true)
  assert.deepEqual(JSON.parse(lastBody.body), { type: 'message', body: 'hi' })

  const typedOnly = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'json' } }, exec)
  assert.equal(typedOnly.ok, true)
  assert.deepEqual(JSON.parse(lastBody.body), { type: 'json' })

  const form = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', bodyType: 'urlencoded', body: { a: '1', b: '2' } }, exec)
  assert.equal(form.ok, true)
  assert.match(lastBody.contentType, /application\/x-www-form-urlencoded/)
  assert.equal(lastBody.body, 'a=1&b=2')

  const formString = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', bodyType: 'urlencoded', body: 'a=1&b=2' }, exec)
  assert.equal(formString.ok, true)
  assert.equal(lastBody.body, 'a=1&b=2')

  const wrappedForm = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'urlencoded', form: { a: '1', b: '2' } } }, exec)
  assert.equal(wrappedForm.ok, true)
  assert.match(lastBody.contentType, /application\/x-www-form-urlencoded/)
  assert.equal(lastBody.body, 'a=1&b=2')

  const wrappedRaw = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'urlencoded', raw: 'a=1&b=2' } }, exec)
  assert.equal(wrappedRaw.ok, true)
  assert.match(lastBody.contentType, /application\/x-www-form-urlencoded/)
  assert.equal(lastBody.body, 'a=1&b=2')

  const formdataString = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', bodyType: 'formdata', body: 'a=1' }, exec)
  assert.equal(formdataString.ok, false)
  assert.equal(formdataString.code, 'invalid_arguments')

  const wrappedMultipart = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'formdata', form: { a: '1' } } }, exec)
  assert.equal(wrappedMultipart.ok, true)
  assert.match(lastBody.contentType, /multipart\/form-data/)
  assert.match(lastBody.body, /name="a"/)

  const binary = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'binary', binaryBase64: 'aGVsbG8=' } }, exec)
  assert.equal(binary.ok, true)
  assert.equal(lastBody.body, 'hello')

  const badBinary = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', body: { type: 'binary', binaryBase64: 'not base64!!!' } }, exec)
  assert.equal(badBinary.ok, false)
  assert.equal(badBinary.code, 'invalid_arguments')
  assert.match(badBinary.error, /base64/)

  const invalid = await send.execute({ project: workspace, method: 'POST', url: targetBase + '/echo-body', bodyType: 'yaml', body: 'x' }, exec)
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'invalid_arguments')

  const badAssertion = await send.execute({
    project: workspace,
    url: targetBase + '/json',
    assertions: [{ type: 'status', op: 'equals', expected: '200' }],
  }, exec)
  assert.equal(badAssertion.ok, false)
  assert.equal(badAssertion.code, 'invalid_arguments')
  assert.match(badAssertion.error, /不支持的断言操作符/)

  const badSave = await tools.get('http_visual_save').execute({
    project: workspace,
    name: 'Bad assertion request',
    url: targetBase + '/json',
    assertions: [{ type: 'status', op: 'equals', expected: '200' }],
  }, exec)
  assert.equal(badSave.ok, false)
  assert.equal(badSave.code, 'invalid_arguments')

  const badStatusOp = await send.execute({
    project: workspace,
    url: targetBase + '/json',
    assertions: [{ type: 'status', op: 'contains', expected: '200' }],
  }, exec)
  assert.equal(badStatusOp.ok, false)
  assert.equal(badStatusOp.code, 'invalid_arguments')
  assert.match(badStatusOp.error, /status 断言不支持操作符/)

  const badTimeOp = await tools.get('http_visual_save').execute({
    project: workspace,
    name: 'Bad time assertion',
    url: targetBase + '/json',
    assertions: [{ type: 'time', op: 'in', expected: '10' }],
  }, exec)
  assert.equal(badTimeOp.ok, false)
  assert.equal(badTimeOp.code, 'invalid_arguments')
  assert.match(badTimeOp.error, /time 断言不支持操作符/)
})

test('list reports totals and select guards missing ids', async () => {
  const list = tools.get('http_visual_list')
  const limited = await list.execute({ project: workspace, limit: 1 }, exec)
  assert.equal(limited.ok, true)
  assert.ok(limited.total >= 2)
  assert.equal(limited.requests.length, 1)
  assert.equal(limited.truncated, true)

  const testTool = tools.get('http_visual_test')
  const missingCase = await testTool.execute({ project: workspace, suite: 'any-suite', select: 'case' }, exec)
  assert.equal(missingCase.ok, false)
  assert.equal(missingCase.code, 'case_id_required')
  const missingTag = await testTool.execute({ project: workspace, suite: 'any-suite', select: 'tag' }, exec)
  assert.equal(missingTag.ok, false)
  assert.equal(missingTag.code, 'tag_required')
})

test('context registers a new workspace on first use', async () => {
  const fresh = path.join(root, 'fresh-workspace')
  fs.mkdirSync(fresh, { recursive: true })
  const contextTool = tools.get('http_visual_context')
  const first = await contextTool.execute({ project: fresh }, exec)
  assert.equal(first.ok, true)
  assert.match(first.project.id, /^p_/)
  assert.match(first.project.path.replace(/\\/g, '/'), /fresh-workspace$/)
  assert.equal(first.counts.requests, 0)

  const second = await contextTool.execute({ project: fresh }, exec)
  assert.equal(second.ok, true)
  assert.equal(second.project.id, first.project.id)

  const missing = await contextTool.execute({ project: 'no-such-project-key' }, exec)
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'project_not_found')
})

test('failed sends put the status, error and response preview in the summary', async () => {
  const send = tools.get('http_visual_send')
  const failed = await send.execute({
    project: workspace,
    url: targetBase + '/fail',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'assertion_failed')
  assert.equal(failed.failure.status, 500)
  assert.match(failed.failure.bodyPreview, /boom/)
  assert.equal(failed.details.failedAssertions.length, 1)
  assert.match(failed.summary, /失败: \[assertion_failed\]/)
  assert.match(failed.summary, /状态: 500/)
  assert.match(failed.summary, /响应正文:/)
  assert.match(failed.summary, /boom/)

  const expected = await send.execute({
    project: workspace,
    url: targetBase + '/fail',
    assertions: [{ type: 'status', op: 'eq', expected: '500' }],
  }, exec)
  assert.equal(expected.ok, true)
  assert.equal(expected.expectedHttpFailure, true)
  assert.equal(expected.failure, null)
  assert.doesNotMatch(expected.summary, /响应正文/)
})

test('asset tools create, update, run and delete cases and suites', async () => {
  const save = tools.get('http_visual_save')
  const testTool = tools.get('http_visual_test')
  const assets = tools.get('http_visual_assets')
  const historyTool = tools.get('http_visual_history')
  const saved = await save.execute({
    project: workspace,
    name: 'Agent asset request',
    url: targetBase + '/json',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  const requestId = saved.request.id

  const createdCase = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'save',
    input: { name: 'Agent case', requestId },
  }, exec)
  assert.equal(createdCase.ok, true)
  assert.equal(createdCase.case.name, 'Agent case')
  const caseId = createdCase.case.id

  const missingRequest = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'save',
    input: { name: 'No request' },
  }, exec)
  assert.equal(missingRequest.ok, false)
  assert.equal(missingRequest.code, 'request_id_required')

  const cases = await assets.execute({ project: workspace, kind: 'case', action: 'list' }, exec)
  assert.equal(cases.ok, true)
  assert.ok(cases.cases.some((item) => item.id === caseId))

  const updatedCase = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'update',
    id: caseId,
    input: { name: 'Agent case v2' },
  }, exec)
  assert.equal(updatedCase.ok, true)
  assert.equal(updatedCase.case.name, 'Agent case v2')

  const createdSuite = await assets.execute({
    project: workspace,
    kind: 'suite',
    action: 'save',
    input: { name: 'Agent suite', steps: [{ caseId }] },
  }, exec)
  assert.equal(createdSuite.ok, true)
  assert.equal(createdSuite.suite.name, 'Agent suite')
  const suiteId = createdSuite.suite.id

  const updatedSuite = await assets.execute({
    project: workspace,
    kind: 'suite',
    action: 'update',
    id: suiteId,
    input: { name: 'Agent suite v2' },
  }, exec)
  assert.equal(updatedSuite.ok, true)
  assert.equal(updatedSuite.suite.name, 'Agent suite v2')

  const runSuite = await testTool.execute({ project: workspace, action: 'run', suite: suiteId }, exec)
  assert.equal(runSuite.ok, true)
  assert.match(runSuite.runId, /^run_/)

  const runCase = await testTool.execute({ project: workspace, action: 'run', case: caseId }, exec)
  assert.equal(runCase.ok, true)
  assert.match(runCase.runId, /^run_/)

  const sent = await tools.get('http_visual_send').execute({ project: workspace, requestId }, exec)
  assert.equal(sent.ok, true)
  const replayed = await tools.get('http_visual_send').execute({ project: workspace, historyId: sent.historyId, select: 'summary' }, exec)
  assert.equal(replayed.ok, true)
  assert.equal(replayed.replay.from, 'request')
  assert.equal(replayed.replay.sourceHistoryId, sent.historyId)

  const promoted = await assets.execute({ project: workspace, kind: 'request', action: 'promote', historyId: sent.historyId, name: 'Promoted by agent' }, exec)
  assert.equal(promoted.ok, true)
  assert.equal(promoted.request.name, 'Promoted by agent')

  const suites = await assets.execute({ project: workspace, kind: 'suite', action: 'list' }, exec)
  assert.equal(suites.ok, true)
  assert.ok(suites.suites.some((item) => item.id === suiteId))

  const history = await historyTool.execute({ project: workspace, action: 'list', limit: 5 }, exec)
  assert.equal(history.ok, true)
  assert.ok(history.entries.length > 0)
  assert.ok(history.entries.some((item) => item.id === sent.historyId))
  const historyEntry = history.entries.find((item) => item.id === sent.historyId)
  assert.equal(historyEntry.response, undefined)
  assert.equal(historyEntry.request.headers, undefined)
  assert.equal(typeof historyEntry.request.name, 'string')

  const deniedCase = await assets.execute({ project: workspace, kind: 'case', action: 'delete', id: caseId }, exec)
  assert.equal(deniedCase.ok, false)
  assert.equal(deniedCase.code, 'confirm_required')
  const deletedCase = await assets.execute({ project: workspace, kind: 'case', action: 'delete', id: caseId, confirm: true }, exec)
  assert.equal(deletedCase.ok, true)
  assert.ok(deletedCase.affectedSuites.some((item) => item.id === suiteId))
  const affectedSuite = deletedCase.affectedSuites.find((item) => item.id === suiteId)
  assert.equal(affectedSuite.steps.length, 1)
  assert.equal(affectedSuite.steps[0].disabled, true)
  assert.equal(affectedSuite.steps[0].keptRequest, false)

  const deniedSuite = await assets.execute({ project: workspace, kind: 'suite', action: 'delete', id: suiteId }, exec)
  assert.equal(deniedSuite.ok, false)
  assert.equal(deniedSuite.code, 'confirm_required')
  const deletedSuite = await assets.execute({ project: workspace, kind: 'suite', action: 'delete', id: suiteId, confirm: true }, exec)
  assert.equal(deletedSuite.ok, true)
})

test('flow and test tools refuse ambiguous or cross-project scopes', async () => {
  const save = tools.get('http_visual_save')
  const flowTool = tools.get('http_visual_flow')
  const testTool = tools.get('http_visual_test')
  const assets = tools.get('http_visual_assets')
  const sendTool = tools.get('http_visual_send')
  const otherWorkspace = path.join(root, 'scope-other')
  const other = await save.execute({
    project: otherWorkspace,
    name: 'Scope other request',
    method: 'GET',
    url: targetBase + '/json',
  }, exec)
  assert.equal(other.ok, true)

  const crossSend = await sendTool.execute({ project: workspace, requestId: other.request.id }, exec)
  assert.equal(crossSend.ok, false)
  assert.equal(crossSend.code, 'request_project_mismatch')

  const unscopedSend = await sendTool.execute({ requestId: other.request.id }, exec)
  assert.equal(unscopedSend.ok, false)
  assert.equal(unscopedSend.code, 'project_required')

  const dryCross = await sendTool.execute({ project: workspace, requestId: other.request.id, dryRun: true }, exec)
  assert.equal(dryCross.ok, false)
  assert.equal(dryCross.code, 'request_project_mismatch')

  const bothTargets = await testTool.execute({ project: workspace, action: 'run', case: 'case-a', suite: 'suite-b' }, exec)
  assert.equal(bothTargets.ok, false)
  assert.equal(bothTargets.code, 'invalid_arguments')

  const crossFlow = await flowTool.execute({
    project: workspace,
    action: 'save',
    name: 'Cross-project flow',
    steps: [{ requestId: other.request.id }],
  }, exec)
  assert.equal(crossFlow.ok, false)
  assert.equal(crossFlow.code, 'request_project_mismatch')

  const unscopedFlow = await flowTool.execute({
    action: 'save',
    name: 'Unscoped flow',
    steps: [{ requestId: other.request.id }],
  }, exec)
  assert.equal(unscopedFlow.ok, false)
  assert.equal(unscopedFlow.code, 'project_required')

  const typo = await testTool.execute({ action: 'list', project: 'missing-scope-project' }, exec)
  assert.equal(typo.ok, false)
  assert.equal(typo.code, 'project_not_found')
  const allReport = await testTool.execute({ action: 'report', project: 'all', runId: 'run_unused' }, exec)
  assert.equal(allReport.ok, false)
  assert.equal(allReport.code, 'project_required')

  const suite = await assets.execute({
    project: otherWorkspace,
    kind: 'suite',
    action: 'save',
    input: { name: 'Other scope suite', steps: [{ requestId: other.request.id }] },
  }, exec)
  assert.equal(suite.ok, true)
  const runOther = await testTool.execute({ project: otherWorkspace, action: 'run', suite: suite.suite.id }, exec)
  assert.equal(runOther.ok, true)
  const crossReport = await testTool.execute({ project: workspace, action: 'report', runId: runOther.runId }, exec)
  assert.equal(crossReport.ok, false)
  assert.equal(crossReport.code, 'run_project_mismatch')
})

test('history reads evidence without sending or writing', async () => {
  const history = tools.get('http_visual_history')
  const send = tools.get('http_visual_send')
  const before = await history.execute({ project: workspace, limit: 100 }, exec)
  assert.equal(before.ok, true)
  const hits = targetHits
  const sent = await send.execute({ project: workspace, url: targetBase + '/json?ev=1', sessionId: 'sess_tools' }, exec)
  assert.equal(sent.ok, true)
  assert.ok(sent.next && sent.next.historyId === sent.historyId)
  const hitsAfterSend = targetHits
  const entry = await history.execute({ project: workspace, action: 'get', id: sent.historyId, maxBodyChars: 5 }, exec)
  assert.equal(entry.ok, true)
  assert.equal(entry.entry.id, sent.historyId)
  assert.equal(entry.entry.tool, 'http_visual_send')
  assert.equal(entry.entry.response.status, 200)
  assert.match(entry.entry.response.bodySha256, /^[0-9a-f]{64}$/)
  assert.ok(entry.entry.response.bodyBytes > 0)
  assert.match(entry.entry.requestFingerprint, /^v3:[0-9a-f]{64}$/)
  assert.equal(targetHits, hitsAfterSend)
  const fields = await history.execute({ project: workspace, action: 'get', id: sent.historyId, fields: ['id', 'status'] }, exec)
  assert.deepEqual(Object.keys(fields.entry).sort(), ['id', 'status'])
  const byCall = await history.execute({ project: workspace, q: sent.callId }, exec)
  assert.ok(byCall.entries.some((item) => item.id === sent.historyId))
  const session = await history.execute({ project: workspace, action: 'session', sessionId: 'sess_tools' }, exec)
  assert.ok(session.entries.length > 0)
  assert.ok(session.entries.every((item) => item.sessionId === 'sess_tools'))
  const missing = await history.execute({ project: workspace, action: 'get', id: 'h_missing' }, exec)
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'history_not_found')
  const after = await history.execute({ project: workspace, limit: 100 }, exec)
  assert.equal(after.total, before.total + 1)
  assert.equal(targetHits, hitsAfterSend)
})

test('send supports projections, dry runs and idempotency', async () => {
  const send = tools.get('http_visual_send')
  const hits = targetHits
  const dry = await send.execute({
    project: workspace,
    method: 'POST',
    url: targetBase + '/json?dry=1',
    body: { a: 1 },
    dryRun: true,
  }, exec)
  assert.equal(dry.ok, true)
  assert.equal(dry.dryRun, true)
  assert.equal(dry.historyId, null)
  assert.equal(dry.next, null)
  assert.equal(dry.result.response, null)
  assert.match(dry.summary, /Dry run/)
  assert.equal(targetHits, hits)

  const idemHits = targetHits
  const first = await send.execute({ project: workspace, url: targetBase + '/json?idem=1', idempotencyKey: 'idem-tools-1' }, exec)
  const again = await send.execute({ project: workspace, url: targetBase + '/json?idem=1', idempotencyKey: 'idem-tools-1' }, exec)
  assert.equal(first.ok, true)
  assert.equal(again.ok, true)
  assert.equal(again.idempotent, true)
  assert.equal(again.historyId, first.historyId)
  assert.equal(targetHits, idemHits + 1)
  const conflict = await send.execute({ project: workspace, url: targetBase + '/large', idempotencyKey: 'idem-tools-1' }, exec)
  assert.equal(conflict.ok, false)
  assert.equal(conflict.code, 'idempotency_conflict')

  // A history row written by 0.14.0 carries a v2 fingerprint. Upgrading must
  // reuse that evidence rather than turning the same request into a conflict.
  const v2Hits = targetHits
  const v2First = await send.execute({ project: workspace, url: targetBase + '/json?v2=1', idempotencyKey: 'idem-v2-compat' }, exec)
  assert.equal(v2First.ok, true)
  const stored = loadStore()
  const v2Entry = stored.history.find((item) => item.idempotencyKey === 'idem-v2-compat')
  assert.ok(v2Entry)
  const oldFingerprint = v2Fingerprint(v2Entry.request, { environmentId: '', variables: {} })
  await mutate((draft) => {
    const target = draft.history.find((item) => item.id === v2Entry.id)
    target.requestFingerprint = oldFingerprint
    return { ok: true }
  }, { domains: ['history'] })
  const v2Again = await send.execute({ project: workspace, url: targetBase + '/json?v2=1', idempotencyKey: 'idem-v2-compat' }, exec)
  assert.equal(v2Again.ok, true)
  assert.equal(v2Again.idempotent, true)
  assert.equal(v2Again.historyId, v2First.historyId)
  assert.equal(targetHits, v2Hits + 1)

  // A 0.14.0 row has no environment revision. Once an environment is active,
  // that evidence cannot be treated as fresh; the same key must conflict.
  const projectRow = loadStore().projects.find((item) => item.id === v2Entry.projectId)
  const previousActive = projectRow.activeEnvironmentId || ''
  const createdEnv = await createEnvironment(workspace, { name: 'Idempotency env', variables: [{ key: 'tenant', value: 'a' }] }, workspace)
  await activateEnvironment(projectRow.id, createdEnv.environment.id)
  const envFirst = await send.execute({ project: workspace, url: targetBase + '/json?v2rev=1', idempotencyKey: 'idem-v2-norev' }, exec)
  assert.equal(envFirst.ok, true)
  const envStored = loadStore().history.find((item) => item.idempotencyKey === 'idem-v2-norev')
  const envFingerprint = v2Fingerprint(envStored.request, { environmentId: createdEnv.environment.id, variables: {} })
  await mutate((draft) => {
    const target = draft.history.find((item) => item.id === envStored.id)
    target.requestFingerprint = envFingerprint
    target.environment = { id: createdEnv.environment.id, name: createdEnv.environment.name }
    return { ok: true }
  }, { domains: ['history'] })
  const envConflict = await send.execute({ project: workspace, url: targetBase + '/json?v2rev=1', idempotencyKey: 'idem-v2-norev' }, exec)
  assert.equal(envConflict.ok, false)
  assert.equal(envConflict.code, 'idempotency_conflict')
  await activateEnvironment(projectRow.id, previousActive)

  const summary = await send.execute({ project: workspace, url: targetBase + '/large', select: 'summary' }, exec)
  assert.equal(summary.ok, true)
  assert.equal(summary.result.response.bodyText, undefined)
  assert.equal(summary.result.response.bodyOmitted, true)
  assert.equal(summary.result.request.headers, undefined)

  const headers = await send.execute({ project: workspace, url: targetBase + '/large', select: 'headers' }, exec)
  assert.equal(headers.ok, true)
  assert.equal(headers.result.response.bodyText, '')
  assert.equal(headers.result.response.bodyOmitted, true)
  assert.ok(Array.isArray(headers.result.response.headers))

  const body = await send.execute({ project: workspace, url: targetBase + '/large', select: 'body', maxBodyChars: 10 }, exec)
  assert.equal(body.ok, true)
  assert.equal(body.result.response.bodyText.length, 10)
  assert.equal(body.result.response.bodyClipped, true)
  assert.equal(body.result.response.headers.length, 0)

  const only = await send.execute({
    project: workspace,
    url: targetBase + '/json?fields=1',
    fields: ['result.response.status', 'historyId', 'ok'],
  }, exec)
  assert.deepEqual(Object.keys(only).sort(), ['historyId', 'ok', 'result', 'summary'])
  assert.equal(only.result.response.status, 200)
})

test('assets manages requests, cases and suites end to end', async () => {
  const assets = tools.get('http_visual_assets')
  const sendTool = tools.get('http_visual_send')
  const saved = await assets.execute({
    project: workspace,
    kind: 'request',
    action: 'save',
    input: {
      name: 'Assets request',
      method: 'GET',
      url: targetBase + '/json',
      headers: { 'X-Test': 'one' },
      params: { page: '2' },
      variables: { apiKey: 'asset-secret' },
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  }, exec)
  assert.equal(saved.ok, true)
  assert.match(saved.request.id, /^r_/)
  assert.equal(saved.request.headers.find((row) => row.key === 'X-Test').value, 'one')
  assert.equal(saved.request.params.find((row) => row.key === 'page').value, '2')
  assert.equal(saved.request.variables.find((row) => row.key === 'apiKey').value, 'asset-secret')
  const requestId = saved.request.id

  const requests = await assets.execute({ project: workspace, kind: 'request', q: 'Assets request' }, exec)
  assert.equal(requests.ok, true)
  assert.ok(requests.requests.some((item) => item.id === requestId))
  const request = await assets.execute({ project: workspace, kind: 'request', action: 'get', id: requestId }, exec)
  assert.equal(request.ok, true)
  assert.equal(request.request.name, 'Assets request')
  const renamed = await assets.execute({ project: workspace, kind: 'request', action: 'update', id: requestId, input: { name: 'Assets request v2' } }, exec)
  assert.equal(renamed.ok, true)
  assert.equal(renamed.request.name, 'Assets request v2')

  const createdCase = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'save',
    input: { name: 'Assets case', requestId },
  }, exec)
  assert.equal(createdCase.ok, true)
  const caseId = createdCase.case.id
  const gotCase = await assets.execute({ project: workspace, kind: 'case', action: 'get', id: caseId }, exec)
  assert.equal(gotCase.ok, true)
  assert.equal(gotCase.case.requestId, requestId)
  const cases = await assets.execute({ project: workspace, kind: 'case', q: 'Assets case' }, exec)
  assert.equal(cases.ok, true)
  assert.ok(cases.cases.some((item) => item.id === caseId))

  const createdSuite = await assets.execute({
    project: workspace,
    kind: 'suite',
    action: 'save',
    input: { name: 'Assets suite', steps: [{ caseId }] },
  }, exec)
  assert.equal(createdSuite.ok, true)
  const suiteId = createdSuite.suite.id
  const gotSuite = await assets.execute({ project: workspace, kind: 'suite', action: 'get', id: suiteId }, exec)
  assert.equal(gotSuite.ok, true)
  assert.equal(gotSuite.suite.steps.length, 1)
  const updatedSuite = await assets.execute({ project: workspace, kind: 'suite', action: 'update', id: suiteId, input: { name: 'Assets suite v2' } }, exec)
  assert.equal(updatedSuite.ok, true)
  assert.equal(updatedSuite.suite.name, 'Assets suite v2')
  const suites = await assets.execute({ project: workspace, kind: 'suite', q: 'Assets suite' }, exec)
  assert.equal(suites.ok, true)
  assert.ok(suites.suites.some((item) => item.id === suiteId))

  const sent = await tools.get('http_visual_send').execute({ project: workspace, url: targetBase + '/json?promote=1' }, exec)
  const promoted = await assets.execute({ project: workspace, kind: 'request', action: 'promote', historyId: sent.historyId, name: 'Promoted asset' }, exec)
  assert.equal(promoted.ok, true)
  assert.equal(promoted.request.name, 'Promoted asset')
  assert.equal(promoted.historyId, sent.historyId)

  const deniedSuite = await assets.execute({ project: workspace, kind: 'suite', action: 'delete', id: suiteId }, exec)
  assert.equal(deniedSuite.ok, false)
  assert.equal(deniedSuite.code, 'confirm_required')
  const otherWorkspace = path.join(root, 'other-assets')
  const seed = await sendTool.execute({ project: otherWorkspace, url: targetBase + '/json?other-seed=1' }, exec)
  assert.equal(seed.ok, true)
  const otherRequest = await assets.execute({
    project: otherWorkspace,
    kind: 'request',
    action: 'save',
    input: { name: 'Other project request', method: 'GET', url: targetBase + '/json?other=1' },
  }, exec)
  assert.equal(otherRequest.ok, true)
  const foreign = await assets.execute({ project: workspace, kind: 'request', action: 'get', id: otherRequest.request.id }, exec)
  assert.equal(foreign.ok, false)
  assert.equal(foreign.code, 'asset_project_mismatch')
  const foreignDelete = await assets.execute({ project: workspace, kind: 'request', action: 'delete', id: otherRequest.request.id, confirm: true }, exec)
  assert.equal(foreignDelete.ok, false)
  assert.equal(foreignDelete.code, 'asset_project_mismatch')
  const allScopeRead = await assets.execute({ project: 'all', kind: 'request', action: 'get', id: otherRequest.request.id }, exec)
  assert.equal(allScopeRead.ok, false)
  assert.equal(allScopeRead.code, 'project_required')
  const allScopeHistory = await assets.execute({ project: 'all', kind: 'request', action: 'save', historyId: sent.historyId }, exec)
  assert.equal(allScopeHistory.ok, false)
  assert.equal(allScopeHistory.code, 'project_required')
  const historyTool = tools.get('http_visual_history')
  const foreignHistory = await historyTool.execute({ project: workspace, action: 'get', id: seed.historyId }, exec)
  assert.equal(foreignHistory.ok, false)
  assert.equal(foreignHistory.code, 'history_project_mismatch')
  const unscopedHistory = await historyTool.execute({ action: 'get', id: seed.historyId }, exec)
  assert.equal(unscopedHistory.ok, false)
  assert.equal(unscopedHistory.code, 'project_required')
  const foreignReplay = await sendTool.execute({ project: workspace, historyId: seed.historyId }, exec)
  assert.equal(foreignReplay.ok, false)
  assert.equal(foreignReplay.code, 'history_project_mismatch')
  const allScopeReplay = await sendTool.execute({ project: 'all', historyId: seed.historyId }, exec)
  assert.equal(allScopeReplay.ok, false)
  assert.equal(allScopeReplay.code, 'project_required')
  const deletedCase = await assets.execute({ project: workspace, kind: 'case', action: 'delete', id: caseId, confirm: true }, exec)
  assert.equal(deletedCase.ok, true)
  assert.ok(deletedCase.affectedSuites.some((item) => item.id === suiteId))
  const deletedSuite = await assets.execute({ project: workspace, kind: 'suite', action: 'delete', id: suiteId, confirm: true }, exec)
  assert.equal(deletedSuite.ok, true)
  const deletedRequest = await assets.execute({ project: workspace, kind: 'request', action: 'delete', id: requestId, confirm: true }, exec)
  assert.equal(deletedRequest.ok, true)
})

test('send results and asset updates mask custom assertion values', async () => {
  const assets = tools.get('http_visual_assets')
  const send = tools.get('http_visual_send')

  const saved = await assets.execute({
    project: workspace,
    kind: 'request',
    action: 'save',
    input: {
      name: 'Masked assertion request',
      method: 'GET',
      url: targetBase + '/json',
      assertions: [
        { type: 'status', op: 'eq', expected: '200' },
        { type: 'header', op: 'eq', header: 'Authorization', expected: 'Bearer raw-token' },
      ],
    },
  }, exec)
  assert.equal(saved.ok, true, JSON.stringify(saved))
  assert.equal(saved.request.assertions[1].expected, '***')
  const requestId = saved.request.id

  const failed = await send.execute({ project: workspace, requestId }, exec)
  assert.equal(failed.ok, false, JSON.stringify(failed))
  assert.equal(failed.code, 'assertion_failed')
  const onlyHeader = failed.failure.assertionFailures.filter((item) => item.type === 'header')
  assert.equal(onlyHeader.length, 1)
  assert.equal(onlyHeader[0].expected, '***')
  assert.equal(failed.details.failedAssertions.find((item) => item.type === 'header').expected, '***')
  assert.doesNotMatch(failed.summary, /Bearer raw-token/)
  assert.doesNotMatch(JSON.stringify(failed), /Bearer raw-token/)

  const createdCase = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'save',
    input: {
      name: 'Masked assertion case',
      requestId,
      assertions: [{ type: 'header', op: 'eq', header: 'Authorization', expected: 'Bearer case-token' }],
    },
  }, exec)
  assert.equal(createdCase.ok, true, JSON.stringify(createdCase))
  assert.equal(createdCase.case.assertions[0].expected, '***')
  const updatedCase = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'update',
    id: createdCase.case.id,
    input: { assertions: createdCase.case.assertions },
  }, exec)
  assert.equal(updatedCase.ok, true, JSON.stringify(updatedCase))
  assert.equal(updatedCase.case.assertions[0].expected, '***')
  const rawCase = loadStore().cases.find((item) => item.id === createdCase.case.id)
  assert.equal(rawCase.assertions[0].expected, 'Bearer case-token')

  const createdSuite = await assets.execute({
    project: workspace,
    kind: 'suite',
    action: 'save',
    input: {
      name: 'Masked assertion suite',
      steps: [{ caseId: createdCase.case.id, assertions: [{ type: 'header', op: 'eq', header: 'Authorization', expected: 'Bearer suite-token' }] }],
    },
  }, exec)
  assert.equal(createdSuite.ok, true, JSON.stringify(createdSuite))
  const suiteStep = createdSuite.suite.steps[0]
  assert.equal(suiteStep.assertions[0].expected, '***')
  const updatedSuite = await assets.execute({
    project: workspace,
    kind: 'suite',
    action: 'update',
    id: createdSuite.suite.id,
    input: { steps: [{ id: suiteStep.id, caseId: suiteStep.caseId, assertions: suiteStep.assertions }] },
  }, exec)
  assert.equal(updatedSuite.ok, true, JSON.stringify(updatedSuite))
  assert.equal(updatedSuite.suite.steps[0].assertions[0].expected, '***')
  const rawSuite = loadStore().suites.find((item) => item.id === createdSuite.suite.id)
  assert.equal(rawSuite.steps[0].assertions[0].expected, 'Bearer suite-token')

  const unmatchable = await assets.execute({
    project: workspace,
    kind: 'case',
    action: 'update',
    id: createdCase.case.id,
    input: { assertions: [{ type: 'header', op: 'eq', header: 'X-Api-Key', expected: '***' }] },
  }, exec)
  assert.equal(unmatchable.ok, false)
  assert.equal(unmatchable.code, 'masked_value_unresolved')

  await assets.execute({ project: workspace, kind: 'suite', action: 'delete', id: createdSuite.suite.id, confirm: true }, exec)
  await assets.execute({ project: workspace, kind: 'case', action: 'delete', id: createdCase.case.id, confirm: true }, exec)
  await assets.execute({ project: workspace, kind: 'request', action: 'delete', id: requestId, confirm: true }, exec)
})

test('agent tools replay evidence, guard scope and hand off deprecated actions', async () => {
  const send = tools.get('http_visual_send')
  const assets = tools.get('http_visual_assets')
  const history = tools.get('http_visual_history')

  const first = await send.execute({ project: workspace, url: targetBase + '/json?replay=1', select: 'summary', next: false }, exec)
  assert.equal(first.ok, true)
  const replay = await send.execute({ project: workspace, historyId: first.historyId, select: 'summary', maxBodyChars: 5 }, exec)
  assert.equal(replay.ok, true, JSON.stringify(replay))
  assert.equal(replay.replay.from, 'snapshot')
  assert.equal(replay.result.response.status, 200)
  assert.equal(replay.result.response.bodyOmitted, true)
  assert.notEqual(replay.historyId, first.historyId)

  const missing = await send.execute({
    project: workspace,
    url: targetBase + '/json?fields=1',
    fields: ['historyId', 'result.response.nope'],
  }, exec)
  assert.equal(missing.ok, true)
  assert.deepEqual(missing.fieldsMissing, ['result.response.nope'])

  const fromHistory = await assets.execute({
    project: workspace,
    kind: 'request',
    action: 'save',
    historyId: first.historyId,
    name: 'Evidence asset',
  }, exec)
  assert.equal(fromHistory.ok, true)
  assert.equal(fromHistory.historyId, first.historyId)
  assert.ok(String(fromHistory.request.id).startsWith('r_'))

  const deprecated = await tools.get('http_visual_test').execute({ project: workspace, action: 'replay', historyId: first.historyId }, exec)
  assert.equal(deprecated.ok, false)
  assert.equal(deprecated.code, 'deprecated_action')
  assert.match(deprecated.error, /不再执行/)
  assert.match(deprecated.error, /http_visual_send historyId/)
  assert.equal(deprecated.result, undefined)

  const bare = await history.execute({ action: 'list' }, exec)
  assert.equal(bare.ok, false)
  assert.equal(bare.code, 'project_required')
})

