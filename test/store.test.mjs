import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeTempRoot } from './helpers.mjs'

const root = makeTempRoot('hrv-store-')
process.env.DSH_HOME = join(root, 'dsh')
process.env.DSH_HTTP_VISUAL_DIR = join(root, 'data')
mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

const store = await import('../src/host/store.js')
const service = await import('../src/host/service.js')

test('store trimming removes the oldest evidence and keeps a floor', () => {
  const history = []
  for (let i = 0; i < 60; i += 1) {
    history.push({
      id: 'h_' + String(i).padStart(4, '0'),
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      response: { bodyText: 'y'.repeat(500) },
    })
  }
  const historyTrim = store.trimStoreForSize({ projects: [], history, flowRuns: [] }, 10000)
  assert.equal(historyTrim.removedHistory, 10)
  assert.equal(historyTrim.store.history.length, 50)
  assert.equal(historyTrim.overLimit, true)
  assert.equal(historyTrim.store.history[0].id, 'h_0010')

  const runs = []
  for (let i = 0; i < 100; i += 1) {
    runs.push({
      id: 'run-' + String(i).padStart(3, '0'),
      startedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      payload: 'x'.repeat(500),
    })
  }
  const runTrim = store.trimStoreForSize({ projects: [], history: [], flowRuns: runs }, 30000)
  assert.ok(runTrim.removedRuns > 0)
  assert.ok(runTrim.store.flowRuns.length >= 20)
  assert.equal(runTrim.overLimit, false)
  assert.ok(runTrim.bytes <= 30000)
  assert.equal(runTrim.bytes, Buffer.byteLength(JSON.stringify(runTrim.store, null, 2) + '\n', 'utf8'))
  assert.equal(runTrim.store.flowRuns.at(-1).id, 'run-099')
})

test('hard-cap rescue may drop below the soft evidence floor', () => {
  const history = []
  for (let i = 0; i < 60; i += 1) {
    history.push({ id: 'h_' + String(i).padStart(4, '0'), createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), response: { bodyText: 'y'.repeat(500) } })
  }
  const rescued = store.trimStoreForSize({ projects: [], history, flowRuns: [] }, 1000, { allowBelowFloor: true })
  assert.ok(rescued.store.history.length < 50)
  assert.equal(rescued.overLimit, false)
})

test('unreadable store returns 503 and keeps the original file', () => {
  store.resetStoreForTests()
  const file = store.storeFile()
  writeFileSync(file, '{ not valid json')
  store.resetStoreForTests()
  assert.throws(
    () => store.loadStore({ reload: true }),
    (error) => {
      assert.equal(error.code, 'store_unreadable')
      assert.equal(error.status, 503)
      assert.equal(error.details.path, file)
      return true
    },
  )
  assert.equal(existsSync(file), true)
  assert.equal(readFileSync(file, 'utf8'), '{ not valid json')
  assert.ok(String(store.lastStoreError()).length > 0)
  writeFileSync(file, JSON.stringify(store.emptyStore()))
  store.resetStoreForTests()
})

test('a store that cannot shrink below the hard cap is rejected with 413', async () => {
  store.resetStoreForTests()
  const huge = 'x'.repeat(17 * 1024 * 1024)
  await assert.rejects(
    store.mutate((state) => {
      state.projects.push({
        id: 'p_huge', name: 'Huge', path: 'C:/huge',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        settings: {}, collections: [], environments: [], cases: [], suites: [], reports: [],
        variables: [], apiKey: huge,
      })
    }),
    (error) => {
      assert.equal(error.code, 'store_too_large')
      assert.equal(error.status, 413)
      assert.ok(error.details.bytes > 16 * 1024 * 1024)
      return true
    },
  )
  store.resetStoreForTests()
})

test('empty store starts at revision 0 with current schema', () => {
  store.resetStoreForTests()
  const current = store.loadStore()
  assert.equal(current.schemaVersion, store.SCHEMA_VERSION)
  assert.equal(current.revision, 0)
  assert.deepEqual(current.projects, [])
  assert.equal(store.storeStats().projects, 0)
})

test('project and request CRUD enforce duplicate names and revision conflicts', async () => {
  const projectDir = join(root, 'proj-a')
  mkdirSync(projectDir, { recursive: true })
  const ensured = await service.ensureProjectByCwd(projectDir)
  assert.equal(ensured.created, true)
  assert.equal(ensured.project.name, 'proj-a')

  const created = await service.createRequest({
    projectRef: ensured.project.id,
    input: {
      name: '获取用户',
      method: 'GET',
      url: 'https://example.com/users/{{id}}',
      purpose: '查询用户详情',
      expectation: '200 且返回 id',
      variables: [{ key: 'id', value: '1' }],
    },
  })
  assert.equal(created.request.name, '获取用户')
  assert.equal(created.request.method, 'GET')

  await assert.rejects(
    () => service.createRequest({ projectRef: ensured.project.id, input: { name: '获取用户', url: 'https://example.com/other' } }),
    (error) => {
      assert.equal(error.code, 'duplicate_name')
      assert.equal(error.status, 409)
      assert.equal(error.details.id, created.request.id)
      return true
    },
  )

  await assert.rejects(
    () => service.updateRequest(created.request.id, { baseRev: 999, url: 'https://example.com/v2' }),
    (error) => {
      assert.equal(error.code, 'conflict')
      assert.equal(error.status, 409)
      return true
    },
  )

  const updated = await service.updateRequest(created.request.id, { baseRev: created.request.rev, url: 'https://example.com/v2' })
  assert.equal(updated.request.rev, created.request.rev + 1)
  assert.equal(updated.request.url, 'https://example.com/v2')
  const reloaded = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(reloaded.rev, updated.request.rev)
  const second = await service.updateRequest(created.request.id, { baseRev: reloaded.rev, url: 'https://example.com/v3' })
  assert.equal(second.request.rev, reloaded.rev + 1)
  assert.equal(second.request.url, 'https://example.com/v3')
})

test('public projections mask secrets but raw storage keeps them', async () => {
  const current = store.loadStore()
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '带密钥',
      url: 'https://example.com/secure',
      headers: [
        { key: 'Authorization', value: 'Bearer abc123' },
        { key: 'X-Auth', value: '{{token}}' },
      ],
      auth: { type: 'bearer', token: 'tok-123456' },
      variables: [{ key: 'apiKey', value: 'secret-value', secret: true }],
    },
  })
  assert.equal(created.request.auth.token, '***')
  const secretVariable = created.request.variables.find((item) => item.key === 'apiKey')
  assert.equal(secretVariable.value, '')
  assert.equal(secretVariable.masked, true)
  const authHeader = created.request.headers.find((item) => item.key.toLowerCase() === 'authorization')
  assert.equal(authHeader.value, '***')
  const templateHeader = created.request.headers.find((item) => item.key.toLowerCase() === 'x-auth')
  assert.equal(templateHeader.value, '{{token}}')

  const raw = store.loadStore({ reload: true })
  const stored = raw.requests.find((item) => item.id === created.request.id)
  assert.equal(stored.auth.token, 'tok-123456')
  assert.equal(stored.variables.find((item) => item.key === 'apiKey').value, 'secret-value')
})

