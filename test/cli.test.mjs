import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-http-visual-cli-'))
const dataDir = path.join(root, 'data')
process.env.DSH_HTTP_VISUAL_DIR = dataDir
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const target = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, id: 'u1' }))
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetBase = 'http://127.0.0.1:' + target.address().port

const service = await import('../src/host/service.js')
const created = await service.createRequest({
  projectRef: workspace,
  cwd: workspace,
  sessionId: 'sess_cli',
  input: {
    name: 'CLI request',
    method: 'GET',
    url: targetBase + '/json',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  },
})
const requestId = created.request.id
const passingCase = await service.createCase({
  projectRef: workspace,
  cwd: workspace,
  sessionId: 'sess_cli',
  input: { key: 'cli-passing', name: 'CLI passing', requestId },
})
const passingSuite = await service.createSuite({
  projectRef: workspace,
  cwd: workspace,
  sessionId: 'sess_cli',
  input: { key: 'cli-suite', name: 'CLI suite', steps: [{ caseId: passingCase.case.id }] },
})
const failingCase = await service.createCase({
  projectRef: workspace,
  cwd: workspace,
  sessionId: 'sess_cli',
  input: {
    key: 'cli-failing',
    name: 'CLI failing',
    requestId,
    assertions: [{ type: 'status', op: 'eq', expected: '500' }],
  },
})
await service.createSuite({
  projectRef: workspace,
  cwd: workspace,
  sessionId: 'sess_cli',
  input: { key: 'cli-failing-suite', name: 'CLI failing suite', steps: [{ caseId: failingCase.case.id }] },
})

after(() => {
  target.closeAllConnections()
  target.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function runCli(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, ['bin/run-suite.mjs', ...args], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: dataDir, DSH_HOME: path.join(root, 'home') },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      const status = error === null ? 0 : (typeof error.code === 'number' ? error.code : 2)
      resolve({ status, stdout, stderr })
    })
  })
}

test('export-workspace prints deterministic JSON for --out -', async () => {
  const result = await new Promise((resolve) => {
    execFile(process.execPath, ['bin/export-workspace.mjs', '--out', '-'], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: dataDir, DSH_HOME: path.join(root, 'home') },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      const status = error === null ? 0 : (typeof error.code === 'number' ? error.code : 2)
      resolve({ status, stdout, stderr })
    })
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(fs.existsSync(path.join(path.resolve('.'), '-')), false)
  const pack = JSON.parse(result.stdout)
  assert.equal(pack.format, 'dsh-http-visual-workspace')
  assert.match(pack.digest, /^[0-9a-f]{64}$/)
  assert.equal(pack.requests.some((item) => item.createdAt !== undefined), false)
})

test('export-workspace persists legacy assertion ids for repeat runs', async () => {
  const storePath = path.join(dataDir, 'store.json')
  const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'))
  for (const request of raw.requests || []) for (const assertion of request.assertions || []) delete assertion.id
  for (const item of raw.cases || []) for (const assertion of item.assertions || []) delete assertion.id
  for (const list of [raw.flows || [], raw.suites || []]) {
    for (const item of list) for (const step of item.steps || []) for (const assertion of step.assertions || []) delete assertion.id
  }
  fs.writeFileSync(storePath, JSON.stringify(raw, null, 2) + '\n')
  const run = () => new Promise((resolve) => {
    execFile(process.execPath, ['bin/export-workspace.mjs', '--out', '-'], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: dataDir, DSH_HOME: path.join(root, 'home') },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : 2, stdout, stderr })
    })
  })
  const first = await run()
  assert.equal(first.status, 0, first.stderr)
  const second = await run()
  assert.equal(second.status, 0, second.stderr)
  assert.equal(first.stdout, second.stdout)
  const pack = JSON.parse(first.stdout)
  assert.ok(pack.requests.length > 0)
  assert.ok(pack.requests.every((request) => request.assertions.every((assertion) => /^a_/.test(assertion.id))))
})

