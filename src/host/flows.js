// Flow (scenario) orchestration: ordered steps over saved requests, cross-step
// variable extraction, sequential execution and persisted run records.
//
// A flow belongs to a project and never copies request payloads: each step
// references a saved request, so editing the request updates every flow that
// uses it. Step-level variables, extra assertions and extractors are stored on
// the step. Execution reuses the same engine as a single send, which keeps
// assertions, redaction and network policy identical.

import { getPath } from './assertions.js'
import { executeRequest, historyResponseSample } from './engine.js'
import { findProject } from './projects.js'
import { ensureProjectByCwd } from './service.js'
import {
  StoreError,
  findFlow,
  findFlowRun,
  findRequest,
  loadStore,
  mutate,
  normalizeFlow,
  normalizeFlowStep,
  publicFlow,
  publicRun,
  publicRunSummary,
} from './store.js'
import { clone, isObject, newId, nowIso, str } from './util.js'
import { collectVariables } from './variables.js'

const MAX_STEPS = 100
const MAX_DELAY_MS = 10000

function uniqueFlowName(store, projectId, base, exceptId = '') {
  const taken = new Set(
    (store.flows || [])
      .filter((flow) => flow.projectId === projectId && flow.id !== exceptId)
      .map((flow) => flow.name.toLowerCase()),
  )
  let name = str(base, '未命名流程').trim() || '未命名流程'
  if (!taken.has(name.toLowerCase())) return name
  let index = 2
  while (taken.has((name + ' ' + index).toLowerCase())) index += 1
  return name + ' ' + index
}

async function projectFor(projectRef, cwd) {
  const store = loadStore()
  if (typeof projectRef === 'string' && projectRef.trim() !== '') {
    const found = findProject(store, projectRef.trim())
    if (found !== null) return found
    throw new StoreError('project_not_found', '项目不存在: ' + projectRef, 404)
  }
  if (typeof cwd === 'string' && cwd.trim() !== '') {
    const ensured = await ensureProjectByCwd(cwd.trim())
    return ensured.project
  }
  throw new StoreError('project_required', '需要 projectId 或工作区路径', 400)
}

export function resolveFlow(store, ref, projectId = '') {
  if (typeof ref !== 'string' || ref.trim() === '') return null
  const needle = ref.trim()
  const scoped = (store.flows || []).filter((flow) => projectId === '' || flow.projectId === projectId)
  return scoped.find((flow) => flow.id === needle)
    || scoped.find((flow) => flow.name === needle)
    || scoped.find((flow) => flow.name.toLowerCase() === needle.toLowerCase())
    || null
}

export function listFlows(projectId = '') {
  const store = loadStore()
  const flows = (store.flows || [])
    .filter((flow) => projectId === '' || flow.projectId === projectId)
    .slice()
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
  const lastRuns = new Map()
  for (const run of store.flowRuns || []) {
    const current = lastRuns.get(run.flowId)
    if (current === undefined || String(run.startedAt) > String(current.startedAt)) lastRuns.set(run.flowId, run)
  }
  return flows.map((flow) => ({
    ...publicFlow(flow),
    lastRun: lastRuns.has(flow.id) ? publicRunSummary(lastRuns.get(flow.id)) : null,
  }))
}

export async function createFlow(options) {
  const { projectRef, cwd, input, sessionId = '' } = options
  const project = await projectFor(projectRef, cwd)
  return mutate((draft) => {
    const payload = isObject(input) ? input : {}
    const flow = normalizeFlow({ ...payload, projectId: project.id, id: undefined })
    flow.name = uniqueFlowName(draft, project.id, flow.name)
    flow.steps = flow.steps.slice(0, MAX_STEPS)
    draft.flows.push(flow)
    return {
      flow: publicFlow(clone(flow)),
      project: clone(project),
      revision: draft.revision,
      sessionId,
    }
  }, { domains: ['flows'], projectId: project.id })
}