test('URL redaction masks credentials without breaking normal resource paths', async () => {
  const util = await import('../src/host/util.js')
  assert.equal(util.redactUrl('https://example.com/services/healthcheck'), 'https://example.com/services/healthcheck')
  assert.equal(util.redactUrl('https://example.com/v1/projects/01H8X9Y2Z3ABCDEF'), 'https://example.com/v1/projects/01H8X9Y2Z3ABCDEF')
  assert.equal(util.redactUrl('https://example.com/commits/0123456789abcdef0123456789abcdef01234567'), 'https://example.com/commits/0123456789abcdef0123456789abcdef01234567')
  assert.equal(util.redactUrl('https://user:pass@example.com/path'), 'https://***:***@example.com/path')
  assert.equal(util.redactUrl('https://example.com/cb#access_token=secret&state=ok'), 'https://example.com/cb#access_token=***&state=ok')
  assert.equal(util.redactUrl('https://example.com/docs#section'), 'https://example.com/docs#section')
  assert.equal(util.redactUrlTemplate('https://example.com/cb#access_token={{token}}'), 'https://example.com/cb#access_token={{token}}')
  assert.equal(
    util.redactUrl('https://hooks.slack.com/services/' + 'T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX'),
    'https://hooks.slack.com/services/***/***/***',
  )
  assert.equal(util.redactUrl('https://example.com/bot123456:route-secret/send'), 'https://example.com/bot***/send')
  for (const path of ['sk-learn', 'task-management', 'risk-assessment', 'work-items', 'desk-lamp', 'disk-usage']) {
    assert.equal(util.redactUrl('https://example.com/' + path), 'https://example.com/' + path)
  }
  assert.equal(util.redactUrl('https://example.com/sk-live-body-42'), 'https://example.com/***')
  const redaction = await import('../src/host/redaction.js')
  assert.equal(redaction.redactBodyText('sk-learn'), 'sk-learn')
  assert.equal(redaction.redactBodyText('task-management').includes('***'), false)
  assert.equal(redaction.redactBodyText('sk-live-body-42 tok-3').includes('sk-live-body-42'), false)
  assert.equal(redaction.redactBodyText('sk-live-body-42 tok-3').includes('tok-3'), false)
  assert.equal(util.isSensitiveName('accessToken'), true)
  assert.equal(util.isSensitiveName('clientSecret'), true)
  assert.equal(util.isSensitiveName('session_token'), true)
  assert.equal(util.isSensitiveName('X-Amz-Signature'), true)
  assert.equal(util.isSensitiveName('X-Amz-Credential'), true)
  assert.equal(util.isSensitiveName('page'), false)
  assert.equal(util.isSensitiveName('pageToken'), false)
  assert.equal(util.isSensitiveName('nextPageToken'), false)
  assert.equal(util.isSensitiveName('continuationToken'), false)
  assert.equal(util.isSensitiveName('syncToken'), false)
  assert.equal(util.isSensitiveName('x-page-token', ['x-page-token']), true)
  assert.equal(util.redactUrl('https://example.com/login?accessToken=a&clientSecret=b&session_token=c&X-Amz-Signature=d&page=2'), 'https://example.com/login?accessToken=***&clientSecret=***&session_token=***&X-Amz-Signature=***&page=2')
  assert.equal(util.redactUrl('https://example.com/list?pageToken=next-page&syncToken=sync-cursor'), 'https://example.com/list?pageToken=next-page&syncToken=sync-cursor')
  assert.equal(util.redactUrlTemplate('https://example.com/bot123456:{{token}}/send'), 'https://example.com/bot123456:{{token}}/send')
  assert.equal(redaction.redactBodyText('{"x-project-token":"body-secret"}', ['x-project-token']).includes('body-secret'), false)
})

test('public request params and history variables mask values but keep templates', async () => {
  const project = store.loadStore({ reload: true }).projects[0]
  const publicRequest = store.publicRequest({
    id: 'r_projection',
    projectId: project.id,
    url: 'https://example.com/secure?token={{token}}',
    params: [{ key: 'api_key', value: 'param-secret' }, { key: 'page', value: '2' }],
    variables: [{ key: 'apiKey', value: 'SUPERSECRET', secret: true }],
    headers: [],
    assertions: [
      { type: 'header', op: 'eq', header: 'Authorization', expected: 'Bearer raw-token' },
      { type: 'status', op: 'eq', expected: '200' },
    ],
  })
  assert.equal(publicRequest.url, 'https://example.com/secure?token={{token}}')
  assert.equal(publicRequest.assertions[0].expected, '***')
  assert.equal(publicRequest.assertions[1].expected, '200')
  assert.equal(publicRequest.params[0].value, '***')
  assert.equal(publicRequest.params[1].value, '2')
  assert.equal(publicRequest.variables[0].value, '')
  assert.equal(publicRequest.variables[0].masked, true)

  const publicHistory = store.publicHistory({
    id: 'h_projection',
    projectId: project.id,
    createdAt: '2026-01-01T00:00:00.000Z',
    url: 'https://example.com/secure?token={{token}}',
    request: {
      url: 'https://example.com/secure?token={{token}}',
      params: [{ key: 'token', value: 'history-param-secret' }],
      variables: [{ key: 'apiKey', value: 'SUPERSECRET', secret: true }],
      headers: [],
      assertions: [],
    },
    response: {
      headers: [{ key: 'Location', value: 'https://example.com/cb?access_token=redirect-secret' }],
      redirects: [],
    },
    assertions: { results: [{ type: 'header', op: 'eq', header: 'Authorization', expected: 'Bearer raw-token', actual: 'Bearer raw-token' }] },
  }, store.loadStore({ reload: true }))
  assert.equal(publicHistory.assertions.results[0].expected, '***')
  assert.equal(publicHistory.assertions.results[0].actual, '***')
  assert.equal(publicHistory.url, 'https://example.com/secure?token={{token}}')
  assert.equal(publicHistory.request.url, 'https://example.com/secure?token={{token}}')
  assert.equal(publicHistory.request.params[0].value, '***')
  assert.equal(publicHistory.request.variables[0].value, '')
  assert.equal(publicHistory.request.variables[0].masked, true)
  assert.match(publicHistory.response.headers[0].value, /access_token=\*\*\*/)
  assert.equal(JSON.stringify(publicHistory).includes('SUPERSECRET'), false)
  assert.equal(JSON.stringify(publicHistory).includes('history-param-secret'), false)
  assert.equal(JSON.stringify(publicHistory).includes('redirect-secret'), false)
})

test('custom sensitive headers mask assertions in every public projection', () => {
  const base = store.loadStore({ reload: true })
  const project = base.projects[0]
  const scoped = {
    ...base,
    projects: base.projects.map((item) => (item.id === project.id
      ? { ...item, settings: { ...item.settings, sensitiveHeaders: ['x-project-token'] } }
      : item)),
  }
  const assertion = { type: 'header', op: 'eq', header: 'X-Project-Token', expected: 'expected-secret' }
  const request = { id: 'r_scoped', projectId: project.id, url: 'https://example.com/x', headers: [], assertions: [assertion] }
  const caseItem = { id: 'case_scoped', projectId: project.id, assertions: [assertion] }
  const suite = { id: 'suite_scoped', projectId: project.id, steps: [{ id: 'step_a', assertions: [assertion] }] }
  const flow = { id: 'flow_scoped', projectId: project.id, steps: [{ id: 'step_a', assertions: [assertion] }] }

  assert.equal(store.publicRequest(request, scoped).assertions[0].expected, '***')
  assert.equal(store.publicCase(caseItem, scoped).assertions[0].expected, '***')
  assert.equal(store.publicSuite(suite, scoped).steps[0].assertions[0].expected, '***')
  assert.equal(store.publicFlow(flow, scoped).steps[0].assertions[0].expected, '***')
  const run = store.publicRun({
    projectId: project.id,
    steps: [{ request: { url: 'https://example.com/x', headers: [], assertions: [assertion] }, response: null, assertions: [assertion] }],
  }, scoped)
  assert.equal(run.steps[0].request.assertions[0].expected, '***')
  assert.equal(run.steps[0].assertions[0].expected, '***')

  const state = store.publicStore({
    ...scoped,
    requests: [...scoped.requests, request],
    cases: [...(scoped.cases || []), caseItem],
    suites: [...(scoped.suites || []), suite],
    flows: [...(scoped.flows || []), flow],
  })
  assert.equal(state.requests.find((item) => item.id === 'r_scoped').assertions[0].expected, '***')
  assert.equal(state.cases.find((item) => item.id === 'case_scoped').assertions[0].expected, '***')
  assert.equal(state.suites.find((item) => item.id === 'suite_scoped').steps[0].assertions[0].expected, '***')
  assert.equal(state.flows.find((item) => item.id === 'flow_scoped').steps[0].assertions[0].expected, '***')
  assert.equal(JSON.stringify(state).includes('expected-secret'), false)
})

