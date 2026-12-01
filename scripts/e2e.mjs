#!/usr/bin/env node
// Real-host E2E for dsh-http-request-visual.
//
// Starts a disposable DSH web host, exercises the HTTP routes and the eight
// agent tools, validates every tool schema and representative value with the
// real @deepseek-ai/dsh-tools validator, and writes a JSON evidence file.
//
// Usage:
//   node scripts/e2e.mjs [--port 61028] [--work C:/workspace/.tmp-e2e] \
//     [--result <path>] [--evidence <path>] [--keep]
//
// Environment overrides:
//   DSH_BIN          path to the DSH lib/bin.js
//   DSH_TOOLS_ENTRY  path to @deepseek-ai/dsh-tools/lib/index.js
//   DSH_HOME         ignored; the runner always uses <work>/dsh-home
//   E2E_PORT         default port when --port is absent

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { assertInsideWork, assertSafeWorkDir, isMarkedWorkDir } from './e2e-safety.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'))

function portable(target) {
  const relative = path.relative(repo, target)
  return (relative === '' ? '.' : relative).split(path.sep).join('/')
}
const version = pkg.version
const node = process.execPath
const args = process.argv.slice(2)

function arg(name, fallback) {
  const index = args.indexOf(name)
  return index === -1 ? fallback : args[index + 1]
}

// No author-specific path is baked in. Point DSH_BIN (or --dsh-bin) at the
// installed DSH lib/bin.js; DSH_TOOLS_ENTRY defaults to the sibling package.
const dshBin = process.env.DSH_BIN || arg('--dsh-bin', '')
const defaultTools = dshBin
  ? path.join(path.dirname(dshBin), '..', 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'index.js')
  : ''
const hostToolsEntry = process.env.DSH_TOOLS_ENTRY || defaultTools
const keep = args.includes('--keep')

if (dshBin === '') {
  console.error('DSH_BIN must point at the installed @deepseek-ai/dsh/lib/bin.js (or pass --dsh-bin)')
  process.exit(2)
}
if (hostToolsEntry === '') {
  console.error('DSH_TOOLS_ENTRY must point at @deepseek-ai/dsh-tools/lib/index.js')
  process.exit(2)
}

const port = Number(arg('--port', process.env.E2E_PORT || '61028'))
const work = path.resolve(arg('--work', path.join(repo, '.tmp-e2e-' + version)))
// Never reuse an inherited DSH_HOME: the runner always creates its own home
// inside work. The work directory is cleaned only after the safety guard has
// proven that it is absent, empty, or already marked as disposable.
const dshHome = path.join(work, 'dsh-home')
const dataDir = path.join(work, 'data')
const toolData = path.join(work, 'tool-data')
const workspace = path.join(work, 'workspace')
const toolWorkspace = path.join(work, 'tool-workspace')
const toolHome = path.join(work, 'home')
const resultFile = path.resolve(arg('--result', work + '-result.json'))
const verificationFile = arg('--evidence', '')
const verification = verificationFile === ''
  ? {}
  : JSON.parse(fs.readFileSync(path.resolve(verificationFile), 'utf8'))
const baseUrl = 'http://127.0.0.1:' + port

try {
  assertSafeWorkDir(work, { repo })
} catch (error) {
  console.error((error.code || 'unsafe_work_dir') + ': ' + error.message)
  process.exit(2)
}

for (const dir of [dataDir, toolData, workspace, toolWorkspace, toolHome, dshHome]) {
  assertInsideWork(work, dir)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

// Give the disposable home its own profile that links this checkout. The
// profile is never shared with the user's desktop home.
const profileDir = path.join(dshHome, 'profiles', 'http-visual-e2e')
fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({
  name: 'dsh-profile-http-visual-e2e',
  private: true,
  dependencies: { 'dsh-http-request-visual': 'link:' + repo },
  dsh: {
    profile: {
      bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-http-request-visual'],
    },
  },
}, null, 2) + '\n')
const profileLink = path.join(profileDir, 'node_modules', 'dsh-http-request-visual')
if (!fs.existsSync(profileLink)) fs.symlinkSync(repo, profileLink, 'junction')
if (keep) console.log('keep: ' + work)