function mergeMaskedStepVariables(existing, incoming) {
  const steps = Array.isArray(existing.steps) ? existing.steps : []
  for (const step of incoming) {
    const previous = steps.find((item) => item.id === step.id)
    if (previous === undefined) continue
    for (const variable of step.variables) {
      if (variable.value !== '***') continue
      const found = (previous.variables || []).find((item) => item.key === variable.key)
      if (found !== undefined) variable.value = found.value
    }
  }
  return incoming
}

export async function updateFlow(id, patch) {
  return mutate((draft) => {
    const flow = findFlow(draft, id)
    if (flow === null) throw new StoreError('flow_not_found', '流程不存在: ' + id, 404)
    const payload = isObject(patch) ? patch : {}
    if (payload.baseRev !== undefined && payload.baseRev !== null && payload.baseRev !== '') {
      const expected = Number(payload.baseRev)
      if (!Number.isInteger(expected) || expected !== flow.rev) {
        throw new StoreError('flow_rev_conflict', '流程已被其他窗口修改', 409, { rev: flow.rev })
      }
    }
    if (typeof payload.name === 'string' && payload.name.trim() !== '') {
      flow.name = uniqueFlowName(draft, flow.projectId, payload.name.trim(), flow.id)
    }
    if (typeof payload.description === 'string') flow.description = payload.description
    if (payload.stopOnFailure !== undefined) flow.stopOnFailure = payload.stopOnFailure !== false
    if (Array.isArray(payload.steps)) {
      const steps = payload.steps.slice(0, MAX_STEPS).map((step) => normalizeFlowStep(step))
      flow.steps = mergeMaskedStepVariables(flow, steps)
    }
    flow.updatedAt = nowIso()
    flow.rev = (Number.isInteger(flow.rev) ? flow.rev : 1) + 1
    return { flow: publicFlow(clone(flow)), revision: draft.revision }
  }, { domains: ['flows'] })
}

export async function deleteFlow(id) {
  return mutate((draft) => {
    const index = (draft.flows || []).findIndex((flow) => flow.id === id)
    if (index < 0) throw new StoreError('flow_not_found', '流程不存在: ' + id, 404)
    const [flow] = draft.flows.splice(index, 1)
    draft.flowRuns = (draft.flowRuns || []).filter((run) => run.flowId !== id)
    return { deleted: true, flowId: flow.id, projectId: flow.projectId, revision: draft.revision }
  }, { domains: ['flows', 'flowRuns'] })
}

function variablesToObject(input) {
  const out = {}
  if (Array.isArray(input)) {
    for (const row of input) {
      if (!isObject(row) || row.enabled === false) continue
      const key = str(row.key, '').trim()
      if (key === '') continue
      out[key] = row.value === null || row.value === undefined ? '' : String(row.value)
    }
    return out
  }
  if (isObject(input)) {
    for (const [key, value] of Object.entries(input)) {
      if (String(key).trim() === '') continue
      out[String(key)] = value === null || value === undefined ? '' : String(value)
    }
  }
  return out
}

function extractValue(extractor, result) {
  const response = result.response
  if (response === null || response === undefined) return { ok: false, error: '没有响应可提取' }
  if (extractor.from === 'status') return { ok: true, value: String(response.status) }
  if (extractor.from === 'header') {
    const name = str(extractor.header, '').trim().toLowerCase()
    if (name === '') return { ok: false, error: '缺少响应头名称' }
    const row = (response.headers || []).find((header) => String(header.key).toLowerCase() === name)
    if (row === undefined) return { ok: false, error: '响应头不存在: ' + extractor.header }
    return { ok: true, value: String(row.value) }
  }
  if (response.binary === true) return { ok: false, error: '二进制响应不能按文本提取' }
  const bodyText = String(response.bodyText || '')
  if (extractor.from === 'body') {
    const source = str(extractor.regex, '').trim()
    if (source === '') return { ok: false, error: '缺少正则表达式' }
    let pattern
    try {
      pattern = new RegExp(source)
    } catch (error) {
      return { ok: false, error: '正则无效: ' + String(error && error.message ? error.message : error) }
    }
    const match = pattern.exec(bodyText)
    if (match === null) return { ok: false, error: '正文未匹配正则' }
    return { ok: true, value: match[1] === undefined ? match[0] : match[1] }
  }
  let parsed
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    return { ok: false, error: '响应不是合法 JSON' }
  }
  const found = getPath(parsed, extractor.path)
  if (found.found !== true) return { ok: false, error: '路径不存在: ' + extractor.path }
  const value = found.value
  return { ok: true, value: typeof value === 'string' ? value : JSON.stringify(value) }
}