test('masked params round-trip through updates and unresolved masks are rejected', async () => {
  const project = store.loadStore({ reload: true }).projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '参数回写',
      url: 'https://example.com/params',
      params: [{ key: 'api_key', value: 'param-secret' }, { key: 'page', value: '2' }],
    },
  })
  assert.equal(created.request.params[0].value, '***')
  const updated = await service.updateRequest(created.request.id, {
    baseRev: created.request.rev,
    params: created.request.params,
  })
  assert.equal(updated.request.params.find((row) => row.key === 'api_key').value, '***')
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(raw.params.find((row) => row.key === 'api_key').value, 'param-secret')
  await assert.rejects(
    () => service.updateRequest(created.request.id, {
      baseRev: updated.request.rev,
      params: [{ key: 'client_secret', value: '***' }],
    }),
    (error) => {
      assert.equal(error.code, 'masked_value_unresolved')
      assert.equal(error.status, 409)
      return true
    },
  )
  await assert.rejects(
    () => service.createRequest({ projectRef: project.id, input: { name: '掩码 URL', url: 'https://example.com/x?token=***' } }),
    (error) => {
      assert.equal(error.code, 'masked_url_unresolved')
      assert.equal(error.status, 409)
      return true
    },
  )
})

test('masked header templates survive a request update round-trip', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '掩码头回写',
      url: 'https://example.com/secure',
      headers: [{ key: 'X-Token', value: 'prefix-{{token}}' }],
    },
  })
  const masked = created.request.headers.find((item) => item.key.toLowerCase() === 'x-token')
  assert.equal(masked.value, '***{{token}}')
  const updated = await service.updateRequest(created.request.id, {
    headers: created.request.headers,
    baseRev: created.request.rev,
  })
  const stillMasked = updated.request.headers.find((item) => item.key.toLowerCase() === 'x-token')
  assert.equal(stillMasked.value, '***{{token}}')
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(raw.headers.find((item) => item.key.toLowerCase() === 'x-token').value, 'prefix-{{token}}')
})

test('duplicate assertion targets restore by position and never cross-write', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '重复断言回写',
      url: 'https://example.com/secure',
      assertions: [
        { type: 'header', header: 'X-Api-Key', op: 'eq', expected: 'key-one' },
        { type: 'header', header: 'X-Api-Key', op: 'contains', expected: 'key-two' },
      ],
    },
  })
  assert.deepEqual(created.request.assertions.map((item) => item.expected), ['***', '***'])
  const updated = await service.updateRequest(created.request.id, {
    assertions: created.request.assertions,
    baseRev: created.request.rev,
  })
  assert.deepEqual(updated.request.assertions.map((item) => item.expected), ['***', '***'])
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.deepEqual(raw.assertions.map((item) => item.expected), ['key-one', 'key-two'])
  assert.deepEqual(raw.assertions.map((item) => item.op), ['eq', 'contains'])
})

test('deleting one of two same-target masked assertions keeps the survivor', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '重复断言删除',
      url: 'https://example.com/secure',
      assertions: [
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' },
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer two' },
      ],
    },
  })
  assert.deepEqual(created.request.assertions.map((item) => item.expected), ['***', '***'])
  assert.equal(new Set(created.request.assertions.map((item) => item.id)).size, 2)
  const updated = await service.updateRequest(created.request.id, {
    assertions: [created.request.assertions[1]],
    baseRev: created.request.rev,
  })
  assert.deepEqual(updated.request.assertions.map((item) => item.expected), ['***'])
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.deepEqual(raw.assertions.map((item) => item.expected), ['Bearer two'])
})

test('deleting a duplicate assertion while appending a different target preserves both', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '重复断言删除并追加',
      url: 'https://example.com/secure',
      assertions: [
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' },
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer two' },
      ],
    },
  })
  const updated = await service.updateRequest(created.request.id, {
    assertions: [created.request.assertions[1], { type: 'status', op: 'eq', expected: '200' }],
    baseRev: created.request.rev,
  })
  assert.deepEqual(updated.request.assertions.map((item) => item.expected), ['***', '200'])
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.deepEqual(raw.assertions.map((item) => item.expected), ['Bearer two', '200'])
  assert.deepEqual(raw.assertions.map((item) => item.type), ['header', 'status'])
})

test('appending a same-target assertion neither inherits nor steals the deleted secret', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '同目标断言追加',
      url: 'https://example.com/secure',
      assertions: [
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' },
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer two' },
      ],
    },
  })
  const updated = await service.updateRequest(created.request.id, {
    assertions: [
      created.request.assertions[1],
      { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer three' },
    ],
    baseRev: created.request.rev,
  })
  assert.deepEqual(updated.request.assertions.map((item) => item.expected), ['***', '***'])
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.deepEqual(raw.assertions.map((item) => item.expected), ['Bearer two', 'Bearer three'])
  assert.equal(new Set(raw.assertions.map((item) => item.id)).size, 2)
})

test('a new same-target assertion that is still masked cannot inherit a stored secret', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '同目标掩码追加',
      url: 'https://example.com/secure',
      assertions: [
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' },
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer two' },
      ],
    },
  })
  await assert.rejects(
    service.updateRequest(created.request.id, {
      assertions: [
        created.request.assertions[1],
        { type: 'header', header: 'Authorization', op: 'eq', expected: '***' },
      ],
      baseRev: created.request.rev,
    }),
    (err) => err.code === 'masked_value_unresolved' && err.status === 409 && err.details.field === 'assertions',
  )
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.deepEqual(raw.assertions.map((item) => item.expected), ['Bearer one', 'Bearer two'])
})

test('create paths reject an unresolved masked assertion', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  await assert.rejects(
    service.createRequest({
      projectRef: project.id,
      input: {
        name: '创建时掩码断言',
        url: 'https://example.com/secure',
        assertions: [{ type: 'header', header: 'Authorization', op: 'eq', expected: '***' }],
      },
    }),
    (err) => err.code === 'masked_value_unresolved' && err.status === 409 && err.details.field === 'assertions',
  )
})

test('legacy assertions get persistent ids on load and remain editable', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: 'Legacy id migration',
      url: 'https://example.com/legacy',
      assertions: [{ type: 'header', header: 'Authorization', op: 'eq', expected: 'legacy-secret' }],
    },
  })
  const file = store.storeFile()
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const target = raw.requests.find((item) => item.id === created.request.id)
  delete target.assertions[0].id
  writeFileSync(file, JSON.stringify(raw, null, 2) + '\n')
  store.resetStoreForTests()
  const first = store.loadStore({ reload: true })
  const firstRaw = first.requests.find((item) => item.id === created.request.id)
  const firstId = firstRaw.assertions[0].id
  assert.match(firstId, /^a_/)
  const persisted = JSON.parse(readFileSync(file, 'utf8')).requests.find((item) => item.id === created.request.id)
  assert.equal(persisted.assertions[0].id, firstId)
  store.resetStoreForTests()
  const second = store.loadStore({ reload: true })
  const secondRaw = second.requests.find((item) => item.id === created.request.id)
  assert.equal(secondRaw.assertions[0].id, firstId)
  const updated = await service.updateRequest(created.request.id, {
    baseRev: secondRaw.rev,
    assertions: store.publicRequest(secondRaw, second).assertions,
  })
  assert.equal(updated.request.assertions[0].expected, '***')
  const finalRaw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(finalRaw.assertions[0].expected, 'legacy-secret')
})

