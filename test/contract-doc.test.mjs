import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { makeTempRoot } from './helpers.mjs'

const root = makeTempRoot('dsh-http-visual-contract-')
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const target = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, id: 'u1' }))
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetBase = 'http://127.0.0.1:' + target.address().port

const mod = await import('../src/host/index.js')
const service = await import('../src/host/service.js')
const storeMod = await import('../src/host/store.js')
const docs = await import('../src/host/contract-doc.js')
const { createHandler } = await import('../src/host/routes.js')
const { ROUTE_PREFIX } = await import('../src/host/version.js')
const clientModel = await import('../src/client/model.js')

const tools = new Map()
const ctx = {
  effect(fn) { return fn() },
  tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
  inject() {},
}
mod.apply(ctx)
const exec = { agent: { session: { header: { id: 'sess_contract' } } } }

// Request save/list now live in http_visual_assets; adapters keep these tests terse.
function legacySave() {
  return {
    execute: (args, e = exec) => {
      const { project, mode, ...fields } = args
      const input = { ...fields }
      if (mode !== undefined) input.mode = mode
      return tools.get('http_visual_assets').execute({ project, kind: 'request', action: 'save', input }, e)
    },
  }
}
function legacyList() {
  return {
    execute: (args, e = exec) => {
      const { project, query, detail, ...rest } = args
      return tools.get('http_visual_assets').execute({ project, kind: 'request', action: 'list', q: query, ...rest }, e)
    },
  }
}
const plugin = http.createServer(createHandler({ version: '0.0.0-contract-test' }))
await new Promise((resolve) => plugin.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + plugin.address().port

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
  try { json = JSON.parse(text) } catch { json = null }
  return { status: res.status, headers: res.headers, text, json }
}

function runNode(script, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: process.env.DSH_HTTP_VISUAL_DIR, DSH_HOME: process.env.DSH_HOME, ...env },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : (typeof error.code === 'number' ? error.code : 2), stdout, stderr })
    })
  })
}

let project
let collection
let createdRequest
let listRequest
let rawContract