function abortedStep(step, index, request, label) {
  return {
    index,
    stepId: step.id,
    requestId: step.requestId,
    name: label,
    method: request === null ? 'GET' : request.method,
    url: request === null ? '' : request.url,
    skipped: false,
    cancelled: true,
    notRun: false,
    reason: 'cancelled',
    ok: false,
    status: null,
    ms: 0,
    size: 0,
    assertions: { passed: 0, total: 0, results: [] },
    extract: {},
    error: { code: 'cancelled', message: '运行已取消' },
    warnings: [],
    request: null,
    response: null,
    startedAt: nowIso(),
    finishedAt: nowIso(),
  }
}

function notRunStep(step, index, request, label, reason) {
  return {
    index,
    stepId: step.id,
    requestId: step.requestId,
    name: label,
    method: request === null ? 'GET' : request.method,
    url: request === null ? '' : request.url,
    skipped: false,
    cancelled: false,
    notRun: true,
    reason,
    ok: false,
    status: null,
    ms: 0,
    size: 0,
    assertions: { passed: 0, total: 0, results: [] },
    extract: {},
    error: null,
    warnings: [],
    request: null,
    response: null,
    startedAt: '',
    finishedAt: '',
  }
}

function delay(ms, signal) {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.min(ms, MAX_DELAY_MS))
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

const activeRuns = new Map()
const activeByFlow = new Map()
const recentRuns = new Map()
const runListeners = new Set()
const MAX_RUN_EVENTS = 2000
const RECENT_RUN_LIMIT = 20
const RECENT_RUN_TTL_MS = 5 * 60 * 1000

function eventStep(step) {
  const safe = publicRun({ variables: {}, steps: [step] }).steps[0]
  if (safe.request) safe.request = { ...safe.request, bodyPreview: '', bodyText: undefined }
  if (safe.response) safe.response = { ...safe.response, bodyText: '', bodyPreview: '', bodyBase64: undefined }
  return safe
}

function eventRun(run) {
  const safe = publicRun(run)
  return {
    ...safe,
    steps: (Array.isArray(safe.steps) ? safe.steps : []).map((step) => {
      const copy = { ...step }
      if (copy.request) copy.request = { ...copy.request, bodyPreview: '', bodyText: undefined }
      if (copy.response) copy.response = { ...copy.response, bodyText: '', bodyPreview: '', bodyBase64: undefined }
      return copy
    }),
  }
}

function runTotals(steps, total) {
  const list = Array.isArray(steps) ? steps : []
  const executed = list.filter((step) => step.queued !== true && step.skipped !== true && step.notRun !== true && step.cancelled !== true)
  return {
    total,
    done: list.length,
    queued: list.filter((step) => step.queued === true).length,
    executed: executed.length,
    passed: executed.filter((step) => step.ok === true).length,
    failed: executed.filter((step) => step.ok !== true).length,
    skipped: list.filter((step) => step.skipped === true).length,
    notRun: list.filter((step) => step.notRun === true).length,
    cancelled: list.filter((step) => step.cancelled === true).length,
  }
}

function publishRunEvent(entry, type, payload) {
  entry.seq += 1
  const event = {
    v: 1,
    runId: entry.runId,
    seq: entry.seq,
    at: nowIso(),
    type,
    projectId: entry.projectId,
    flowId: entry.flowId,
    ...payload,
  }
  entry.events.push(event)
  if (entry.events.length > MAX_RUN_EVENTS) entry.events.splice(0, entry.events.length - MAX_RUN_EVENTS)
  for (const listener of runListeners) {
    try {
      listener(event)
    } catch {
      /* listeners must not break a run */
    }
  }
  return event
}

