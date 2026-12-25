import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { makeTempRoot } from './helpers.mjs'

const root = makeTempRoot('dsh-http-visual-opt-')
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
const workspace = path.join(root, 'workspace')
fs.mkdirSync(workspace, { recursive: true })

const hits = { ok: 0, slow: 0 }
const target = http.createServer((req, res) => {
  if (req.url.startsWith('/slow')) {
    hits.slow += 1
    const timer = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
      }
    }, 5000)
    req.on('close', () => clearTimeout(timer))
    return
  }
  hits.ok += 1
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('{"ok":true}')
})
await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + target.address().port

const mod = await import('../src/host/index.js')
const { loadStore } = await import('../src/host/store.js')
const live = await import('../src/host/live.js')
const registry = new Map()
const registeredTools = []
const ctx = {
  effect(fn) {
    return fn()
  },
  tools: {
    register(tool) {
      registeredTools.push(tool)
      registry.set(tool.name, tool)
      return () => {}
    },
  },
  inject() {},
}
mod.apply(ctx)
const exec = { agent: { session: { header: { id: 'sess_optimization' } } } }

after(() => {
  target.closeAllConnections()
  target.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function snapshotStore() {
  const store = loadStore()
  return JSON.parse(JSON.stringify({
    revision: store.revision,
    flowRuns: store.flowRuns,
    requests: store.requests,
    cases: store.cases,
    suites: store.suites,
    flows: store.flows,
    history: store.history,
  }))
}

test('agent surface registers four tools and stays within the prompt budget', () => {
  assert.deepEqual(registeredTools.map((tool) => tool.name).sort(), ['http_visual_assets', 'http_visual_history', 'http_visual_run', 'http_visual_send'])
  let total = 0
  const over = []
  for (const tool of registeredTools) {
    if (tool.description.length > 220) over.push(tool.name + '=' + tool.description.length)
    assert.doesNotMatch(tool.description, /0\.14\.|0\.15\.|旧 action|已移除/)
    const size = JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters }).length
    total += size
    console.log(tool.name, 'description:', tool.description.length, 'schema chars:', size)
  }
  assert.deepEqual(over, [])
  assert.ok(total <= 10000, 'description+parameters total is ' + total + ' chars')
})

test('overview auto-registers; other actions require an explicit known project', async () => {
  const assets = registry.get('http_visual_assets')
  const unregistered = path.join(root, 'not-registered-yet')
  fs.mkdirSync(unregistered, { recursive: true })
  const before = await assets.execute({ project: unregistered, kind: 'request', action: 'list' }, exec)
  assert.equal(before.ok, false)
  assert.equal(before.code, 'project_not_found')
  const all = await assets.execute({ project: 'all', kind: 'request', action: 'list' }, exec)
  assert.equal(all.ok, true)
  assert.equal(all.projectId, null)
  const badAction = await assets.execute({ project: workspace, action: 'replay' }, exec)
  assert.equal(badAction.ok, false)
  assert.equal(badAction.code, 'invalid_arguments')
  const overview = await assets.execute({ project: unregistered, action: 'overview' }, exec)
  assert.equal(overview.ok, true)
  assert.equal(overview.text, undefined)
  assert.equal(overview.summary.length <= 2000, true)
  const afterRegister = await assets.execute({ project: unregistered, kind: 'request', action: 'list' }, exec)
  assert.equal(afterRegister.ok, true)
  assert.equal(afterRegister.projectId, overview.project.id)
})

test('dry-run has no store, verification or live side effects for flow/case/suite', async () => {
  const assets = registry.get('http_visual_assets')
  const runTool = registry.get('http_visual_run')
  const projectOut = await assets.execute({ project: workspace, action: 'overview' }, exec)
  const projectId = projectOut.project.id
  assert.equal(projectOut.ok, true)
  const savedOk = await assets.execute({
    project: workspace, kind: 'request', action: 'save',
    input: { name: 'Opt ok', key: 'opt-ok', method: 'GET', url: base + '/ok' },
  }, exec)
  const savedSlow = await assets.execute({
    project: workspace, kind: 'request', action: 'save',
    input: { name: 'Opt slow', key: 'opt-slow', method: 'GET', url: base + '/slow' },
  }, exec)
  assert.equal(savedOk.ok, true)
  assert.equal(savedSlow.ok, true)
  const flow = await assets.execute({
    project: workspace, kind: 'flow', action: 'save',
    input: { name: 'Opt flow', steps: [{ requestId: savedSlow.request.id }, { requestId: savedOk.request.id }] },
  }, exec)
  assert.equal(flow.ok, true, JSON.stringify(flow))
  const testCase = await assets.execute({
    project: workspace, kind: 'case', action: 'save',
    input: { name: 'Opt case', requestId: savedSlow.request.id },
  }, exec)
  assert.equal(testCase.ok, true, JSON.stringify(testCase))
  const suite = await assets.execute({
    project: workspace, kind: 'suite', action: 'save',
    input: { name: 'Opt suite', steps: [{ caseId: testCase.case.id }] },
  }, exec)
  assert.equal(suite.ok, true, JSON.stringify(suite))

  const before = snapshotStore()
  const hitsBefore = { ...hits }
  const eventsBefore = live.liveSnapshot(projectId).events.length
  for (const targetRun of [
    { target: 'flow', ref: flow.flow.id },
    { target: 'case', ref: testCase.case.id },
    { target: 'suite', ref: suite.suite.id },
  ]) {
    const out = await runTool.execute({ project: workspace, ...targetRun, dryRun: true, verbosity: 'summary' }, exec)
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.dryRun, true)
    assert.equal(out.revision, null)
    assert.match(out.summary, /^Dry run/)
    assert.equal(out.run.steps[0].request, undefined)
    assert.equal(out.run.steps[0].response, undefined)
  }
  assert.deepEqual(hits, hitsBefore, 'dry-run must not touch the network')
  assert.deepEqual(snapshotStore(), before, 'dry-run must not mutate the store')
  assert.equal(live.liveSnapshot(projectId).events.length, eventsBefore, 'dry-run must not publish live events')
})