test('legacy history and run snapshots do not trigger id rewrites', () => {
  const file = store.storeFile()
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const projectId = raw.projects[0].id
  raw.requests = []
  raw.cases = []
  raw.suites = []
  raw.flows = []
  raw.history = [{
    id: 'h_legacy_snapshot',
    projectId,
    createdAt: '2026-01-01T00:00:00.000Z',
    request: { url: 'https://example.com/legacy', assertions: [{ type: 'status', op: 'eq', expected: 200 }] },
    assertions: { passed: 0, total: 0, results: [] },
  }]
  raw.flowRuns = [{
    id: 'run_legacy_snapshot',
    targetKind: 'flow',
    steps: [{ request: { url: 'https://example.com/legacy', assertions: [{ type: 'status', op: 'eq', expected: 200 }] } }],
  }]
  writeFileSync(file, JSON.stringify(raw, null, 2) + '\n')
  store.resetStoreForTests()
  store.loadStore({ reload: true })
  const loaded = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(loaded.requests.length, 0)
  assert.equal(loaded.history[0].request.assertions[0].id, undefined)
})
test('case and suite assertions restore by id when a duplicate is deleted and appended', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const request = await service.createRequest({
    projectRef: project.id,
    input: { name: '断言容器引用', url: 'https://example.com/secure' },
  })
  const testCase = await service.createCase({
    projectRef: project.id,
    input: {
      name: '重复断言用例',
      requestId: request.request.id,
      assertions: [
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'case-one' },
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'case-two' },
      ],
    },
  })
  assert.deepEqual(testCase.case.assertions.map((item) => item.expected), ['***', '***'])
  const updatedCase = await service.updateCase(testCase.case.id, {
    baseRev: testCase.case.rev,
    assertions: [
      testCase.case.assertions[1],
      { type: 'header', header: 'Authorization', op: 'eq', expected: 'case-three' },
    ],
  })
  assert.deepEqual(updatedCase.case.assertions.map((item) => item.expected), ['***', '***'])
  const rawCase = store.loadStore({ reload: true }).cases.find((item) => item.id === testCase.case.id)
  assert.deepEqual(rawCase.assertions.map((item) => item.expected), ['case-two', 'case-three'])

  const suite = await service.createSuite({
    projectRef: project.id,
    input: {
      name: '重复断言套件',
      steps: [{
        requestId: request.request.id,
        name: '唯一步骤',
        assertions: [
          { type: 'header', header: 'Authorization', op: 'eq', expected: 'suite-one' },
          { type: 'header', header: 'Authorization', op: 'eq', expected: 'suite-two' },
        ],
      }],
    },
  })
  const publicStep = suite.suite.steps[0]
  assert.deepEqual(publicStep.assertions.map((item) => item.expected), ['***', '***'])
  const updatedSuite = await service.updateSuite(suite.suite.id, {
    baseRev: suite.suite.rev,
    steps: [{
      id: publicStep.id,
      requestId: request.request.id,
      name: publicStep.name,
      assertions: [
        publicStep.assertions[1],
        { type: 'header', header: 'Authorization', op: 'eq', expected: 'suite-three' },
      ],
    }],
  })
  assert.deepEqual(updatedSuite.suite.steps[0].assertions.map((item) => item.expected), ['***', '***'])
  const rawSuite = store.loadStore({ reload: true }).suites.find((item) => item.id === suite.suite.id)
  assert.deepEqual(rawSuite.steps[0].assertions.map((item) => item.expected), ['suite-two', 'suite-three'])
})

test('masked URL round-trip restores the stored credential', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: { name: 'URL credential round-trip', url: 'https://user:pass@example.com/path#access_token=secret' },
  })
  assert.match(created.request.url, /\*\*\*:\*\*\*@example\.com\/path#access_token=\*\*\*/)
  const updated = await service.updateRequest(created.request.id, {
    url: created.request.url,
    baseRev: created.request.rev,
  })
  assert.match(updated.request.url, /#access_token=\*\*\*/)
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(raw.url, 'https://user:pass@example.com/path#access_token=secret')
})

test('URL templates survive a request update and unresolved masks are rejected', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const original = 'https://example.com/login?token={{token}}&page=1'
  const created = await service.createRequest({
    projectRef: project.id,
    input: { name: 'URL template round-trip', url: original },
  })
  assert.equal(created.request.url, original)
  const updated = await service.updateRequest(created.request.id, { name: 'URL template renamed', baseRev: created.request.rev })
  assert.equal(updated.request.url, original)
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(raw.url, original)
  await assert.rejects(
    () => service.updateRequest(created.request.id, { url: 'https://example.com/login?token=***' }),
    (error) => error.code === 'masked_url_unresolved',
  )
})

test('masked assertions restore the stored value and reject unrelated masks', async () => {
  const project = store.loadStore({ reload: true }).projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '断言回写',
      url: 'https://example.com/assert',
      assertions: [
        { type: 'header', op: 'eq', header: 'Authorization', expected: 'Bearer raw-token' },
        { type: 'status', op: 'eq', expected: '200' },
      ],
    },
  })
  assert.equal(created.request.assertions[0].expected, '***')
  assert.equal(created.request.assertions[1].expected, '200')
  const updated = await service.updateRequest(created.request.id, {
    baseRev: created.request.rev,
    assertions: created.request.assertions,
  })
  assert.equal(updated.request.assertions[0].expected, '***')
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(raw.assertions[0].expected, 'Bearer raw-token')
  await assert.rejects(
    () => service.updateRequest(created.request.id, {
      baseRev: updated.request.rev,
      assertions: [{ type: 'header', op: 'eq', header: 'X-Api-Key', expected: '***' }],
    }),
    (error) => {
      assert.equal(error.code, 'masked_value_unresolved')
      assert.equal(error.status, 409)
      assert.equal(error.details.field, 'assertions')
      assert.equal(error.details.index, 0)
      return true
    },
  )
})

test('publicRequest preserves URL templates and publicHistory redacts redirects', () => {
  const templated = store.publicRequest({
    id: 'r_template',
    url: 'https://example.com/login?token={{token}}&page=2',
    headers: [],
    auth: null,
    variables: [],
  })
  assert.equal(templated.url, 'https://example.com/login?token={{token}}&page=2')
  const history = store.publicHistory({
    id: 'h_redirect',
    request: { method: 'GET', url: 'https://example.com/start', headers: [] },
    response: {
      status: 302,
      headers: [],
      redirects: [{ status: 302, from: 'https://example.com/start?token=start-secret', to: 'https://example.com/final?token=redirect-secret' }],
    },
  })
  assert.match(history.response.redirects[0].from, /token=\*\*\*/)
  assert.match(history.response.redirects[0].to, /token=\*\*\*/)
  assert.doesNotMatch(JSON.stringify(history.response.redirects), /start-secret|redirect-secret/)
})

test('publicRun masks x-auth names in variables, urls and extract', () => {
  const run = {
    variables: { 'x-auth': 'plain-a', 'x-token': 'plain-b', ok: 'visible' },
    steps: [{
      url: 'https://example.com/secure?x-auth=plain-a&x-token=plain-b&ok=visible',
      extract: {
        'x-auth': { ok: true, value: 'plain-a', from: 'json' },
        'x-token': { ok: true, value: 'plain-b', from: 'json' },
        token: { ok: true, value: 'plain-c', from: 'json' },
      },
      request: { url: 'https://example.com/secure?x-auth=plain-a', headers: [] },
      response: { headers: [] },
    }],
  }
  const out = store.publicRun(run)
  assert.equal(out.variables['x-auth'], '***')
  assert.equal(out.variables['x-token'], '***')
  assert.equal(out.variables.ok, 'visible')
  assert.match(out.steps[0].url, /x-auth=\*\*\*/)
  assert.match(out.steps[0].url, /x-token=\*\*\*/)
  assert.match(out.steps[0].url, /ok=visible/)
  assert.equal(out.steps[0].extract['x-auth'].value, '***')
  assert.equal(out.steps[0].extract['x-token'].value, '***')
  assert.equal(out.steps[0].extract.token.value, '***')

  const legacy = store.publicRun({
    variables: {},
    steps: [{
      url: '',
      extract: [{ variable: 'x-auth', value: 'plain-a' }, { variable: 'safe', value: 'visible' }],
      request: null,
      response: null,
    }],
  })
  assert.equal(legacy.steps[0].extract[0].value, '***')
  assert.equal(legacy.steps[0].extract[1].value, 'visible')
})