test('contract field round-trips, normalizes, validates and survives partial updates', async () => {
  project = (await service.ensureProjectByCwd(workspace)).project
  collection = (await service.createCollection(project.id, { cwd: workspace, id: 'c_orders_test', name: 'Orders', description: '订单相关接口' })).collection
  rawContract = '\uFEFF#### 响应\r\n\r\n| 字段 | 类型 |\r\n| --- | --- |\r\n| id | string |\r\n\r\nAuthorization: Bearer contractsecret123456'
  const save = legacySave()
  const saved = await save.execute({
    project: project.id,
    name: 'Create order',
    key: 'create-order',
    method: 'POST',
    url: '{{baseUrl}}/orders?token=url-secret-123456',
    status: 'draft',
    collectionId: collection.id,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer header-secret-123456' },
    params: { token: 'param-secret-123456' },
    body: { password: 'body-secret-123456', items: [1] },
    auth: { type: 'bearer', token: 'auth-secret-123456' },
    purpose: '创建订单',
    expectation: '201 且返回 id',
    description: '下单接口',
    notes: [{ kind: 'gotcha', text: '金额单位是分' }],
    contract: rawContract,
  }, exec)
  assert.equal(saved.ok, true, saved.summary)
  createdRequest = saved.request
  assert.equal(createdRequest.contract, rawContract.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'))
  assert.equal(saved.created, true)

  const assets = tools.get('http_visual_assets')
  const updated = await assets.execute({
    project: project.id,
    kind: 'request',
    action: 'update',
    id: createdRequest.id,
    input: {
      tags: ['orders'],
    },
  }, exec)
  assert.equal(updated.ok, true, updated.summary)
  assert.equal(updated.request.contract, createdRequest.contract, 'partial update must keep the contract')
  const got = await assets.execute({ project: project.id, kind: 'request', action: 'get', id: createdRequest.id }, exec)
  assert.equal(got.ok, true)
  assert.equal(got.request.contract, createdRequest.contract)
  assert.equal(JSON.stringify(updated.request), JSON.stringify(got.request))

  const detailed = await service.updateRequest(createdRequest.id, {
    params: [{ key: 'page', value: '1', enabled: true, description: '页码' }],
    variables: [{ key: 'apiKey', value: 'var-secret-123456', secret: true }],
  })
  assert.equal(detailed.request.contract, createdRequest.contract, 'description/variable edits must keep the contract')

  const listed = await assets.execute({ project: project.id, kind: 'request', action: 'list', q: 'Create order' }, exec)
  assert.equal(listed.ok, true)
  assert.ok(listed.requests.length >= 1)
  assert.equal(Object.hasOwn(listed.requests[0], 'contract'), false, 'list summary must omit the long contract')

  const upserted = await save.execute({ project: project.id, name: 'Create order', key: 'create-order', purpose: '创建订单' }, exec)
  assert.equal(upserted.ok, true, upserted.summary)
  assert.equal(upserted.created, false)
  assert.equal(upserted.request.contract, createdRequest.contract, 'save upsert must keep the contract when not passed')

  const listTool = legacyList()
  const brief = await listTool.execute({ project: project.id, query: 'Create order' }, exec)
  assert.equal(brief.ok, true)
  assert.equal(Object.hasOwn(brief.requests[0], 'contract'), false)
  const full = await assets.execute({ project: project.id, kind: 'request', action: 'get', id: createdRequest.id }, exec)
  assert.equal(full.ok, true)
  assert.equal(full.request.contract, createdRequest.contract)

  const tooLong = await save.execute({
    project: project.id,
    name: 'Too long contract',
    method: 'GET',
    url: '{{baseUrl}}/too-long',
    contract: 'x'.repeat(storeMod.MAX_CONTRACT_CHARS + 1),
  }, exec)
  assert.equal(tooLong.ok, false)
  assert.equal(tooLong.code, 'contract_too_long')
  assert.equal(storeMod.normalizeContract('x'.repeat(storeMod.MAX_CONTRACT_CHARS)).length, storeMod.MAX_CONTRACT_CHARS)
  assert.throws(() => storeMod.normalizeContract('x'.repeat(storeMod.MAX_CONTRACT_CHARS + 1)), (error) => error.code === 'contract_too_long' && error.status === 400)
})

test('contract generator produces deterministic, sanitized Markdown with linked cases', async () => {
  await service.createEnvironment(workspace, {
    name: 'Dev',
    variables: [
      { key: 'baseUrl', value: 'https://api.internal.example', secret: false },
      { key: 'envSecret', value: 'env-super-secret-999', secret: true },
    ],
  }, workspace)
  const save = legacySave()
  const listSaved = await save.execute({
    project: project.id,
    name: 'List orders',
    key: 'list-orders',
    method: 'GET',
    url: '{{baseUrl}}/orders',
    collectionId: collection.id,
    purpose: '列出订单',
    expectation: '返回分页列表',
    description: '按时间倒序返回',
    tags: ['orders', 'read'],
    notes: [{ kind: 'convention', text: '页大小固定 20' }],
  }, exec)
  assert.equal(listSaved.ok, true)
  listRequest = listSaved.request
  const deprecated = await save.execute({
    project: project.id,
    name: 'Legacy orders',
    key: 'legacy-orders',
    method: 'GET',
    url: '{{baseUrl}}/legacy/orders',
    status: 'deprecated',
    contract: 'legacy-contract-should-not-export',
  }, exec)
  assert.equal(deprecated.ok, true)

  const caseOut = await service.createCase({
    projectRef: project.id,
    cwd: workspace,
    input: {
      key: 'list-orders-ok',
      name: '订单列表成功',
      requestId: listRequest.id,
      tags: ['smoke'],
      assertions: [{ type: 'status', op: 'eq', expected: '200' }],
    },
  })
  assert.ok(caseOut.case.id)
  const deprecatedCase = await service.createCase({
    projectRef: project.id,
    cwd: workspace,
    input: { key: 'legacy-case', name: '废弃用例', requestId: listRequest.id, status: 'deprecated' },
  })
  assert.ok(deprecatedCase.case.id)

  const doc = docs.buildContractMarkdown(storeMod.loadStore(), { projectId: project.id })
  const markdown = doc.markdown
  assert.match(markdown, /^# .* 接口契约/m)
  assert.match(markdown, /## 集合：Orders/)
  assert.ok(markdown.includes('订单相关接口'))
  assert.ok(markdown.includes('### Create order'))
  assert.ok(markdown.includes('### List orders'))
  assert.equal(markdown.includes('### Legacy orders'), false, 'deprecated requests are skipped')
  assert.equal(markdown.includes('legacy-contract-should-not-export'), false)
  assert.ok(markdown.includes('状态：草稿'))
  assert.ok(markdown.includes('- **用途**：创建订单'))
  assert.ok(markdown.includes('- **预期**：201 且返回 id'))
  assert.ok(markdown.includes('- **说明**：下单接口'))
  assert.ok(markdown.includes('- **标签**：orders'))
  assert.ok(markdown.includes('- **key**：`create-order`'))
  assert.ok(markdown.includes('| `page` | 1 | 页码 |'))
  assert.ok(markdown.includes('| `Authorization` |'))
  assert.ok(markdown.includes('类型：`bearer`'))
  assert.ok(markdown.includes('| `apiKey` | *** |'))
  assert.ok(markdown.includes('```json'))
  assert.ok(markdown.includes('#### 接口契约'))
  assert.ok(markdown.includes('#### 响应'))
  assert.ok(markdown.includes('| 字段 | 类型 |'))
  assert.ok(markdown.includes('- **注意**：金额单位是分'))
  assert.ok(markdown.includes('- **约定**：页大小固定 20'))
  assert.ok(markdown.includes('订单列表成功'))
  assert.ok(markdown.includes('`list-orders-ok`'))
  assert.ok(markdown.includes('断言：1 条'))
  assert.equal(markdown.includes('废弃用例'), false)
  assert.ok(markdown.includes('已跳过 1 个已废弃接口'))
  for (const secret of ['url-secret-123456', 'param-secret-123456', 'header-secret-123456', 'body-secret-123456', 'auth-secret-123456', 'var-secret-123456', 'contractsecret123456', 'env-super-secret-999']) {
    assert.equal(markdown.includes(secret), false, 'document leaked: ' + secret)
  }
  assert.equal(markdown.includes(root), false, 'document must not contain the local workspace path')
  assert.equal(/\d{4}-\d{2}-\d{2}T/.test(markdown), false, 'document must not contain timestamps')
  assert.deepEqual(doc.counts, { requests: 2, drafts: 1, deprecated: 1, cases: 1 })
  const again = docs.buildContractMarkdown(storeMod.loadStore(), { projectId: project.id })
  assert.equal(again.markdown, markdown)
  assert.ok(markdown.endsWith('\n'))

  const empty = docs.buildContractMarkdown({
    schemaVersion: 6,
    projects: [{ id: 'p_empty', name: '空项目', description: '' }],
    collections: [], environments: [], requests: [], flows: [], cases: [], suites: [],
  }, { projectId: 'p_empty' })
  assert.ok(empty.markdown.includes('# 空项目 接口契约'))
  assert.ok(empty.markdown.includes('暂无接口'))
  assert.deepEqual(empty.counts, { requests: 0, drafts: 0, deprecated: 0, cases: 0 })
}
)

test('HTTP contract export and workspace export are deterministic and redacted', async () => {
  const expected = docs.buildContractMarkdown(storeMod.loadStore(), { projectId: project.id }).markdown
  const res = await call('/contract/export?projectId=' + encodeURIComponent(project.id))
  assert.equal(res.status, 200, res.text)
  assert.match(res.headers.get('content-type'), /text\/markdown/)
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="api-contract.md"')
  assert.equal(res.text, expected)
  const byName = await call('/contract/export?project=' + encodeURIComponent(project.name))
  assert.equal(byName.status, 200)
  assert.equal(byName.text, expected)
  const missing = await call('/contract/export')
  assert.equal(missing.status, 400)
  assert.equal(missing.json.code, 'project_required')
  const unknown = await call('/contract/export?projectId=p_missing')
  assert.equal(unknown.status, 404)
  assert.equal(unknown.json.code, 'project_not_found')

  const first = await call('/workspace/export?projectId=' + encodeURIComponent(project.id))
  const second = await call('/workspace/export?projectId=' + encodeURIComponent(project.id))
  assert.equal(first.status, 200)
  assert.equal(first.text, second.text)
  const pack = JSON.parse(first.text)
  assert.equal(pack.formatVersion, 2)
  assert.equal(pack.digest, JSON.parse(second.text).digest)
  const exported = pack.requests.find((item) => item.id === createdRequest.id)
  assert.ok(exported)
  assert.ok(exported.contract.includes('#### 响应'))
  assert.equal(exported.contract.includes('contractsecret123456'), false)
  assert.equal(first.text.includes('url-secret-123456'), false)
  assert.equal(first.text.includes('env-super-secret-999'), false)
})

test('contract is documentation only: history and run snapshots omit it', async () => {
  const save = legacySave()
  const sendReq = await save.execute({
    project: project.id,
    name: 'Send check',
    key: 'send-check',
    method: 'GET',
    url: targetBase + '/json',
    contract: 'CONTRACT_SHOULD_NOT_BE_PERSISTED_IN_HISTORY',
  }, exec)
  assert.equal(sendReq.ok, true)
  const sent = await tools.get('http_visual_send').execute({ project: project.id, requestId: sendReq.request.id }, exec)
  assert.equal(sent.ok, true, sent.summary)
  const historyEntry = storeMod.loadStore({ reload: true }).history.find((item) => item.id === sent.historyId)
  assert.ok(historyEntry)
  assert.equal(Object.hasOwn(historyEntry.request, 'contract'), false)
  assert.equal(JSON.stringify(historyEntry).includes('CONTRACT_SHOULD_NOT_BE_PERSISTED_IN_HISTORY'), false)
  const rawStore = JSON.parse(fs.readFileSync(path.join(process.env.DSH_HTTP_VISUAL_DIR, 'store.json'), 'utf8'))
  assert.equal(Object.hasOwn(rawStore.history.find((item) => item.id === sent.historyId).request, 'contract'), false)

  const caseOut = await service.createCase({
    projectRef: project.id,
    cwd: workspace,
    input: { key: 'send-check-ok', name: 'Send check ok', requestId: sendReq.request.id, assertions: [{ type: 'status', op: 'eq', expected: '200' }] },
  })
  const suiteOut = await service.createSuite({
    projectRef: project.id,
    cwd: workspace,
    input: { key: 'send-suite', name: 'Send suite', steps: [{ caseId: caseOut.case.id }] },
  })
  const testRun = await tools.get('http_visual_run').execute({ project: project.id, target: 'suite', ref: suiteOut.suite.id }, exec)
  assert.equal(testRun.ok, true, testRun.summary)
  assert.equal(testRun.status, 'passed')
  const run = storeMod.loadStore().flowRuns.find((item) => item.id === testRun.runId)
  assert.ok(run)
  assert.equal(Object.hasOwn(run.steps[0].request, 'contract'), false)
  assert.equal(JSON.stringify(run).includes('CONTRACT_SHOULD_NOT_BE_PERSISTED_IN_HISTORY'), false)
})

test('export-contract CLI writes the same Markdown and reports usage errors', async () => {
  const expected = docs.buildContractMarkdown(storeMod.loadStore(), { projectId: project.id }).markdown
  const stdout = await runNode('bin/export-contract.mjs', ['--project', project.id, '--out', '-'])
  assert.equal(stdout.status, 0, stdout.stderr)
  assert.equal(stdout.stdout, expected)
  const outFile = path.join(root, 'api-contract.md')
  const file = await runNode('bin/export-contract.mjs', ['--project=' + project.id, '--out', outFile])
  assert.equal(file.status, 0, file.stderr)
  assert.equal(file.stdout, '')
  assert.equal(fs.readFileSync(outFile, 'utf8'), expected)
  const unknown = await runNode('bin/export-contract.mjs', ['--project', 'missing-project'])
  assert.equal(unknown.status, 2)
  assert.equal(JSON.parse(unknown.stderr.trim()).code, 'project_not_found')
  const help = await runNode('bin/export-contract.mjs', ['--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /^Usage: dsh-http-visual-export-contract/)
})

test('client request model carries the contract through drafts and server payloads', () => {
  const empty = clientModel.emptyRequest('p_test')
  assert.equal(empty.contract, '')
  const draft = { ...empty, name: 'Draft', url: '{{baseUrl}}/draft', contract: '## 响应\n- id: string' }
  const payload = clientModel.toServer(draft)
  assert.equal(payload.contract, '## 响应\n- id: string')
  const back = clientModel.fromServer({ ...payload, id: 'r_test', rev: 1 })
  assert.equal(back.contract, '## 响应\n- id: string')
})