test('maxRunMs aborts a slow run, persists cancelled, and cannot verify requests', async () => {
  const assets = registry.get('http_visual_assets')
  const runTool = registry.get('http_visual_run')
  const projectOut = await assets.execute({ project: workspace, action: 'overview' }, exec)
  const projectId = projectOut.project.id
  const savedOk = await assets.execute({
    project: workspace, kind: 'request', action: 'save',
    input: { name: 'Opt ok 2', key: 'opt-ok-2', method: 'GET', url: base + '/ok' },
  }, exec)
  const savedSlow = await assets.execute({
    project: workspace, kind: 'request', action: 'save',
    input: { name: 'Opt slow 2', key: 'opt-slow-2', method: 'GET', url: base + '/slow' },
  }, exec)
  const slowFlow = await assets.execute({
    project: workspace, kind: 'flow', action: 'save',
    input: { name: 'Opt slow flow', steps: [{ requestId: savedSlow.request.id }, { requestId: savedOk.request.id }] },
  }, exec)
  const fastFlow = await assets.execute({
    project: workspace, kind: 'flow', action: 'save',
    input: { name: 'Opt fast flow', steps: [{ requestId: savedOk.request.id }] },
  }, exec)
  assert.equal(slowFlow.ok, true)
  assert.equal(fastFlow.ok, true)

  const verifyBefore = loadStore().requests.filter((item) => item.id === savedOk.request.id || item.id === savedSlow.request.id).map((item) => item.lastVerifiedAt)
  const hitsBefore = { ...hits }
  const started = Date.now()
  const out = await runTool.execute({ project: workspace, target: 'flow', ref: slowFlow.flow.id, maxRunMs: 1000, verbosity: 'summary' }, exec)
  const elapsed = Date.now() - started
  assert.equal(out.ok, false)
  assert.equal(out.code, 'run_deadline_exceeded')
  assert.equal(out.status, 'cancelled')
  assert.ok(elapsed >= 900 && elapsed < 3500, 'elapsed ' + elapsed)
  assert.equal(out.run.error.code, 'run_deadline_exceeded')
  assert.equal(out.run.steps[0].error.code, 'run_deadline_exceeded')
  assert.equal(out.run.steps[1].notRun, true)
  assert.equal(out.run.steps[1].reason, 'deadline_exceeded')
  assert.equal(hits.slow, hitsBefore.slow + 1)
  assert.equal(hits.ok, hitsBefore.ok, 'second step must not run after the deadline')
  const persisted = loadStore().flowRuns.find((item) => item.id === out.runId)
  assert.equal(persisted.status, 'cancelled')
  assert.equal(persisted.error.code, 'run_deadline_exceeded')
  const verifyAfter = loadStore().requests.filter((item) => item.id === savedOk.request.id || item.id === savedSlow.request.id).map((item) => item.lastVerifiedAt)
  assert.deepEqual(verifyAfter, verifyBefore)

  const invalid = await runTool.execute({ project: workspace, target: 'flow', ref: fastFlow.flow.id, maxRunMs: 500 }, exec)
  assert.equal(invalid.ok, false)
  assert.equal(invalid.code, 'invalid_arguments')
  const fast = await runTool.execute({ project: workspace, target: 'flow', ref: fastFlow.flow.id }, exec)
  assert.equal(fast.ok, true, 'a later run must not inherit the expired timer')
  assert.equal(fast.status, 'passed')
  assert.match(fast.summary, /通过/)
})

test('assets manages flows end to end and lists with project=all only explicitly', async () => {
  const assets = registry.get('http_visual_assets')
  const projectOut = await assets.execute({ project: workspace, action: 'overview' }, exec)
  const created = await assets.execute({
    project: workspace, kind: 'flow', action: 'save',
    input: { name: 'CRUD flow', description: 'first', steps: [{ request: { name: 'CRUD inline', method: 'GET', url: base + '/ok' } }] },
  }, exec)
  assert.equal(created.ok, true, JSON.stringify(created))
  const id = created.flow.id
  const gotByName = await assets.execute({ project: workspace, kind: 'flow', action: 'get', id: 'CRUD flow' }, exec)
  assert.equal(gotByName.ok, true)
  assert.equal(gotByName.flow.id, id)
  const listed = await assets.execute({ project: 'all', kind: 'flow', action: 'list' }, exec)
  assert.equal(listed.ok, true)
  assert.equal(listed.projectId, null)
  assert.ok(listed.flows.some((item) => item.id === id))
  const updated = await assets.execute({
    project: workspace, kind: 'flow', action: 'update', id: 'CRUD flow',
    input: { description: 'updated', steps: [{ requestId: gotByName.flow.steps[0].requestId }] },
  }, exec)
  assert.equal(updated.ok, true, JSON.stringify(updated))
  assert.equal(updated.flow.description, 'updated')
  assert.equal(updated.flow.steps[0].requestId, gotByName.flow.steps[0].requestId)
  const denied = await assets.execute({ project: workspace, kind: 'flow', action: 'delete', id }, exec)
  assert.equal(denied.ok, false)
  assert.equal(denied.code, 'confirm_required')
  const deleted = await assets.execute({ project: workspace, kind: 'flow', action: 'delete', id: 'CRUD flow', confirm: true }, exec)
  assert.equal(deleted.ok, true)
  assert.equal(deleted.deleted, id)
})