test('publicRequest and publicHistory mask secret query values', () => {
  const request = {
    id: 'r_redact',
    url: 'https://example.com/login?token=plain-a&x-api-key=plain-b&page=2',
    headers: [],
    auth: { type: 'bearer', token: 'plain-c' },
    variables: [],
  }
  const publicValue = store.publicRequest(request)
  assert.match(publicValue.url, /token=\*\*\*/)
  assert.match(publicValue.url, /x-api-key=\*\*\*/)
  assert.match(publicValue.url, /page=2/)
  assert.equal(publicValue.auth.token, '***')

  const history = store.publicHistory({
    id: 'h_redact',
    request: { method: 'GET', url: request.url, headers: [] },
    response: { status: 200, headers: [], bodyText: 'ok' },
  })
  assert.match(history.request.url, /token=\*\*\*/)
  assert.match(history.request.url, /x-api-key=\*\*\*/)
  assert.equal(history.response.bodyText, 'ok')
})

test('history is pruned to 200 entries per store', async () => {
  const current = store.loadStore()
  const project = current.projects[0]
  let firstId = ''
  await store.mutate((draft) => {
    for (let index = 0; index < 205; index += 1) {
      const entry = store.appendHistory(draft, {
        projectId: project.id,
        method: 'GET',
        url: 'https://example.com/' + index,
        status: 200,
        ok: true,
        createdAt: new Date(1700000000000 + index * 1000).toISOString(),
      })
      if (index === 0) firstId = entry.id
    }
  })
  const reloaded = store.loadStore({ reload: true })
  assert.equal(reloaded.history.length, 200)
  assert.equal(reloaded.history.some((entry) => entry.id === firstId), false)
})

test('a re-targeted assertion id cannot restore a stored secret', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '断言目标改写',
      url: 'https://example.com/secure',
      assertions: [{ type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer retarget-secret' }],
    },
  })
  assert.equal(created.request.assertions[0].expected, '***')
  const moved = { ...created.request.assertions[0], header: 'X-Debug', expected: '***' }
  await assert.rejects(
    service.updateRequest(created.request.id, { baseRev: created.request.rev, assertions: [moved] }),
    (err) => err.code === 'masked_value_unresolved' && err.status === 409 && err.details.field === 'assertions',
  )
  const raw = store.loadStore({ reload: true }).requests.find((item) => item.id === created.request.id)
  assert.equal(raw.assertions[0].header, 'Authorization')
  assert.equal(raw.assertions[0].expected, 'Bearer retarget-secret')
})

test('assertion ids are random and never collide after an expected edit', async () => {
  const current = store.loadStore({ reload: true })
  const project = current.projects[0]
  const one = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '随机 id 一',
      url: 'https://example.com/secure',
      assertions: [{ type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' }],
    },
  })
  const two = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '随机 id 二',
      url: 'https://example.com/secure',
      assertions: [{ type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' }],
    },
  })
  assert.notEqual(one.request.assertions[0].id, two.request.assertions[0].id)

  const expanded = await service.updateRequest(one.request.id, {
    baseRev: one.request.rev,
    assertions: [
      { ...one.request.assertions[0], expected: 'Bearer three' },
      { type: 'header', header: 'Authorization', op: 'eq', expected: 'Bearer one' },
    ],
  })
  assert.equal(new Set(expanded.request.assertions.map((item) => item.id)).size, 2)
  const beforeRoundTrip = store.loadStore({ reload: true }).requests.find((item) => item.id === one.request.id)
  assert.deepEqual(beforeRoundTrip.assertions.map((item) => item.expected), ['Bearer three', 'Bearer one'])

  await service.updateRequest(one.request.id, {
    baseRev: expanded.request.rev,
    assertions: expanded.request.assertions,
  })
  const afterRoundTrip = store.loadStore({ reload: true }).requests.find((item) => item.id === one.request.id)
  assert.deepEqual(afterRoundTrip.assertions.map((item) => item.expected), ['Bearer three', 'Bearer one'])
  assert.equal(new Set(afterRoundTrip.assertions.map((item) => item.id)).size, 2)
})