function pruneRecentRuns() {
  const cutoff = Date.now() - RECENT_RUN_TTL_MS
  for (const [id, entry] of recentRuns) {
    if (entry.finishedMs < cutoff) recentRuns.delete(id)
  }
  while (recentRuns.size > RECENT_RUN_LIMIT) {
    const oldest = recentRuns.keys().next().value
    if (oldest === undefined) break
    recentRuns.delete(oldest)
  }
}

function planSteps(store, flow) {
  const requests = new Map((store.requests || []).map((request) => [request.id, request]))
  return flow.steps.map((step, index) => {
    const request = step.requestId === null ? null : requests.get(step.requestId) || null
    return {
      index,
      stepId: step.id,
      requestId: step.requestId,
      name: step.name || (request === null ? '未绑定请求' : request.name),
      method: request === null ? 'GET' : request.method,
      url: request === null ? '' : request.url,
      queued: true,
      phase: 'queued',
      skipped: false,
      notRun: false,
      cancelled: false,
      reason: '',
      ok: null,
      status: null,
      ms: 0,
      size: 0,
      assertions: { passed: 0, total: 0, results: [] },
      extract: {},
      error: null,
      warnings: [],
      request: null,
      response: null,
      startedAt: '',
      finishedAt: '',
    }
  })
}

export function subscribeRunEvents(listener) {
  runListeners.add(listener)
  return () => runListeners.delete(listener)
}

export function listActiveRuns(projectId = '') {
  return Array.from(activeRuns.values())
    .filter((entry) => projectId === '' || entry.projectId === projectId)
    .map((entry) => publicRun(entry.run))
}

export function getRunSnapshot(id) {
  const entry = activeRuns.get(id)
  return entry ? publicRun(entry.run) : null
}

export function getRunEvents(id, after = 0) {
  const entry = activeRuns.get(id) || recentRuns.get(id)
  if (!entry) return null
  return {
    runId: id,
    lastSeq: entry.seq,
    events: entry.events.filter((event) => event.seq > after),
  }
}

export function cancelRun(id) {
  const entry = activeRuns.get(id)
  if (!entry) throw new StoreError('run_not_running', '运行已结束或不存在: ' + id, 409)
  entry.controller.abort()
  publishRunEvent(entry, 'run.cancel', { status: 'cancelling' })
  return { runId: id, status: 'cancelling' }
}

export async function recoverInterruptedRuns() {
  if (activeRuns.size > 0) return 0
  const store = loadStore()
  const running = (store.flowRuns || []).filter((run) => run.status === 'running')
  if (running.length === 0) return 0
  const finishedAt = nowIso()
  await mutate((draft) => {
    for (const run of draft.flowRuns) {
      if (run.status !== 'running') continue
      run.status = 'interrupted'
      run.finishedAt = finishedAt
      run.error = { code: 'interrupted', message: '运行被中断' }
    }
    return { recovered: running.length }
  }, { domains: ['flowRuns'] })
  return running.length
}