const emptyStore = {
  schemaVersion: 6,
  revision: 0,
  updatedAt: new Date().toISOString(),
  projects: [], collections: [], requests: [], environments: [], history: [],
  flows: [], cases: [], suites: [], flowRuns: [],
  settings: {
    historyLimit: 200,
    responseSampleBytes: 4096,
    activeEnvironmentByProject: {},
    legacyActiveEnvironmentId: null,
    migrate: null,
  },
}
const hostStoreFile = path.join(dataDir, 'store.json')
fs.writeFileSync(hostStoreFile, JSON.stringify(emptyStore, null, 2))

const target = http.createServer((req, res) => {
  if (req.url.startsWith('/fail')) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'boom' }))
    return
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, token: 'abc123', url: req.url }))
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const targetBase = 'http://127.0.0.1:' + target.address().port

const checks = {}
const evidence = {}
function check(name, actual, expected) {
  checks[name] = actual === expected
  if (actual !== expected) {
    console.log('FAIL ' + name + ' actual=' + JSON.stringify(actual) + ' expected=' + JSON.stringify(expected))
  }
}

async function api(pathname, options = {}) {
  const response = await fetch(baseUrl + pathname, {
    ...options,
    headers: {
      'x-dsh-http-visual': '1',
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.headers || {}),
    },
  })
  const text = await response.text()
  let body = null
  try { body = JSON.parse(text) } catch { body = text }
  return { status: response.status, body }
}

let host = null
let hostLog = ''
function waitForHost() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('host start timeout: ' + hostLog.slice(-2000))), 90000)
    const onData = (chunk) => {
      hostLog += chunk.toString()
      if (hostLog.includes('dsh web: ' + baseUrl)) {
        clearTimeout(timer)
        resolve()
      }
    }
    host.stdout.on('data', onData)
    host.stderr.on('data', onData)
    host.on('error', (error) => {
      clearTimeout(timer)
      reject(new Error('host spawn failed: ' + error.message))
    })
    host.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error('host exited early: ' + code + ' ' + hostLog.slice(-2000)))
    })
  })
}