test('legacy v1 store migrates into an unpinned project with backup', () => {
  const legacyRoot = makeTempRoot('hrv-legacy-')
  process.env.DSH_HOME = join(legacyRoot, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(legacyRoot, 'data')
  const legacyDir = join(legacyRoot, 'dsh', 'postman-desktop')
  mkdirSync(legacyDir, { recursive: true })
  const legacyFile = join(legacyDir, 'store.json')
  writeFileSync(legacyFile, JSON.stringify({
    version: 1,
    collections: [{
      name: '旧集合',
      requests: [{ name: '旧请求', method: 'POST', url: 'https://legacy.example/api', body: { type: 'json', raw: '{"a":1}' } }],
    }],
    environments: [{ name: 'Dev', variables: [{ key: 'host', value: 'legacy.example' }] }],
    history: [{ method: 'GET', url: 'https://legacy.example/ping', status: 200, ok: true, at: '2025-01-01T00:00:00.000Z' }],
  }), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, store.SCHEMA_VERSION)
  assert.equal(migrated.projects.length, 1)
  assert.equal(migrated.projects[0].name, '发包台导入')
  assert.equal(migrated.collections.length, 1)
  assert.equal(migrated.requests.length, 1)
  assert.equal(migrated.requests[0].collectionId, migrated.collections[0].id)
  assert.equal(migrated.environments.length, 1)
  assert.equal(migrated.environments[0].projectId, null)
  assert.equal(migrated.history.length, 1)
  assert.equal(migrated.history[0].source, 'panel')
  assert.equal(existsSync(store.storeFile() + '.v1.bak'), true)

  const second = store.migrateLegacy(legacyFile)
  assert.equal(second.migrated, true)
  assert.equal(second.store.requests.length, 1)
  assert.equal(second.store.projects.length, 1)
})

test('v1 migration fails closed when the store cannot be written', () => {
  const blockedRoot = makeTempRoot('hrv-v1-blocked-')
  process.env.DSH_HOME = join(blockedRoot, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(blockedRoot, 'data')
  const legacyDir = join(blockedRoot, 'dsh', 'postman-desktop')
  mkdirSync(legacyDir, { recursive: true })
  writeFileSync(join(legacyDir, 'store.json'), JSON.stringify({ version: 1, collections: [] }), 'utf8')
  // A file at the data-directory path makes both the lock and the store write fail.
  writeFileSync(process.env.DSH_HTTP_VISUAL_DIR, 'blocked')
  store.resetStoreForTests()
  assert.throws(() => store.loadStore(), (error) => {
    assert.equal(error.code, 'legacy_migration_failed')
    assert.equal(error.status, 503)
    assert.equal(error.details.path, join(legacyDir, 'store.json'))
    return true
  })
  assert.equal(existsSync(store.storeFile()), false)
  // Removing the blocker lets the same legacy file migrate exactly once.
  rmSync(process.env.DSH_HTTP_VISUAL_DIR, { force: true })
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, store.SCHEMA_VERSION)
  assert.equal(existsSync(store.storeFile() + '.v1.bak'), true)
  assert.equal(existsSync(store.storeFile() + '.lock'), false)
})

test('schema v2 store upgrades to v6 with empty flow state', async () => {
  const v2Root = makeTempRoot('hrv-v2-')
  process.env.DSH_HOME = join(v2Root, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(v2Root, 'data')
  mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

  const legacy = store.emptyStore()
  legacy.schemaVersion = 2
  delete legacy.flows
  delete legacy.flowRuns
  legacy.revision = 9
  legacy.projects = [{
    id: 'p-old',
    key: null,
    path: null,
    name: '旧项目',
    alias: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  legacy.requests = [{
    id: 'r-old',
    projectId: 'p-old',
    collectionId: null,
    name: '旧接口',
    method: 'GET',
    url: 'https://example.com/old',
    params: [],
    headers: [],
    body: {},
    auth: {},
    variables: [],
    assertions: [],
    description: '',
    purpose: '',
    expectation: '',
    visibility: 'shared',
    ownerSessionId: '',
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  writeFileSync(store.storeFile(), JSON.stringify(legacy), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, 6)
  assert.equal(migrated.revision, 9)
  assert.deepEqual(migrated.flows, [])
  assert.deepEqual(migrated.flowRuns, [])
  assert.equal(migrated.requests.length, 1)
  assert.equal(migrated.requests[0].name, '旧接口')
  assert.equal(store.takeNotices().some((notice) => notice.code === 'migrated_v2'), true)

  await store.mutate((draft) => {
    draft.settings.historyLimit = 50
    return { ok: true }
  })
  const persisted = JSON.parse(readFileSync(store.storeFile(), 'utf8'))
  assert.equal(persisted.schemaVersion, 6)
  assert.deepEqual(persisted.flows, [])
  assert.deepEqual(persisted.flowRuns, [])
})

test('schema v3 store upgrades to v6 with a backup and space metadata', async () => {
  const v3Root = makeTempRoot('hrv-v3-')
  process.env.DSH_HOME = join(v3Root, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(v3Root, 'data')
  mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

  const legacy = store.emptyStore()
  legacy.schemaVersion = 3
  legacy.revision = 12
  legacy.projects = [
    {
      id: 'p-legacy',
      key: null,
      path: null,
      name: '旧导入',
      alias: 'legacy-v1',
      createdAt: '2026-01-01T00:00:00.000Z',
      lastSeenAt: '2026-01-01T00:00:00.000Z',
      rev: 1,
    },
    {
      id: 'p-workspace',
      key: 'c:/workspace/demo',
      path: 'C:/workspace/demo',
      name: 'demo',
      alias: null,
      createdAt: '2026-01-02T00:00:00.000Z',
      lastSeenAt: '2026-01-02T00:00:00.000Z',
      rev: 1,
    },
  ]
  writeFileSync(store.storeFile(), JSON.stringify(legacy), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, 6)
  assert.equal(migrated.revision, 12)
  assert.equal(migrated.projects.length, 2)
  assert.equal(migrated.projects[0].kind, 'imported')
  assert.equal(migrated.projects[0].status, 'unbound')
  assert.equal(migrated.projects[1].kind, 'workspace')
  assert.equal(migrated.projects[1].status, 'active')
  assert.equal(store.takeNotices().some((notice) => notice.code === 'migrated_v3'), true)
  assert.equal(existsSync(store.storeFile() + '.v3.bak'), true)
})

test('environment revisions and history provenance survive a reload', () => {
  const seeded = store.emptyStore()
  seeded.revision = 9
  seeded.projects = [{
    id: 'p_prov',
    key: 'c:/workspace/prov',
    path: 'C:/workspace/prov',
    name: 'prov',
    alias: null,
    kind: 'workspace',
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  seeded.environments = [{
    id: 'e_prov',
    projectId: 'p_prov',
    name: 'Prov env',
    variables: [{ key: 'base', value: 'http://127.0.0.1', secret: false, enabled: true }],
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rev: 4,
  }]
  seeded.history = [{
    id: 'h_prov',
    projectId: 'p_prov',
    requestId: null,
    callId: 'c_prov',
    source: 'panel',
    sessionId: 's_prov',
    createdAt: '2026-01-01T00:00:01.000Z',
    method: 'GET',
    url: 'http://127.0.0.1/json',
    status: 200,
    ms: 3,
    size: 2,
    ok: true,
    verdict: 'passed',
    expectedHttpFailure: false,
    error: null,
    request: null,
    response: null,
    assertions: { passed: 0, total: 0, results: [] },
    environment: { id: 'e_prov', name: 'Prov env', rev: 4 },
    variables: { base: 'http://127.0.0.1' },
    secretKeys: ['token'],
    masked: true,
  }]
  writeFileSync(store.storeFile(), JSON.stringify(seeded), 'utf8')
  store.resetStoreForTests()
  const loaded = store.loadStore({ reload: true })
  assert.equal(loaded.environments[0].rev, 4)
  assert.deepEqual(loaded.history[0].environment, { id: 'e_prov', name: 'Prov env', rev: 4 })
  assert.equal(loaded.history[0].variables.base, 'http://127.0.0.1')
  assert.deepEqual(loaded.history[0].secretKeys, ['token'])
  assert.equal(loaded.history[0].masked, true)
})

test('case data rows normalize, cap and mask secret values', () => {
  const input = []
  for (let index = 0; index < 55; index += 1) input.push({ name: 'row ' + index, variables: [{ key: 'n', value: String(index) }] })
  const rows = store.normalizeCaseRows(input)
  assert.equal(rows.length, 50)
  assert.ok(rows.every((row) => row.id.startsWith('row_')))

  const normalized = store.normalizeCase({
    projectId: 'p-rows',
    name: 'Rows',
    requestId: 'r-1',
    rows: [
      { id: 'row-one', name: '  alice  ', variables: [{ key: 'user', value: 'alice' }, { key: '', value: 'ignored' }] },
      { id: 'row-one', name: 'bob', variables: [{ key: 'password', value: 's3cret', secret: true }] },
      { name: '', variables: [] },
    ],
  })
  assert.equal(normalized.rows.length, 2)
  assert.equal(normalized.rows[0].name, 'alice')
  assert.equal(normalized.rows[0].variables.length, 1)
  assert.notEqual(normalized.rows[0].id, normalized.rows[1].id)

  const safe = store.publicCase(normalized)
  assert.equal(safe.rows[1].variables[0].value, '***')
  assert.equal(safe.rows[1].variables[0].masked, true)
  assert.equal(normalized.rows[1].variables[0].value, 's3cret')
})

test('project settings clamp capture bytes, headers and retention', async () => {
  store.resetStoreForTests()
  await store.mutate((state) => {
    state.projects.push({
      id: 'p_settings', key: 'c:/settings', path: 'C:/settings', name: 'Settings',
      createdAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z',
      settings: {
        captureBodyBytes: 999999,
        sensitiveHeaders: [' Authorization ', 'X-Api-Key', '', 42],
        retention: { historyDays: -3, maxHistory: 99999 },
      },
    })
    state.projects.push({
      id: 'p_defaults', key: 'c:/defaults', path: 'C:/defaults', name: 'Defaults',
      createdAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z',
    })
  })
  const loaded = store.loadStore({ reload: true })
  assert.deepEqual(loaded.projects.find((project) => project.id === 'p_settings').settings, {
    captureBodyBytes: 65536,
    sensitiveHeaders: ['authorization', 'x-api-key', '42'],
    retention: { historyDays: 0, maxHistory: 1000 },
  })
  assert.deepEqual(loaded.projects.find((project) => project.id === 'p_defaults').settings, {
    captureBodyBytes: 4096,
    sensitiveHeaders: [],
    retention: { historyDays: 0, maxHistory: 200 },
  })
  store.resetStoreForTests()
})

test('a stale lock that cannot be removed reports store_busy', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  mkdirSync(lock, { recursive: true })
  const old = new Date(Date.now() - 120000)
  utimesSync(lock, old, old)
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
})

test('a dangling lock link fails closed instead of spinning', async (t) => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  try {
    symlinkSync(join(root, 'missing-lock-target'), lock, 'junction')
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'ENOSYS') {
      t.skip('symbolic links are unavailable in this environment')
      return
    }
    throw error
  }
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
})

test('an uninspectable lock is not treated as stale', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  mkdirSync(lock, { recursive: true })
  store.setLockLstatForTests(() => {
    const error = new Error('lock metadata denied')
    error.code = 'EACCES'
    throw error
  })
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(existsSync(lock), true)
  } finally {
    store.setLockLstatForTests(null)
    rmSync(lock, { recursive: true, force: true })
  }
})

test('a live but old lock is not stolen', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() - 120000, token: 'live-owner' }))
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'live-owner')
  } finally {
    rmSync(lock, { force: true })
  }
})