async function executeFlow(options) {
  const {
    store,
    flow,
    project,
    variables,
    environment,
    stopOnFailure,
    source,
    sessionId,
    signal,
    runId,
    onEvent,
    startedAt: startStamp,
    startedMs: startMs,
  } = options
  const stop = stopOnFailure === undefined ? flow.stopOnFailure !== false : stopOnFailure !== false
  const runVariables = variablesToObject(variables)
  const collected = collectVariables(store, project.id, environment)
  const startedAt = startStamp || nowIso()
  const startedMs = startMs || Date.now()
  const steps = []
  let failed = false
  let aborted = false
  const emit = (type, payload) => {
    if (typeof onEvent === 'function') onEvent(type, payload)
  }
  const pushStep = (step) => {
    steps.push(step)
    emit('run.step', {
      step: eventStep(step),
      totals: runTotals(steps, flow.steps.length),
      variables: publicRun({ variables: runVariables }).variables,
    })
  }
  for (let index = 0; index < flow.steps.length; index += 1) {
    const step = flow.steps[index]
    const request = step.requestId === null ? null : findRequest(store, step.requestId)
    const label = step.name || (request === null ? '未绑定请求' : request.name)
    if (signal && signal.aborted) {
      aborted = true
      failed = true
      pushStep(abortedStep(step, index, request, label))
      break
    }
    if (step.enabled === false) {
      pushStep({
        index, stepId: step.id, requestId: step.requestId, name: label,
        method: request === null ? 'GET' : request.method,
        url: request === null ? '' : request.url,
        skipped: true, cancelled: false, notRun: false, queued: false, phase: 'skipped', reason: 'disabled',
        ok: true, status: null, ms: 0, size: 0,
        assertions: { passed: 0, total: 0, results: [] }, extract: {},
        error: null, warnings: [], request: null, response: null,
        startedAt: nowIso(), finishedAt: nowIso(),
      })
      continue
    }
    if (request === null) {
      failed = true
      pushStep({
        index, stepId: step.id, requestId: step.requestId, name: label,
        method: 'GET', url: '', skipped: false, ok: false, queued: false, phase: 'failed', status: null, ms: 0, size: 0,
        assertions: { passed: 0, total: 0, results: [] }, extract: {},
        error: { code: 'request_not_found', message: '步骤引用的请求不存在: ' + str(step.requestId, '') },
        warnings: [], request: null, response: null, startedAt: nowIso(), finishedAt: nowIso(),
      })
      if (stop) break
      continue
    }
    emit('run.step.start', {
      step: {
        index,
        stepId: step.id,
        requestId: step.requestId,
        name: label,
        method: request.method,
        url: request.url,
        queued: false,
        phase: step.delayMs > 0 ? 'delaying' : 'sending',
        startedAt: nowIso(),
      },
    })
    if (step.delayMs > 0) await delay(step.delayMs, signal)
    if (signal && signal.aborted) {
      // Aborted during the step delay: record the step as cancelled instead of
      // sending a request whose signal is already aborted.
      aborted = true
      failed = true
      pushStep(abortedStep(step, index, request, label))
      break
    }
    const stepStarted = Date.now()
    const stepStartedAt = nowIso()
    const stepVariables = variablesToObject(step.variables)
    const overrides = { ...runVariables, ...stepVariables }
    const requestForStep = {
      ...clone(request),
      assertions: [...(request.assertions || []), ...(step.assertions || [])],
    }
    let result
    try {
      result = await executeRequest({
        request: requestForStep,
        store,
        projectId: project.id,
        environmentId: collected.selectedId || environment,
        overrides,
        signal,
      })
    } catch (error) {
      result = {
        ok: false,
        code: 'internal_error',
        message: String(error && error.message ? error.message : error),
        request: { method: request.method, url: request.url, headers: [], bodyPreview: '' },
        assertions: { passed: 0, total: 0, results: [] },
        timing: { ms: Date.now() - stepStarted },
        warnings: [],
        error: { code: 'internal_error', message: String(error && error.message ? error.message : error) },
      }
    }
    if (signal && signal.aborted) {
      // The request was aborted while it was in flight. Record the step as
      // cancelled instead of a failure and stop the run.
      aborted = true
      failed = true
      const cancelledStep = abortedStep(step, index, request, label)
      cancelledStep.ms = (result.timing && result.timing.ms) || 0
      cancelledStep.request = result.request || null
      cancelledStep.startedAt = stepStartedAt
      cancelledStep.finishedAt = nowIso()
      pushStep(cancelledStep)
      break
    }
    const extract = {}
    let extractFailed = false
    for (const extractor of step.extract) {
      const outcome = extractValue(extractor, result)
      if (outcome.ok) {
        runVariables[extractor.variable] = outcome.value
        extract[extractor.variable] = { ok: true, value: outcome.value, from: extractor.from }
        continue
      }
      if (extractor.required !== true && extractor.defaultValue !== '') {
        runVariables[extractor.variable] = extractor.defaultValue
        extract[extractor.variable] = { ok: true, value: extractor.defaultValue, from: extractor.from, fallback: true }
        continue
      }
      extract[extractor.variable] = { ok: false, error: outcome.error, from: extractor.from, required: extractor.required !== false }
      if (extractor.required !== false) extractFailed = true
    }
    const assertions = isObject(result.assertions) ? result.assertions : { passed: 0, total: 0, results: [] }
    const assertionsOk = assertions.total === 0 || assertions.passed === assertions.total
    const stepOk = result.ok === true && assertionsOk && !extractFailed
    let error = null
    if (!stepOk) {
      if (extractFailed) error = { code: 'extract_failed', message: '必需变量提取失败' }
      else if (!assertionsOk) error = { code: 'assertion_failed', message: '断言未通过 (' + assertions.passed + '/' + assertions.total + ')' }
      else error = result.error || { code: result.code || 'request_failed', message: result.message || '' }
    }
    pushStep({
      index,
      stepId: step.id,
      requestId: step.requestId,
      name: label,
      method: (result.request && result.request.method) || request.method,
      url: (result.request && result.request.url) || request.url,
      skipped: false,
      queued: false,
      phase: stepOk ? 'passed' : 'failed',
      ok: stepOk,
      status: result.response ? result.response.status : null,
      ms: (result.timing && result.timing.ms) || 0,
      size: result.response ? result.response.size : 0,
      assertions,
      extract,
      error,
      warnings: Array.isArray(result.warnings) ? result.warnings : [],
      request: result.request || null,
      response: result.response ? historyResponseSample(result) : null,
      startedAt: stepStartedAt,
      finishedAt: nowIso(),
    })
    if (!stepOk) {
      failed = true
      if (stop) break
    }
  }
  const notRunReason = aborted ? 'cancelled' : (failed && stop ? 'stop_on_failure' : '')
  if (notRunReason !== '') {
    for (let index = steps.length; index < flow.steps.length; index += 1) {
      const step = flow.steps[index]
      const request = step.requestId === null ? null : findRequest(store, step.requestId)
      const label = step.name || (request === null ? '未绑定请求' : request.name)
      pushStep(notRunStep(step, index, request, label, notRunReason))
    }
  }
  const finishedAt = nowIso()
  const run = {
    id: runId,
    flowId: flow.id,
    flowName: flow.name,
    projectId: project.id,
    status: aborted ? 'cancelled' : (failed ? 'failed' : 'passed'),
    source,
    sessionId,
    environmentId: collected.selectedId,
    environmentName: collected.selectedName || '',
    stopOnFailure: stop,
    variables: runVariables,
    startedAt,
    finishedAt,
    ms: Date.now() - startedMs,
    steps,
    error: aborted
      ? { code: 'cancelled', message: '运行已取消' }
      : (failed ? { code: 'flow_failed', message: '流程存在失败步骤' } : null),
  }
  return { run, totals: runTotals(steps, flow.steps.length) }
}