let exitCode = 1
try {
  const fixture = spawnSync(node, ['scripts/host-fixture.mjs'], { cwd: repo, encoding: 'utf8' })
  check('hostFixture', fixture.status, 0)
  if (fixture.status !== 0) console.log(fixture.stdout + fixture.stderr)

  host = spawn(node, [dshBin, '--profile', 'http-visual-e2e', '--host', '127.0.0.1', '--port', String(port), '--no-open'], {
    cwd: work,
    env: { ...process.env, DSH_HOME: dshHome, DSH_HTTP_VISUAL_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  await waitForHost()

  let health = null
  for (let attempt = 0; attempt < 75; attempt += 1) {
    try {
      const response = await api('/api/dsh-http-visual/health')
      if (response.status === 200) { health = response.body; break }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (health === null) throw new Error('health unavailable')
  check('healthVersion', health.version, version)
  check('clientBuilt', health.clientBuilt, true)
  check('hostRevision', health.revision, 0)
  evidence.host = {
    version: health.version,
    baseUrl,
    profile: 'http-visual-e2e',
    revision: health.revision,
    storeBytes: health.store?.bytes,
    projects: health.store?.projects,
    history: health.store?.history,
  }
  check('hostStoreBytes', evidence.host.storeBytes, fs.statSync(hostStoreFile).size)
  check('hostStoreBytesPositive', typeof evidence.host.storeBytes === 'number' && evidence.host.storeBytes > 0, true)
  check('hostProjects', evidence.host.projects, 0)
  check('hostHistory', evidence.host.history, 0)

  const boot = await api('/api/dsh-http-visual/bootstrap?ensure=1&cwd=' + encodeURIComponent(workspace))
  check('bootstrapStatus', boot.status, 200)
  const project = boot.body.ensured.project
  check('projectCreated', typeof project.id, 'string')
  evidence.projectId = project.id
  evidence.demo = { projectId: project.id, targetBaseUrl: targetBase, workspace: portable(workspace) }

  const httpSend = await api('/api/dsh-http-visual/send', {
    method: 'POST',
    body: JSON.stringify({
      project: project.id,
      request: {
        method: 'GET',
        url: targetBase + '/ok?http=1',
        assertions: [{ type: 'status', op: 'eq', expected: '200' }],
      },
    }),
  })
  check('httpSendStatus', httpSend.status, 200)
  check('httpSendOk', httpSend.body.ok, true)
  check('httpHistoryId', typeof httpSend.body.historyId, 'string')
  check('httpRequestObject', httpSend.body.result?.request !== null
    && typeof httpSend.body.result?.request === 'object'
    && !Array.isArray(httpSend.body.result.request)
    && Object.getPrototypeOf(httpSend.body.result.request) === Object.prototype, true)
  check('httpRequestHasNoAssertionsKey', Object.hasOwn(httpSend.body.result?.request || {}, 'assertions'), false)
  evidence.httpHistoryId = httpSend.body.historyId

  const httpDry = await api('/api/dsh-http-visual/send', {
    method: 'POST',
    body: JSON.stringify({ project: project.id, request: { method: 'GET', url: targetBase + '/ok?httpdry=1' }, dryRun: true }),
  })
  check('httpDryRunStatus', httpDry.status, 200)
  check('httpDryRun', httpDry.body.dryRun, true)
  check('httpDryRunCallId', httpDry.body.callId, null)
  check('httpDryRunHistoryId', httpDry.body.historyId, null)

  const history = await api('/api/dsh-http-visual/history?project=' + encodeURIComponent(project.id) + '&limit=5')
  check('httpHistoryStatus', history.status, 200)
  check('httpHistoryTotal', history.body.total >= 1, true)
  const allHistory = await api('/api/dsh-http-visual/history?project=all&limit=5')
  check('httpHistoryAllStatus', allHistory.status, 200)
  check('httpHistoryAllProjectId', allHistory.body.projectId, undefined)
  const finalHealth = await api('/api/dsh-http-visual/health')
  check('finalRevision', finalHealth.body.revision >= 1, true)
  evidence.finalRevision = finalHealth.body.revision
  evidence.host.finalRevision = finalHealth.body.revision
  evidence.host.storeBytes = finalHealth.body.store?.bytes
  evidence.host.projects = finalHealth.body.store?.projects
  evidence.host.history = finalHealth.body.store?.history

  process.env.DSH_HTTP_VISUAL_DIR = toolData
  process.env.DSH_HOME = toolHome
  process.env.DSH_HTTP_VISUAL_STRICT_OUTPUT = '1'
  const plugin = await import(pathToFileURL(path.join(repo, 'src/host/index.js')).href + '?e2e=' + Date.now())
  const contract = await import(pathToFileURL(path.join(repo, 'src/host/output-contract.js')).href + '?e2e=' + Date.now())
  const hostSchema = await import(pathToFileURL(hostToolsEntry).href)
  const tools = new Map()
  plugin.apply({
    effect(fn) { return fn() },
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    inject() {},
  })
  check('toolCount', tools.size, 8)
  const exec = { agent: { session: { header: { id: 'sess_e2e_' + version.replace(/\./g, '_') } } } }
  for (const [name, tool] of tools) {
    try {
      hostSchema.assertSupportedJsonSchema(tool.output.schema)
      checks['hostSchema_' + name] = true
    } catch (error) {
      checks['hostSchema_' + name] = false
      console.log('FAIL host schema ' + name + ' ' + error.message)
    }
  }

  const toolSend = await tools.get('http_visual_send').execute({
    project: toolWorkspace,
    url: targetBase + '/ok?tool=1',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  contract.assertLossless(toolSend)
  contract.assertSupportedOutputSchema(tools.get('http_visual_send').output.schema)
  const toolSchemaErrors = hostSchema.validateJsonSchemaValue(tools.get('http_visual_send').output.schema, toolSend, '')
  check('toolDefaultOk', toolSend.ok, true)
  check('toolDefaultRequestObject', toolSend.result?.request !== null
    && typeof toolSend.result?.request === 'object'
    && !Array.isArray(toolSend.result.request)
    && Object.getPrototypeOf(toolSend.result.request) === Object.prototype, true)
  check('toolDefaultObjectAssertions', Object.hasOwn(toolSend.result?.request || {}, 'assertions'), false)
  check('toolDefaultSchemaErrors', toolSchemaErrors.length, 0)
  check('toolDefaultHistoryId', typeof toolSend.historyId, 'string')
  evidence.toolProjectId = toolSend.project?.id
  evidence.toolHistoryId = toolSend.historyId

  const toolDry = await tools.get('http_visual_send').execute({
    project: toolWorkspace,
    url: targetBase + '/ok?tooldry=1',
    dryRun: true,
  }, exec)
  contract.assertLossless(toolDry)
  const drySchemaErrors = hostSchema.validateJsonSchemaValue(tools.get('http_visual_send').output.schema, toolDry, '')
  check('toolDryRun', toolDry.dryRun, true)
  check('toolDryRunCallId', toolDry.callId, null)
  check('toolDryRunHistoryId', toolDry.historyId, null)
  check('toolDryRunSchemaErrors', drySchemaErrors.length, 0)

  const toolFail = await tools.get('http_visual_send').execute({
    project: toolWorkspace,
    url: targetBase + '/fail',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  }, exec)
  contract.assertLossless(toolFail)
  check('toolFailureOk', toolFail.ok, false)
  check('toolFailureCode', toolFail.code, 'assertion_failed')
  evidence.failureHistoryId = toolFail.historyId

  const toolHistory = await tools.get('http_visual_history').execute({ project: 'all', limit: 5 }, exec)
  contract.assertLossless(toolHistory)
  const historySchemaErrors = hostSchema.validateJsonSchemaValue(tools.get('http_visual_history').output.schema, toolHistory, '')
  check('toolHistoryAllProjectId', toolHistory.projectId, null)
  check('toolHistorySchemaErrors', historySchemaErrors.length, 0)

  const flowSave = await tools.get('http_visual_flow').execute({
    action: 'save',
    project: toolWorkspace,
    name: 'E2E ' + version,
    steps: [
      {
        request: { method: 'GET', url: targetBase + '/ok?flow=1' },
        extract: [{ variable: 'token', from: 'json', path: '$.token' }],
      },
      {
        request: { method: 'GET', url: targetBase + '/ok?flow={{token}}' },
        assertions: [{ type: 'status', op: 'eq', expected: '200' }],
      },
    ],
  }, exec)
  contract.assertLossless(flowSave)
  check('flowSaveId', typeof flowSave.flow?.id, 'string')
  check('flowSaveSteps', Array.isArray(flowSave.flow?.steps) && flowSave.flow.steps.length === 2, true)
  const flowRun = await tools.get('http_visual_flow').execute({ action: 'run', project: toolWorkspace, flow: flowSave.flow.id, verbosity: 'summary' }, exec)
  contract.assertLossless(flowRun)
  const flowSchemaErrors = hostSchema.validateJsonSchemaValue(tools.get('http_visual_flow').output.schema, flowRun, '')
  check('flowRunStatus', flowRun.run?.status, 'passed')
  check('flowRunSteps', flowRun.run?.steps?.length, 2)
  check('flowRunSchemaErrors', flowSchemaErrors.length, 0)
  evidence.flowId = flowSave.flow.id
  evidence.flowRunId = flowRun.run?.id

  const toolStore = fs.readFileSync(path.join(toolData, 'store.json'), 'utf8')
  const storedValue = JSON.parse(toolStore)
  evidence.toolRevision = storedValue.revision
  evidence.toolProjects = storedValue.projects.length
  evidence.toolHistory = storedValue.history.length
  evidence.toolFlowRuns = storedValue.flowRuns.length
  evidence.toolRequests = storedValue.requests.length
  evidence.toolFlows = storedValue.flows.length
  function findNullKey(value, key, at = '$') {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        const hit = findNullKey(value[index], key, at + '[' + index + ']')
        if (hit !== null) return hit
      }
      return null
    }
    if (value === null || typeof value !== 'object') return null
    if (Object.hasOwn(value, key) && value[key] === null) return at + '.' + key
    for (const name of Object.keys(value)) {
      const hit = findNullKey(value[name], key, at + '.' + name)
      if (hit !== null) return hit
    }
    return null
  }
  check('storeHasNoNullAssertions', findNullKey(storedValue, 'assertions'), null)
  check('storeHasNoNullAssertionFailures', findNullKey(storedValue, 'assertionFailures'), null)

  const endHealth = await api('/api/dsh-http-visual/health')
  evidence.finalStoreBytes = endHealth.body.store?.bytes
  check('finalStoreBytes', evidence.finalStoreBytes, fs.statSync(hostStoreFile).size)
  check('finalStoreBytesPositive', typeof evidence.finalStoreBytes === 'number' && evidence.finalStoreBytes > 0, true)
  check('finalProjects', endHealth.body.store?.projects, 1)
  check('finalHistory', endHealth.body.store?.history, 1)
  evidence.toolStoreBytes = fs.statSync(path.join(toolData, 'store.json')).size
  check('toolRevision', typeof evidence.toolRevision === 'number' && evidence.toolRevision > 0, true)
  check('toolProjects', evidence.toolProjects, 1)
  check('toolHistory', evidence.toolHistory, 2)
  check('toolFlowRuns', evidence.toolFlowRuns, 1)
  check('toolRequests', evidence.toolRequests, 2)
  check('toolFlows', evidence.toolFlows, 1)
  check('toolStoreBytes', typeof evidence.toolStoreBytes === 'number' && evidence.toolStoreBytes > 0, true)
  const allTrue = Object.values(checks).every(Boolean)
  const result = {
    version,
    generatedAt: new Date().toISOString(),
    baseUrl,
    dataDir: portable(dataDir),
    toolData: portable(toolData),
    host: evidence.host,
    demo: evidence.demo,
    tests: verification.tests ?? null,
    smoke: verification.smoke ?? null,
    checks,
    checkCount: Object.keys(checks).length,
    evidence,
    reproduction: [
      'npm run test:fixture',
      'DSH_BIN=<dsh/lib/bin.js> npm run e2e -- --port 61028 --evidence <verification.json>',
      'DSH_TOOLS_ENTRY=<dsh-tools/lib/index.js> npm run test:host',
    ],
    bundle: {
      bytes: fs.statSync(path.join(repo, 'client.js')).size,
      sha256: createHash('sha256').update(fs.readFileSync(path.join(repo, 'client.js'))).digest('hex'),
    },
    allTrue,
  }
  fs.writeFileSync(resultFile, JSON.stringify(result, null, 2) + '\n')
  console.log((allTrue ? 'PASS' : 'FAIL') + ' ' + Object.values(checks).filter(Boolean).length + '/' + Object.keys(checks).length + ' checks')
  console.log('result: ' + resultFile)
  exitCode = allTrue ? 0 : 1
} finally {
  if (host !== null) {
    const exited = new Promise((resolve) => {
      if (host.exitCode !== null || host.signalCode !== null) return resolve()
      host.once('exit', resolve)
      setTimeout(resolve, 5000)
    })
    try { host.kill('SIGKILL') } catch {}
    await exited
  }
  target.closeAllConnections()
  target.close()
  if (!keep) {
    try {
      if (!isMarkedWorkDir(work)) throw new Error('work directory no longer carries the E2E marker')
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (error) {
      console.warn('warning: could not remove work directory ' + work + ': ' + error.message)
    }
  }
}
process.exit(exitCode)