test('export-workspace serializes concurrent legacy assertion id migration', async () => {
  const storePath = path.join(dataDir, 'store.json')
  const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'))
  for (const request of raw.requests || []) for (const assertion of request.assertions || []) delete assertion.id
  for (const item of raw.cases || []) for (const assertion of item.assertions || []) delete assertion.id
  for (const list of [raw.flows || [], raw.suites || []]) {
    for (const item of list) for (const step of item.steps || []) for (const assertion of step.assertions || []) delete assertion.id
  }
  fs.writeFileSync(storePath, JSON.stringify(raw, null, 2) + '\n')
  const run = () => new Promise((resolve) => {
    execFile(process.execPath, ['bin/export-workspace.mjs', '--out', '-'], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: dataDir, DSH_HOME: path.join(root, 'home') },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : 2, stdout, stderr })
    })
  })
  const [first, second] = await Promise.all([run(), run()])
  assert.equal(first.status, 0, first.stderr)
  assert.equal(second.status, 0, second.stderr)
  assert.equal(first.stdout, second.stdout)
  const persisted = JSON.parse(fs.readFileSync(storePath, 'utf8'))
  const persistedIds = new Set()
  for (const request of persisted.requests || []) for (const assertion of request.assertions || []) persistedIds.add(assertion.id)
  for (const item of persisted.cases || []) for (const assertion of item.assertions || []) persistedIds.add(assertion.id)
  for (const list of [persisted.flows || [], persisted.suites || []]) {
    for (const item of list) for (const step of item.steps || []) for (const assertion of step.assertions || []) persistedIds.add(assertion.id)
  }
  const pack = JSON.parse(first.stdout)
  const exported = []
  for (const request of pack.requests || []) for (const assertion of request.assertions || []) exported.push(assertion.id)
  for (const item of pack.cases || []) for (const assertion of item.assertions || []) exported.push(assertion.id)
  for (const list of [pack.flows || [], pack.suites || []]) {
    for (const item of list) for (const step of item.steps || []) for (const assertion of step.assertions || []) exported.push(assertion.id)
  }
  assert.ok(exported.length > 0)
  for (const id of exported) assert.ok(persistedIds.has(id), 'export id ' + id + ' was not persisted')
  assert.equal(fs.existsSync(storePath + '.lock'), false)
})

test('export-workspace serializes concurrent v1 legacy migration', async () => {
  const legacyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-http-visual-v1-'))
  const home = path.join(legacyRoot, 'home')
  const legacyData = path.join(legacyRoot, 'data')
  const legacyDir = path.join(home, 'postman-desktop')
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.writeFileSync(path.join(legacyDir, 'store.json'), JSON.stringify({
    version: 1,
    collections: [{
      name: '旧集合',
      requests: [{ name: '旧请求', method: 'GET', url: 'https://legacy.example/api' }],
    }],
  }), 'utf8')
  const run = () => new Promise((resolve) => {
    execFile(process.execPath, ['bin/export-workspace.mjs', '--out', '-'], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: legacyData, DSH_HOME: home },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : 2, stdout, stderr })
    })
  })
  try {
    const [first, second] = await Promise.all([run(), run()])
    assert.equal(first.status, 0, first.stderr)
    assert.equal(second.status, 0, second.stderr)
    assert.equal(first.stdout, second.stdout)
    const persisted = JSON.parse(fs.readFileSync(path.join(legacyData, 'store.json'), 'utf8'))
    assert.equal(persisted.requests.length, 1)
    assert.equal(fs.existsSync(path.join(legacyData, 'store.json.lock')), false)
    assert.equal(fs.existsSync(path.join(legacyData, 'store.json.v1.bak')), true)
  } finally {
    fs.rmSync(legacyRoot, { recursive: true, force: true })
  }
})

test('export-workspace without a project exits 2 with a usage error', async () => {
  const emptyDir = path.join(root, 'empty-data')
  const result = await new Promise((resolve) => {
    execFile(process.execPath, ['bin/export-workspace.mjs'], {
      cwd: path.resolve('.'),
      env: { ...process.env, DSH_HTTP_VISUAL_DIR: emptyDir, DSH_HOME: path.join(root, 'home') },
      encoding: 'utf8',
      timeout: 60000,
    }, (error, stdout, stderr) => {
      const status = error === null ? 0 : (typeof error.code === 'number' ? error.code : 2)
      resolve({ status, stdout, stderr })
    })
  })
  assert.equal(result.status, 2)
  assert.equal(JSON.parse(result.stderr.trim()).code, 'project_required')
})

test('run-suite prints a JSON report and exits zero when the suite passes', async () => {
  const result = await runCli(['--suite', 'cli-suite'])
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.run.status, 'passed')
  assert.equal(report.run.suiteId, passingSuite.suite.id)
  assert.equal(report.steps[0].caseId, passingCase.case.id)
  assert.equal(report.comparison.newFailures, 0)
})

test('run-suite emits JUnit XML for CI', async () => {
  const result = await runCli(['--suite', 'cli-suite', '--format', 'junit'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /<testsuites tests="1" failures="0"/)
  assert.match(result.stdout, /<testcase classname="CLI suite" name="CLI passing"/)
})

test('run-suite emits a self-contained HTML report', async () => {
  const out = path.join(root, 'report.html')
  const result = await runCli(['--suite', 'cli-suite', '--format', 'html', '--out', out])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '')
  const html = fs.readFileSync(out, 'utf8')
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /CLI suite/)
  assert.match(html, /CLI passing/)
  assert.match(html, /<style>/)
  assert.doesNotMatch(html, /<script/i)
})

test('run-suite exits one for a failing suite and supports a case filter', async () => {
  const result = await runCli(['--suite', 'cli-failing-suite', '--select', 'case', '--case', 'cli-failing'])
  assert.equal(result.status, 1, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.run.status, 'failed')
  assert.equal(report.run.suiteSelection, 'case')
  assert.equal(report.steps.length, 1)
  assert.equal(report.steps[0].ok, false)
})