test('an ownerless stale lock is taken over', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  writeFileSync(lock, JSON.stringify({ at: Date.now() - 120000, token: 'dead-owner' }))
  const past = new Date(Date.now() - 120000)
  utimesSync(lock, past, past)
  try {
    const result = await store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    assert.equal(typeof result.revision, 'number')
    assert.equal(existsSync(lock), false)
  } finally {
    rmSync(lock, { force: true })
  }
})

test('a lock replaced during stale takeover is restored, not deleted', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  writeFileSync(lock, JSON.stringify({ at: Date.now() - 120000, token: 'old-owner' }))
  const past = new Date(Date.now() - 120000)
  utimesSync(lock, past, past)
  let releaseTakeover
  let sawTakeover
  const gate = new Promise((resolve) => { releaseTakeover = resolve })
  const entered = new Promise((resolve) => { sawTakeover = resolve })
  store.setLockBeforeTakeoverForTests(async () => {
    sawTakeover()
    await gate
  })
  try {
    const pending = store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    await entered
    const replacement = lock + '.replacement'
    writeFileSync(replacement, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'fresh-owner' }))
    rmSync(lock, { force: true })
    renameSync(replacement, lock)
    releaseTakeover()
    await assert.rejects(pending, (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'fresh-owner')
  } finally {
    store.setLockBeforeTakeoverForTests(null)
    rmSync(lock, { force: true })
  }
})

test('a live lock written in place during stale takeover is restored', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { force: true })
  writeFileSync(lock, 'not-json')
  const past = new Date(Date.now() - 120000)
  utimesSync(lock, past, past)
  store.setLockBeforeTakeoverForTests(() => {
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'fresh-live-owner' }))
  })
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'fresh-live-owner')
  } finally {
    store.setLockBeforeTakeoverForTests(null)
    rmSync(lock, { force: true })
  }
})

test('an unreadable lock is not treated as stale', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { force: true })
  writeFileSync(lock, JSON.stringify({ at: Date.now() - 120000, token: 'hidden-owner' }))
  const past = new Date(Date.now() - 120000)
  utimesSync(lock, past, past)
  store.setLockReadForTests(() => {
    const error = new Error('lock content denied')
    error.code = 'EACCES'
    throw error
  })
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(existsSync(lock), true)
  } finally {
    store.setLockReadForTests(null)
    rmSync(lock, { force: true })
  }
})

test('release removes its own lock moved aside by a stale takeover', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  store.setLockBeforeReleaseForTests(() => {
    renameSync(lock, moved)
  })
  try {
    await store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    assert.equal(existsSync(lock), false)
    assert.equal(existsSync(moved), false)
  } finally {
    store.setLockBeforeReleaseForTests(null)
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
  }
})

test('release removes a lock restored during its cleanup sweep', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  let linked = false
  store.setLockReadForTests((file, encoding) => {
    if (file === moved && !linked) {
      linked = true
      // A concurrent takeover puts its quarantine copy back after release has
      // already looked at the main path. Release must scan again and remove it.
      linkSync(moved, lock)
    }
    return readFileSync(file, encoding)
  })
  store.setLockBeforeReleaseForTests(() => {
    renameSync(lock, moved)
  })
  try {
    await store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    assert.equal(linked, true)
    assert.equal(existsSync(lock), false)
    assert.equal(existsSync(moved), false)
  } finally {
    store.setLockReadForTests(null)
    store.setLockBeforeReleaseForTests(null)
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
  }
})

test('release removes a lock moved aside while its owner was writing', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  try {
    // The lock disappears mid-write: release must still clean up the artifact
    // carrying this writer's token, otherwise a later stale-takeover restore can
    // resurrect it as a live lock that no API can clear.
    await assert.rejects(store.mutate((draft) => {
      renameSync(lock, moved)
      return draft
    }, { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(existsSync(lock), false)
    assert.equal(existsSync(moved), false)
  } finally {
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
  }
})

test('saveStore does not re-acquire a lock it has already lost', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  try {
    await assert.rejects(store.mutate(async (draft) => {
      renameSync(lock, moved)
      await store.saveStore(draft)
      return draft
    }, { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(existsSync(lock), false)
    assert.equal(existsSync(moved), false)
  } finally {
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
  }
})

test('a lock moved before commit is rejected instead of writing a stale revision', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  let movedByWrite = false
  store.setLockBeforeWriteRenameForTests(() => {
    renameSync(lock, moved)
    movedByWrite = true
  })
  try {
    const before = store.loadStore({ reload: true }).revision
    await assert.rejects(store.mutate((draft) => draft, { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(movedByWrite, true)
    assert.equal(store.loadStore({ reload: true }).revision, before)
    assert.equal(existsSync(lock), false)
    assert.equal(existsSync(moved), false)
  } finally {
    store.setLockBeforeWriteRenameForTests(null)
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
  }
})

test('a stale commit guard is recovered before writing', async () => {
  const guard = store.storeFile() + '.lock.commit'
  rmSync(guard, { force: true })
  writeFileSync(guard, JSON.stringify({ pid: 2147483646, at: Date.now() - 120000, token: 'dead-guard', kind: 'commit' }))
  const past = new Date(Date.now() - 120000)
  utimesSync(guard, past, past)
  try {
    const result = await store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    assert.equal(typeof result.revision, 'number')
    assert.equal(existsSync(guard), false)
  } finally {
    rmSync(guard, { force: true })
  }
})

test('a lock created after a restore link survives the restore cleanup', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  writeFileSync(lock, JSON.stringify({ pid: 2147483646, at: Date.now() - 120000, token: 'old-stale' }))
  const past = new Date(Date.now() - 120000)
  utimesSync(lock, past, past)
  store.setLockReadForTests((file, encoding) => {
    if (file.includes('.stale.')) {
      return JSON.stringify({ pid: process.pid, at: Date.now(), token: 'restored-owner' })
    }
    return readFileSync(file, encoding)
  })
  store.setLockAfterRestoreLinkForTests(() => {
    rmSync(lock, { force: true })
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'new-owner' }))
  })
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      return true
    })
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'new-owner')
  } finally {
    store.setLockReadForTests(null)
    store.setLockAfterRestoreLinkForTests(null)
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
  }
})

test('release leaves a marker when its lock was moved aside', async () => {
  const lock = store.storeFile() + '.lock'
  const moved = lock + '.stale.test'
  const dir = store.dataDir()
  rmSync(lock, { force: true })
  rmSync(moved, { force: true })
  for (const name of readdirSync(dir)) {
    if (name.includes('.released.')) rmSync(join(dir, name), { force: true })
  }
  store.setLockBeforeReleaseForTests(() => {
    renameSync(lock, moved)
  })
  try {
    await store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    assert.equal(existsSync(lock), false)
    assert.equal(existsSync(moved), false)
    assert.equal(readdirSync(dir).some((name) => name.includes('.released.')), true)
  } finally {
    store.setLockBeforeReleaseForTests(null)
    rmSync(lock, { force: true })
    rmSync(moved, { force: true })
    for (const name of readdirSync(dir)) {
      if (name.includes('.released.')) rmSync(join(dir, name), { force: true })
    }
  }
})

test('a released token is not restored by a delayed takeover', async () => {
  const lock = store.storeFile() + '.lock'
  const marker = lock + '.released.finished-hook'
  rmSync(lock, { force: true })
  rmSync(marker, { force: true })
  writeFileSync(lock, JSON.stringify({ at: Date.now() - 120000, token: 'old-owner' }))
  const past = new Date(Date.now() - 120000)
  utimesSync(lock, past, past)
  writeFileSync(marker, 'finished-hook\n')
  store.setLockReadForTests((file, encoding) => {
    if (file.includes('.stale.')) {
      return JSON.stringify({ pid: process.pid, at: Date.now(), token: 'finished-hook' })
    }
    return readFileSync(file, encoding)
  })
  try {
    const result = await store.mutate((draft) => draft, { lockTimeoutMs: 500 })
    assert.equal(typeof result.revision, 'number')
    assert.equal(existsSync(marker), true)
    assert.equal(existsSync(lock), false)
  } finally {
    store.setLockReadForTests(null)
    rmSync(lock, { force: true })
    rmSync(marker, { force: true })
  }
})