export async function startRun(options = {}) {
  const {
    flowId,
    variables,
    environment,
    stopOnFailure,
    source = 'panel',
    sessionId = '',
    signal,
  } = options
  const store = loadStore()
  const flow = findFlow(store, flowId)
  if (flow === null) throw new StoreError('flow_not_found', '流程不存在: ' + flowId, 404)
  const project = (store.projects || []).find((item) => item.id === flow.projectId) || null
  if (project === null) throw new StoreError('project_not_found', '项目不存在: ' + flow.projectId, 404)
  const existing = activeByFlow.get(flow.id)
  if (existing) throw new StoreError('run_in_progress', '该流程已有运行中的任务', 409, { runId: existing.runId })
  const stop = stopOnFailure === undefined ? flow.stopOnFailure !== false : stopOnFailure !== false
  const startedAt = nowIso()
  const startedMs = Date.now()
  const runId = newId('run')
  const plan = planSteps(store, flow)
  const initial = {
    id: runId,
    flowId: flow.id,
    flowName: flow.name,
    projectId: project.id,
    status: 'running',
    source: ['panel', 'agent', 'mcp', 'import'].includes(source) ? source : 'panel',
    sessionId,
    environmentId: environment === undefined || environment === null || environment === '' ? null : String(environment),
    environmentName: '',
    stopOnFailure: stop,
    variables: {},
    startedAt,
    finishedAt: '',
    ms: 0,
    steps: plan,
    error: null,
  }
  const saved = await mutate((draft) => {
    draft.flowRuns.push(clone(initial))
    return { revision: draft.revision }
  }, { domains: ['flowRuns'], projectId: project.id })
  const controller = new AbortController()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  const entry = {
    runId,
    flowId: flow.id,
    projectId: project.id,
    controller,
    seq: 0,
    events: [],
    run: initial,
    startedAt,
    startedMs,
    finishedMs: 0,
    done: null,
  }
  activeRuns.set(runId, entry)
  activeByFlow.set(flow.id, entry)
  publishRunEvent(entry, 'run.start', { run: eventRun(initial), total: plan.length })
  const onEvent = (type, payload) => {
    if (payload && payload.step && Number.isInteger(payload.step.index)) {
      entry.run.steps[payload.step.index] = payload.step
      entry.run.ms = Date.now() - startedMs
      entry.run.status = 'running'
    }
    if (payload && payload.variables) entry.run.variables = payload.variables
    publishRunEvent(entry, type, payload)
  }
  const done = (async () => {
    try {
      const out = await executeFlow({
        store,
        flow,
        project,
        variables,
        environment,
        stopOnFailure: stop,
        source: initial.source,
        sessionId,
        signal: controller.signal,
        runId,
        onEvent,
        startedAt,
        startedMs,
      })
      const final = out.run
      const savedFinal = await mutate((draft) => {
        const index = draft.flowRuns.findIndex((run) => run.id === runId)
        if (index >= 0) draft.flowRuns[index] = final
        else draft.flowRuns.push(final)
        return { run: publicRun(clone(final)), revision: draft.revision }
      }, { domains: ['flowRuns'], projectId: project.id })
      entry.run = final
      publishRunEvent(entry, 'run.end', {
        run: eventRun(final),
        totals: out.totals,
        status: final.status,
        revision: savedFinal.revision,
      })
      return { run: savedFinal.run, flow: publicFlow(flow), project: clone(project), revision: savedFinal.revision, totals: out.totals }
    } catch (error) {
      const failedRun = {
        ...entry.run,
        status: 'failed',
        finishedAt: nowIso(),
        ms: Date.now() - startedMs,
        error: { code: 'internal_error', message: String(error && error.message ? error.message : error) },
      }
      try {
        await mutate((draft) => {
          const index = draft.flowRuns.findIndex((run) => run.id === runId)
          if (index >= 0) draft.flowRuns[index] = failedRun
          else draft.flowRuns.push(failedRun)
          return { revision: draft.revision }
        }, { domains: ['flowRuns'], projectId: project.id })
      } catch {
        /* keep the original error */
      }
      publishRunEvent(entry, 'run.end', {
        run: eventRun(failedRun),
        totals: runTotals(failedRun.steps, flow.steps.length),
        status: 'failed',
        error: failedRun.error,
      })
      throw error
    } finally {
      activeRuns.delete(runId)
      activeByFlow.delete(flow.id)
      entry.finishedMs = Date.now()
      recentRuns.set(runId, entry)
      pruneRecentRuns()
    }
  })()
  entry.done = done
  done.catch(() => undefined)
  return {
    runId,
    run: publicRun(initial),
    flow: publicFlow(flow),
    project: clone(project),
    revision: saved.revision,
    done,
  }
}

export async function runFlow(options = {}) {
  const started = await startRun(options)
  return started.done
}

export function listFlowRuns(flowId, limit = 20) {
  const store = loadStore()
  const cap = Math.min(Math.max(Number(limit) || 20, 1), 100)
  return (store.flowRuns || [])
    .filter((run) => run.flowId === flowId)
    .slice()
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .slice(0, cap)
    .map(publicRunSummary)
}

export function getFlowRun(runId) {
  const store = loadStore()
  const run = findFlowRun(store, runId)
  if (run === null) throw new StoreError('run_not_found', '运行记录不存在: ' + runId, 404)
  return publicRun(run)
}

export async function clearFlowRuns(flowId) {
  return mutate((draft) => {
    const before = (draft.flowRuns || []).length
    draft.flowRuns = (draft.flowRuns || []).filter((run) => run.flowId !== flowId)
    return { removed: before - draft.flowRuns.length, revision: draft.revision }
  }, { domains: ['flowRuns'] })
}

export { extractValue, variablesToObject }