test('release does not delete a lock replaced after the ownership check', async () => {
  const lock = store.storeFile() + '.lock'
  rmSync(lock, { recursive: true, force: true })
  let replaced = false
  store.setLockBeforeReleaseForTests(() => {
    const replacement = lock + '.replacement'
    writeFileSync(replacement, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'release-owner' }))
    rmSync(lock, { force: true })
    renameSync(replacement, lock)
    replaced = true
  })
  try {
    await store.mutate((draft) => draft, { lockTimeoutMs: 0 })
    assert.equal(replaced, true)
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'release-owner')
  } finally {
    store.setLockBeforeReleaseForTests(null)
    rmSync(lock, { force: true })
  }
})

test('a held store lock reports store_busy with a retry hint', async () => {
  const lock = store.storeFile() + '.lock'
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: 'other' }))
  try {
    await assert.rejects(store.mutate(() => ({}), { lockTimeoutMs: 0 }), (error) => {
      assert.equal(error.code, 'store_busy')
      assert.equal(error.status, 409)
      assert.equal(error.details.retryAfterMs, 50)
      return true
    })
  } finally {
    rmSync(lock, { force: true })
  }
})

test('schema v4 store upgrades to v6 with a backup and memory defaults', async () => {
  const v4Root = makeTempRoot('hrv-v4-')
  process.env.DSH_HOME = join(v4Root, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(v4Root, 'data')
  mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

  const legacy = store.emptyStore()
  legacy.schemaVersion = 4
  legacy.revision = 21
  legacy.projects = [{
    id: 'p-v4',
    key: 'c:/workspace/v4',
    path: 'C:/workspace/v4',
    name: 'v4 空间',
    alias: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  legacy.requests = [{
    id: 'r-v4',
    projectId: 'p-v4',
    name: '旧请求',
    method: 'GET',
    url: 'https://example.com/v4',
    rev: 1,
  }]
  legacy.flows = [{
    id: 'f-v4',
    projectId: 'p-v4',
    name: '旧流程',
    steps: [],
    rev: 1,
  }]
  legacy.flowRuns = [{
    id: 'run-v4',
    flowId: 'f-v4',
    flowName: '旧流程',
    projectId: 'p-v4',
    status: 'passed',
    steps: [],
  }]
  writeFileSync(store.storeFile(), JSON.stringify(legacy), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, 6)
  assert.equal(migrated.revision, 21)
  assert.deepEqual(migrated.cases, [])
  assert.deepEqual(migrated.suites, [])
  assert.equal(migrated.requests[0].key, '')
  assert.deepEqual(migrated.requests[0].tags, [])
  assert.equal(migrated.requests[0].status, 'active')
  assert.deepEqual(migrated.requests[0].notes, [])
  assert.equal(migrated.requests[0].lastVerifiedAt, '')
  assert.equal(migrated.flows[0].id, 'f-v4')
  assert.equal(migrated.flowRuns[0].id, 'run-v4')
  assert.equal(store.takeNotices().some((notice) => notice.code === 'migrated_v4'), true)
  assert.equal(existsSync(store.storeFile() + '.v4.bak'), true)
})

test('schema v5 stores migrate to v6 with a backup and default settings', () => {
  const v5Root = makeTempRoot('hrv-v5-')
  process.env.DSH_HOME = join(v5Root, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(v5Root, 'data')
  mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

  const legacy = store.emptyStore()
  legacy.schemaVersion = 5
  legacy.revision = 17
  legacy.projects = [{
    id: 'p-v5',
    key: 'c:/workspace/v5',
    path: 'C:/workspace/v5',
    name: 'v5 空间',
    alias: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  legacy.history = [{
    id: 'h-v5',
    projectId: 'p-v5',
    callId: 'call-v5',
    source: 'panel',
    method: 'GET',
    url: 'https://example.com/v5',
    status: 200,
    verdict: 'passed',
    createdAt: '2026-01-01T00:00:00.000Z',
  }]
  writeFileSync(store.storeFile(), JSON.stringify(legacy), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, 6)
  assert.equal(migrated.revision, 17)
  assert.equal(migrated.projects[0].settings.captureBodyBytes, 4096)
  assert.deepEqual(migrated.projects[0].settings.sensitiveHeaders, [])
  assert.equal(migrated.history[0].tool, '')
  assert.equal(migrated.history[0].requestFingerprint, '')
  assert.equal(store.takeNotices().some((notice) => notice.code === 'migrated_v5'), true)
  assert.equal(existsSync(store.storeFile() + '.v5.bak'), true)
})

test('schema v7 store downgrades to v6 with a backup and drops findings', () => {
  const v7Root = makeTempRoot('hrv-v7-')
  process.env.DSH_HOME = join(v7Root, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(v7Root, 'data')
  mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

  const legacy = store.emptyStore()
  legacy.schemaVersion = 7
  legacy.revision = 23
  legacy.projects = [{
    id: 'p-v7',
    key: 'c:/workspace/v7',
    path: 'C:/workspace/v7',
    name: 'v7 空间',
    alias: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  legacy.requests = [{
    id: 'r-v7',
    projectId: 'p-v7',
    name: '旧请求',
    method: 'GET',
    url: 'https://example.com/v7',
    rev: 1,
  }]
  legacy.history = [{
    id: 'h-v7',
    projectId: 'p-v7',
    callId: 'call-v7',
    source: 'panel',
    method: 'GET',
    url: 'https://example.com/v7',
    status: 200,
    verdict: 'passed',
    createdAt: '2026-01-01T00:00:00.000Z',
  }]
  legacy.flows = [{
    id: 'f-v7',
    projectId: 'p-v7',
    name: '旧流程',
    steps: [],
    rev: 1,
  }]
  legacy.flowRuns = [{
    id: 'run-v7',
    flowId: 'f-v7',
    flowName: '旧流程',
    projectId: 'p-v7',
    status: 'passed',
    steps: [],
  }]
  legacy.findings = [{
    id: 'fd-v7',
    projectId: 'p-v7',
    title: '旧发现',
    severity: 'high',
    status: 'open',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }]
  writeFileSync(store.storeFile(), JSON.stringify(legacy), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, 6)
  assert.equal(migrated.revision, 23)
  assert.equal(migrated.projects.length, 1)
  assert.equal(migrated.requests.length, 1)
  assert.equal(migrated.history.length, 1)
  assert.equal(migrated.flows.length, 1)
  assert.equal(migrated.flowRuns.length, 1)
  assert.equal(migrated.findings, undefined)
  assert.equal(store.takeNotices().some((notice) => notice.code === 'migrated_v7'), true)

  const backup = store.storeFile() + '.v7.bak'
  assert.equal(existsSync(backup), true)
  const backupStore = JSON.parse(readFileSync(backup, 'utf8'))
  assert.equal(backupStore.schemaVersion, 7)
  assert.equal(backupStore.findings.length, 1)
  assert.equal(backupStore.projects[0].id, 'p-v7')
})

test('schema v7 store continues when the pre-downgrade backup fails', () => {
  const v7Root = makeTempRoot('hrv-v7-nobackup-')
  process.env.DSH_HOME = join(v7Root, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(v7Root, 'data')
  mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

  const legacy = store.emptyStore()
  legacy.schemaVersion = 7
  legacy.revision = 24
  legacy.projects = [{
    id: 'p-v7b',
    key: 'c:/workspace/v7b',
    path: 'C:/workspace/v7b',
    name: 'v7 备份失败',
    alias: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
  }]
  legacy.findings = [{ id: 'fd-v7b', projectId: 'p-v7b', title: '旧发现' }]
  mkdirSync(store.storeFile() + '.v7.bak', { recursive: true })
  writeFileSync(store.storeFile(), JSON.stringify(legacy), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, 6)
  assert.equal(migrated.projects.length, 1)
  assert.equal(migrated.findings, undefined)
  assert.equal(store.takeNotices().some((notice) => notice.code === 'migrated_v7_no_backup'), true)
})
