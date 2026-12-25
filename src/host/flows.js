// Flow (scenario) orchestration: ordered steps over saved requests, cross-step
// variable extraction, sequential execution and persisted run records.
//
// A flow belongs to a project and never copies request payloads: each step
// references a saved request, so editing the request updates every flow that
// uses it. Step-level variables, extra assertions and extractors are stored on
// the step. Execution reuses the same engine as a single send, which keeps
// assertions, redaction and network policy identical.

import { getPath } from './assertions.js'
import { createCookieJar } from './cookies.js'
import { executeRequest, historyResponseSample, rawResponseHeadersOf } from './engine.js'
import { publishLive } from './live.js'
import { findProject } from './projects.js'
import { ensureProjectByCwd } from './service.js'
import {
  StoreError,
  findCase,
  findFlow,
  findFlowRun,
  findRequest,
  findMaskedAssertion,
  findSuite,
  loadStore,
  mutate,
  normalizeFlow,
  normalizeFlowStep,
  publicFlow,
  publicRun,
  publicRunSummary,
  restoreMaskedAssertions,
  sensitiveHeadersFor,
} from './store.js'
import { clone, isObject, newId, nowIso, redactUrl, str } from './util.js'
import { collectVariables } from './variables.js'

const MAX_STEPS = 100
const MAX_DELAY_MS = 10000
const MAX_RUN_STEPS = 500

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
    ...publicFlow(flow, store),
    lastRun: lastRuns.has(flow.id) ? publicRunSummary(lastRuns.get(flow.id)) : null,
  }))
}

export async function createFlow(options) {
  const { projectRef, cwd, input, sessionId = '' } = options
  const project = await projectFor(projectRef, cwd)
  return mutate((draft) => {
    const payload = isObject(input) ? input : {}
    const flow = normalizeFlow({ ...payload, projectId: project.id, id: undefined })
    const extraSensitive = sensitiveHeadersFor(draft, project.id)
    flow.steps.forEach((step, index) => {
      const masked = findMaskedAssertion(step.assertions, extraSensitive)
      if (masked < 0) return
      throw new StoreError('masked_value_unresolved', '断言仍含掩码值 ***，无法从掩码还原；请重新填写完整值', 409, {
        field: 'steps[' + index + '].assertions',
        index: masked,
      })
    })
    flow.name = uniqueFlowName(draft, project.id, flow.name)
    flow.steps = flow.steps.slice(0, MAX_STEPS)
    draft.flows.push(flow)
    return {
      flow: publicFlow(clone(flow), draft),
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
      const extraSensitive = sensitiveHeadersFor(draft, flow.projectId)
      const previousSteps = new Map((flow.steps || []).map((step) => [step.id, step]))
      const steps = payload.steps.slice(0, MAX_STEPS).map((raw) => {
        const step = normalizeFlowStep(raw)
        const previous = previousSteps.get(step.id)
        if (previous !== undefined) step.assertions = restoreMaskedAssertions(step.assertions, previous.assertions, extraSensitive)
        return step
      })
      steps.forEach((step, index) => {
        const masked = findMaskedAssertion(step.assertions, extraSensitive)
        if (masked >= 0) {
          throw new StoreError('masked_value_unresolved', '断言仍含掩码值 ***，无法从掩码还原；请重新填写完整值', 409, {
            field: 'steps[' + index + '].assertions',
            index: masked,
          })
        }
      })
      flow.steps = mergeMaskedStepVariables(flow, steps)
    }
    flow.updatedAt = nowIso()
    flow.rev = (Number.isInteger(flow.rev) ? flow.rev : 1) + 1
    return { flow: publicFlow(clone(flow), draft), revision: draft.revision }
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
    const rawRows = rawResponseHeadersOf(result)
    const row = (rawRows.length > 0 ? rawRows : (response.headers || [])).find((header) => String(header.key).toLowerCase() === name)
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

function abortedStep(step, index, request, label, info = null) {
  const code = info && info.code ? info.code : 'cancelled'
  const message = info && info.message ? info.message : '运行已取消'
  const reason = info && info.reason ? info.reason : 'cancelled'
  return {
    index,
    stepId: step.id,
    requestId: step.requestId,
    caseId: step.caseId || null,
        ...rowFields(step),
    name: label,
    method: request === null ? 'GET' : request.method,
    url: request === null ? '' : request.url,
    skipped: false,
    cancelled: true,
    notRun: false,
    reason,
    ok: false,
    status: null,
    ms: 0,
    size: 0,
    assertions: { passed: 0, total: 0, results: [] },
    extract: {},
    error: { code, message },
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
    caseId: step.caseId || null,
        ...rowFields(step),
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

function shouldRetryResult(result) {
  if (!isObject(result) || result.ok === true) return false
  const code = str(result.code, '')
  if (code === 'assertion_failed' || code === 'aborted' || code === 'invalid_url'
    || code === 'private_network_blocked' || code === 'missing_variables'
    || code === 'request_not_found' || code === 'tls') return false
  if (isObject(result.response) && Number(result.response.status) < 500) return false
  return true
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

function liveAssertions(value) {
  if (!value || typeof value !== 'object') return value
  return {
    passed: Number.isFinite(value.passed) ? value.passed : 0,
    total: Number.isFinite(value.total) ? value.total : 0,
    results: [],
  }
}

// Live events cross the panel/agent boundary with sanitized assertion rows:
// liveAssertions() strips assertion results, so the failure detail that mirrors
// them must be stripped too. engine.js puts the same rows into
// error.details.failedAssertions with the raw response value in `actual`, which
// would leak a response body through run.step / run.end even though the
// assertion results themselves are already empty.
function dropFailureDetails(error) {
  if (!isObject(error)) return error
  const out = { ...error }
  if (isObject(out.details) && Array.isArray(out.details.failedAssertions)) {
    const { failedAssertions, ...rest } = out.details
    out.details = Object.keys(rest).length === 0 ? undefined : rest
    if (out.details === undefined) delete out.details
  }
  return out
}

function eventStep(step, store = null) {
  const safe = publicRun({ variables: {}, steps: [step] }, store).steps[0]
  safe.url = redactUrl(safe.url)
  if (safe.request) {
    safe.request = {
      ...safe.request,
      url: redactUrl(safe.request.url),
      bodyPreview: '',
      bodyText: undefined,
    }
  }
  if (safe.response) safe.response = { ...safe.response, bodyText: '', bodyPreview: '', bodyBase64: undefined }
  safe.assertions = liveAssertions(safe.assertions)
  safe.error = dropFailureDetails(safe.error)
  return safe
}

function eventRun(run, store = null) {
  const safe = publicRun(run, store)
  return {
    ...safe,
    steps: (Array.isArray(safe.steps) ? safe.steps : []).map((step) => {
      const copy = { ...step, url: redactUrl(step.url) }
      if (copy.request) {
        copy.request = {
          ...copy.request,
          url: redactUrl(copy.request.url),
          bodyPreview: '',
          bodyText: undefined,
        }
      }
      if (copy.response) copy.response = { ...copy.response, bodyText: '', bodyPreview: '', bodyBase64: undefined }
      copy.assertions = liveAssertions(copy.assertions)
      copy.error = dropFailureDetails(copy.error)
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
  if (entry.run && entry.run.source === 'agent') {
    const { v, seq, at, ...rest } = event
    publishLive({
      ...rest,
      sessionId: event.run && event.run.sessionId ? event.run.sessionId : (entry.run.sessionId || ''),
    })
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
      caseId: step.caseId || null,
        ...rowFields(step),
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
  const store = loadStore()
  return Array.from(activeRuns.values())
    .filter((entry) => projectId === '' || entry.projectId === projectId)
    .map((entry) => publicRun(entry.run, store))
}

export function getRunSnapshot(id) {
  const entry = activeRuns.get(id)
  return entry ? publicRun(entry.run, loadStore()) : null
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
    targetKind = 'flow',
    suiteId = '',
    suiteName = '',
    suiteSelection = '',
    // Undefined means "unset": the network policy falls back to the loopback
    // default. Passing false here would mean the stricter 'public' policy, which
    // also blocks 127.0.0.1 and would break every local test target.
    allowPrivateNetwork,
    verifyTls = true,
    dryRun = false,
    deadline = null,
  } = options
  // A wall-clock deadline and an explicit cancel share the same AbortController.
  // The immutable deadline marker lets the finished run tell them apart.
  const abortInfo = () => (deadline !== null && deadline.hit === true
    ? { code: 'run_deadline_exceeded', message: '运行超过总时限 ' + deadline.ms + ' ms，已中止', reason: 'deadline_exceeded' }
    : { code: 'cancelled', message: '运行已取消', reason: 'cancelled' })
  const stop = stopOnFailure === undefined ? flow.stopOnFailure !== false : stopOnFailure !== false
  const runVariables = variablesToObject(variables)
  const collected = collectVariables(store, project.id, environment)
  const captureBodyBytes = project.settings && Number.isFinite(Number(project.settings.captureBodyBytes))
    ? Number(project.settings.captureBodyBytes)
    : 4096
  const extraSensitive = project.settings && Array.isArray(project.settings.sensitiveHeaders)
    ? project.settings.sensitiveHeaders
    : []
  const startedAt = startStamp || nowIso()
  const startedMs = startMs || Date.now()
  const steps = []
  const cookieJar = createCookieJar()
  let failed = false
  let aborted = false
  const emit = (type, payload) => {
    if (typeof onEvent === 'function') onEvent(type, payload)
  }
  const pushStep = (step) => {
    steps.push(step)
    emit('run.step', {
      step: eventStep(step, store),
      totals: runTotals(steps, flow.steps.length),
      variables: publicRun({ variables: runVariables }).variables,
    })
  }
  for (let index = 0; index < flow.steps.length; index += 1) {
    const step = flow.steps[index]
    const request = step.requestId === null ? null : findRequest(store, step.requestId)
    const label = step.name || (request === null ? '未绑定请求' : request.name)
    if (request !== null && request.projectId !== project.id) {
      failed = true
      pushStep({
        index, stepId: step.id, requestId: step.requestId, caseId: step.caseId || null,
        ...rowFields(step), name: label,
        method: request.method, url: redactUrl(request.url, extraSensitive), skipped: false, ok: false, queued: false, phase: 'failed', status: null, ms: 0, size: 0,
        assertions: { passed: 0, total: 0, results: [] }, extract: {},
        error: { code: 'request_project_mismatch', message: '步骤引用的请求属于其他项目: ' + request.id },
        warnings: [], request: null, response: null, startedAt: nowIso(), finishedAt: nowIso(),
      })
      if (stop) break
      continue
    }
    if (signal && signal.aborted) {
      aborted = true
      failed = true
      pushStep(abortedStep(step, index, request, label, abortInfo()))
      break
    }
    if (step.enabled === false) {
      pushStep({
        index, stepId: step.id, requestId: step.requestId, caseId: step.caseId || null,
        ...rowFields(step), name: label,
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
        index, stepId: step.id, requestId: step.requestId, caseId: step.caseId || null,
        ...rowFields(step), name: label,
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
        caseId: step.caseId || null,
        ...rowFields(step),
        name: label,
        method: request.method,
        url: redactUrl(request.url),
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
      pushStep(abortedStep(step, index, request, label, abortInfo()))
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
    let attempts = 1
    try {
      const attemptLimit = 1 + (Number(step.retries) || 0)
      for (let attempt = 1; attempt <= attemptLimit; attempt += 1) {
        attempts = attempt
        result = await executeRequest({
          request: requestForStep,
          store,
          projectId: project.id,
          environmentId: collected.selectedId || environment,
          overrides,
          timeoutMs: step.timeoutMs === null ? undefined : step.timeoutMs,
          followRedirects: step.followRedirects === null ? undefined : step.followRedirects,
          verifyTls: step.verifyTls === null ? verifyTls : step.verifyTls,
          allowPrivateNetwork: step.allowPrivateNetwork === null ? allowPrivateNetwork : step.allowPrivateNetwork,
          cookieJar,
          signal: dryRun === true ? undefined : signal,
          dryRun,
        })
        if (attempt >= attemptLimit) break
        if (signal && signal.aborted) break
        if (!shouldRetryResult(result)) break
        await delay(step.retryDelayMs, signal)
        if (signal && signal.aborted) break
      }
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
      const cancelledStep = abortedStep(step, index, request, label, abortInfo())
      cancelledStep.ms = (result.timing && result.timing.ms) || 0
      cancelledStep.request = result.request || null
      cancelledStep.startedAt = stepStartedAt
      cancelledStep.finishedAt = nowIso()
      pushStep(cancelledStep)
      break
    }
    const extract = {}
    let extractFailed = false
    const missingExtracts = []
    for (const extractor of step.extract) {
      const outcome = extractValue(extractor, result)
      if (outcome.ok) {
        runVariables[extractor.variable] = outcome.value
        extract[extractor.variable] = { ok: true, value: outcome.value, from: extractor.from }
        continue
      }
      if (extractor.defaultValue !== '') {
        runVariables[extractor.variable] = extractor.defaultValue
        extract[extractor.variable] = { ok: true, value: extractor.defaultValue, from: extractor.from, fallback: true }
        continue
      }
      extract[extractor.variable] = { ok: false, error: outcome.error, from: extractor.from, required: extractor.required !== false }
      if (extractor.required !== false) {
        extractFailed = true
        missingExtracts.push(extractor.variable)
      }
    }
    const assertions = isObject(result.assertions) ? result.assertions : { passed: 0, total: 0, results: [] }
    const assertionsOk = assertions.total === 0 || assertions.passed === assertions.total
    const stepOk = result.ok === true && assertionsOk && !extractFailed
    let error = null
    if (!stepOk) {
      // Report the request's own failure first. When a step never got a
      // response (missing variable, DNS, refused connection) extraction has
      // nothing to read, and blaming the extractor used to hide the real cause.
      if (result.ok !== true) {
        error = result.error || {
          code: str(result.code, '') || (!assertionsOk ? 'assertion_failed' : 'request_failed'),
          message: str(result.message, '') || (!assertionsOk ? '断言未通过 (' + assertions.passed + '/' + assertions.total + ')' : ''),
        }
      } else if (extractFailed) {
        error = {
          code: 'extract_failed',
          message: '必需变量提取失败' + (missingExtracts.length > 0 ? ': ' + missingExtracts.join(', ') : ''),
        }
      } else if (!assertionsOk) {
        error = { code: 'assertion_failed', message: '断言未通过 (' + assertions.passed + '/' + assertions.total + ')' }
      } else {
        error = { code: result.code || 'request_failed', message: result.message || '' }
      }
    }
    pushStep({
      index,
      stepId: step.id,
      requestId: step.requestId,
      caseId: step.caseId || null,
        ...rowFields(step),
      name: label,
      method: (result.request && result.request.method) || request.method,
      url: (result.request && result.request.url) || request.url,
      skipped: false,
      queued: false,
      phase: stepOk ? 'passed' : 'failed',
      ok: stepOk,
      status: result.response ? result.response.status : null,
      ms: (result.timing && result.timing.ms) || 0,
      attempts,
      expectedHttpFailure: result.expectedHttpFailure === true,
      size: result.response ? result.response.size : 0,
      assertions,
      extract,
      error,
      warnings: Array.isArray(result.warnings) ? result.warnings : [],
      request: result.request || null,
      response: result.response ? historyResponseSample(result, captureBodyBytes, extraSensitive) : null,
      startedAt: stepStartedAt,
      finishedAt: nowIso(),
    })
    if (!stepOk) {
      failed = true
      if (stop) break
    }
  }
  const stopped = aborted ? abortInfo() : null
  const notRunReason = stopped !== null ? stopped.reason : (failed && stop ? 'stop_on_failure' : '')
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
    targetKind,
    flowId: flow.id,
    flowName: flow.name,
    suiteId,
    suiteName,
    suiteSelection,
    projectId: project.id,
    status: aborted ? 'cancelled' : (failed ? 'failed' : 'passed'),
    source,
    sessionId,
    environmentId: collected.selectedId,
    environmentName: collected.selectedName || '',
    stopOnFailure: stop,
    dryRun: dryRun === true,
    variables: runVariables,
    startedAt,
    finishedAt,
    ms: Date.now() - startedMs,
    steps,
    error: stopped !== null
      ? { code: stopped.code, message: stopped.message }
      : (failed ? { code: 'flow_failed', message: '流程存在失败步骤' } : null),
  }
  return { run, totals: runTotals(steps, flow.steps.length) }
}

export async function startRun(options = {}) {
  const {
    flowId: requestedFlowId,
    flow: providedFlow,
    targetKind = 'flow',
    suiteId = '',
    suiteName = '',
    suiteSelection = '',
    suiteComplete = true,
    variables,
    environment,
    stopOnFailure,
    source = 'panel',
    sessionId = '',
    signal,
    allowPrivateNetwork,
    verifyTls = true,
    dryRun = false,
    maxRunMs = null,
  } = options
  if (maxRunMs !== null && maxRunMs !== undefined && (!Number.isInteger(maxRunMs) || maxRunMs < 1000 || maxRunMs > 600000)) {
    throw new StoreError('invalid_arguments', 'maxRunMs 必须是 1000 到 600000 之间的整数毫秒', 400)
  }
  const runLimitMs = maxRunMs === undefined || maxRunMs === null ? null : maxRunMs
  const store = loadStore()
  const flow = isObject(providedFlow) ? providedFlow : findFlow(store, requestedFlowId)
  if (flow === null) throw new StoreError('flow_not_found', '流程不存在: ' + requestedFlowId, 404)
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
    targetKind,
    flowId: flow.id,
    flowName: flow.name,
    suiteId,
    suiteName,
    suiteSelection,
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
  // A dry run resolves each step and reports what it would send, but it never
  // writes a run row, never marks requests verified and never touches history.
  const saved = dryRun === true
    ? { revision: null }
    : await mutate((draft) => {
      draft.flowRuns.push(clone(initial))
      return { revision: draft.revision }
    }, { domains: ['flowRuns'], projectId: project.id })
  const controller = new AbortController()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  const deadline = { hit: false, ms: runLimitMs }
  let deadlineTimer = null
  if (runLimitMs !== null && dryRun !== true) {
    deadlineTimer = setTimeout(() => {
      deadline.hit = true
      controller.abort()
    }, runLimitMs)
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref()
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
  if (dryRun !== true) publishRunEvent(entry, 'run.start', { run: eventRun(initial, store), total: plan.length })
  const onEvent = (type, payload) => {
    if (payload && payload.step && Number.isInteger(payload.step.index)) {
      entry.run.steps[payload.step.index] = payload.step
      entry.run.ms = Date.now() - startedMs
      entry.run.status = 'running'
    }
    if (payload && payload.variables) entry.run.variables = payload.variables
    if (dryRun !== true) publishRunEvent(entry, type, payload)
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
        targetKind,
        suiteId,
        suiteName,
        suiteSelection,
        allowPrivateNetwork,
        verifyTls,
        dryRun,
        deadline,
      })
      const final = out.run
      if (deadlineTimer !== null) {
        clearTimeout(deadlineTimer)
        deadlineTimer = null
      }
      let savedFinal
      if (dryRun === true) {
        savedFinal = { run: publicRun(clone(final), store), revision: null }
      } else {
        savedFinal = await mutate((draft) => {
        const index = draft.flowRuns.findIndex((run) => run.id === runId)
        if (index >= 0) draft.flowRuns[index] = final
        else draft.flowRuns.push(final)
        for (const step of final.steps) {
          if (step.ok !== true) continue
          const verifiedAt = step.finishedAt || final.finishedAt
          if (step.requestId) {
            const request = draft.requests.find((item) => item.id === step.requestId)
            if (request) request.lastVerifiedAt = verifiedAt
          }
          if (step.caseId) {
            const testCase = draft.cases.find((item) => item.id === step.caseId)
            if (testCase) testCase.lastVerifiedAt = verifiedAt
          }
        }
        if (final.targetKind === 'suite' && final.suiteId) {
          const suite = draft.suites.find((item) => item.id === final.suiteId)
          if (suite) suite.lastRun = publicRunSummary(final)
        }
        if (final.targetKind === 'case' && final.flowId) {
          const testCase = draft.cases.find((item) => item.id === final.flowId)
          if (testCase) testCase.lastRun = publicRunSummary(final)
        }
        if (final.status === 'passed') {
          if (final.targetKind === 'suite' && final.suiteId && suiteComplete) {
            const suite = draft.suites.find((item) => item.id === final.suiteId)
            if (suite) suite.lastVerifiedAt = final.finishedAt
          }
          if (final.targetKind === 'case' && final.flowId) {
            const testCase = draft.cases.find((item) => item.id === final.flowId)
            if (testCase) testCase.lastVerifiedAt = final.finishedAt
          }
          for (const step of Array.isArray(final.steps) ? final.steps : []) {
            if (step.ok !== true || !step.requestId) continue
            const request = draft.requests.find((item) => item.id === step.requestId)
            if (request) request.lastVerifiedAt = final.finishedAt
          }
        }
        return { run: publicRun(clone(final), draft), revision: draft.revision }
        }, { domains: ['flowRuns', 'requests', 'cases', 'suites'], projectId: project.id })
      }
      entry.run = final
      if (dryRun !== true) {
        publishRunEvent(entry, 'run.end', {
          run: eventRun(final, store),
          totals: out.totals,
          status: final.status,
          revision: savedFinal.revision,
          persisted: true,
        })
      }
      return { run: savedFinal.run, flow: publicFlow(flow, store), project: clone(project), revision: savedFinal.revision, totals: out.totals }
    } catch (error) {
      const failedRun = {
        ...entry.run,
        status: 'failed',
        finishedAt: nowIso(),
        ms: Date.now() - startedMs,
        error: { code: 'internal_error', message: String(error && error.message ? error.message : error) },
      }
      if (dryRun !== true) {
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
          run: eventRun(failedRun, store),
          totals: runTotals(failedRun.steps, flow.steps.length),
          status: 'failed',
          error: failedRun.error,
          persisted: false,
        })
      }
      throw error
    } finally {
      if (deadlineTimer !== null) clearTimeout(deadlineTimer)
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
    run: publicRun(initial, store),
    flow: publicFlow(flow, store),
    project: clone(project),
    revision: saved.revision,
    done,
  }
}

export async function runFlow(options = {}) {
  const started = await startRun(options)
  return started.done
}

function rowFields(step) {
  return { rowId: str(step.rowId, ''), rowName: str(step.rowName, '') }
}

function mergeVariableRows(...groups) {
  const merged = new Map()
  for (const group of groups) {
    for (const row of Array.isArray(group) ? group : []) {
      if (!isObject(row) || str(row.key, '') === '') continue
      merged.set(String(row.key), row)
    }
  }
  return Array.from(merged.values())
}

function mergeExtractRows(...groups) {
  const merged = new Map()
  for (const group of groups) {
    for (const row of Array.isArray(group) ? group : []) {
      if (!isObject(row) || str(row.variable, '') === '') continue
      merged.set(String(row.variable), row)
    }
  }
  return Array.from(merged.values())
}

function latestSuiteRun(store, suiteId, options = {}) {
  const runs = (store.flowRuns || [])
    .filter((run) => run.suiteId === suiteId && run.status !== 'running')
    .slice()
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
  const latest = runs[0] || null
  if (latest === null || options.authoritative !== true) return latest
  const enabledSteps = Number(options.enabledSteps) || 0
  const latestSteps = Array.isArray(latest.steps) ? latest.steps : []
  const latestSelection = str(latest.suiteSelection, '')
  const latestFull = latestSelection === 'all'
    || (latestSelection === '' && enabledSteps > 0 && latestSteps.length >= enabledSteps)
  if (latestSelection === 'failed' || latestFull) return latest
  const baseline = runs.find((run) => {
    const selection = str(run.suiteSelection, '')
    if (selection === 'all' || selection === 'failed') return true
    if (selection === 'case' || selection === 'tag') return false
    return enabledSteps > 0 && (Array.isArray(run.steps) ? run.steps.length : 0) >= enabledSteps
  })
  return baseline || latest
}

function caseRowVariants(testCase) {
  const rows = testCase !== null && Array.isArray(testCase.rows) ? testCase.rows : []
  if (rows.length === 0) return [{ id: '', name: '', variables: [] }]
  return rows.map((row, index) => ({
    id: str(row.id, ''),
    name: str(row.name, '').trim() || ('#' + (index + 1)),
    variables: Array.isArray(row.variables) ? row.variables : [],
  }))
}

function rowStepId(baseId, rowId) {
  return rowId === '' ? baseId : baseId + '__' + rowId
}

function buildSuiteFlow(store, suite, options = {}) {
  const cases = new Map((store.cases || []).map((item) => [item.id, item]))
  const selectedCaseId = str(options.caseId, str(options.case, ''))
  if (options.select === 'case' && selectedCaseId === '') {
    throw new StoreError('case_required', 'select=case 需要 caseId', 400)
  }
  let steps = []
  for (const step of suite.steps || []) {
    if (step.enabled === false) continue
    const testCase = step.caseId ? cases.get(step.caseId) || null : null
    if (step.caseId && testCase === null) {
      throw new StoreError('case_not_found', '用例不存在: ' + step.caseId, 404)
    }
    if (testCase !== null && testCase.projectId !== suite.projectId) {
      throw new StoreError('case_project_mismatch', '套件步骤引用的用例不属于当前项目: ' + testCase.id, 400, { stepId: step.id, name: step.name || '' })
    }
    const requestId = testCase !== null ? testCase.requestId : step.requestId
    const request = requestId === null || requestId === '' ? null : findRequest(store, requestId)
    if (request === null) {
      throw new StoreError('request_not_found', '步骤引用的请求不存在: ' + str(requestId, ''), 404, { stepId: step.id, name: step.name || '' })
    }
    if (request.projectId !== suite.projectId) {
      throw new StoreError('request_project_mismatch', '套件步骤引用的请求不属于当前项目: ' + request.id, 400, { stepId: step.id, name: step.name || '' })
    }
    const baseName = step.name || (testCase !== null ? testCase.name : request.name)
    for (const row of caseRowVariants(testCase)) {
      steps.push({
        id: rowStepId(step.id, row.id),
        suiteStepId: step.id,
        requestId,
        caseId: testCase !== null ? testCase.id : null,
        rowId: row.id,
        rowName: row.id === '' ? '' : row.name,
        name: row.id === '' ? baseName : baseName + ' · ' + row.name,
        caseTags: testCase !== null && Array.isArray(testCase.tags) ? testCase.tags : [],
        enabled: true,
        delayMs: step.delayMs,
        variables: mergeVariableRows(suite.variables, testCase !== null ? testCase.variables : [], row.variables, step.variables),
        assertions: [
          ...(testCase !== null && Array.isArray(testCase.assertions) ? testCase.assertions : []),
          ...(Array.isArray(step.assertions) ? step.assertions : []),
        ],
        extract: mergeExtractRows(testCase !== null ? testCase.extract : [], step.extract),
      })
    }
  }
  const totalSteps = steps.length
  if (options.select === 'failed') {
    const latest = latestSuiteRun(store, suite.id, { authoritative: true, enabledSteps: totalSteps })
    if (latest === null) {
      throw new StoreError(
        'no_failed_history',
        '套件还没有运行记录，无法只跑失败步骤；请先运行一次完整套件',
        400,
        { suiteId: suite.id, remedy: '先运行一次完整套件' },
      )
    }
    const failedStepIds = new Set((Array.isArray(latest.steps) ? latest.steps : [])
      .filter((step) => step.ok === false && step.notRun !== true && step.cancelled !== true && step.skipped !== true)
      .map((step) => step.stepId)
      .filter((stepId) => typeof stepId === 'string' && stepId !== ''))
    steps = steps.filter((step) => failedStepIds.has(step.id))
    if (steps.length === 0) {
      throw new StoreError(
        'no_failed_steps',
        '上一次运行没有失败步骤，不需要只跑失败步骤；可直接运行全部步骤',
        400,
        { suiteId: suite.id, runId: latest.id, remedy: '运行全部步骤' },
      )
    }
  }
  if (selectedCaseId !== '') {
    steps = steps.filter((step) => step.caseId === selectedCaseId || step.requestId === selectedCaseId)
  }
  if (typeof options.tag === 'string' && options.tag !== '') {
    steps = steps.filter((step) => step.caseId !== null && step.caseTags.includes(options.tag))
  }
  if (steps.length === 0) throw new StoreError('suite_empty', '套件没有可运行的步骤', 400)
  if (steps.length > MAX_RUN_STEPS) throw new StoreError('suite_too_large', '套件展开后步骤超过 ' + MAX_RUN_STEPS + ' 个', 400)
  return {
    id: suite.id,
    projectId: suite.projectId,
    name: suite.name,
    stopOnFailure: suite.stopOnFailure !== false,
    steps,
    totalSteps,
  }
}

export async function startSuiteRun(options = {}) {
  const store = loadStore()
  const suite = findSuite(store, options.suiteId)
  if (suite === null) throw new StoreError('suite_not_found', '套件不存在: ' + options.suiteId, 404)
  const flow = buildSuiteFlow(store, suite, options)
  const selection = str(options.select, '')
  const suiteSelection = selection === '' ? 'all' : selection
  const suiteComplete = (selection === '' || selection === 'all') && flow.steps.length === flow.totalSteps
  return startRun({
    ...options,
    flow,
    flowId: suite.id,
    targetKind: 'suite',
    suiteId: suite.id,
    suiteName: suite.name,
    suiteComplete,
    suiteSelection,
    stopOnFailure: options.stopOnFailure === undefined ? suite.stopOnFailure : options.stopOnFailure,
  })
}

export async function runSuite(options = {}) {
  const started = await startSuiteRun(options)
  return started.done
}

export async function startCaseRun(options = {}) {
  const store = loadStore()
  const testCase = findCase(store, options.caseId)
  if (testCase === null) throw new StoreError('case_not_found', '用例不存在: ' + options.caseId, 404)
  const request = testCase.requestId === null ? null : findRequest(store, testCase.requestId)
  if (request === null) throw new StoreError('request_not_found', '用例引用的请求不存在: ' + str(testCase.requestId, ''), 404)
  const steps = caseRowVariants(testCase).map((row) => ({
    id: rowStepId('case_' + testCase.id, row.id),
    requestId: testCase.requestId,
    caseId: testCase.id,
    rowId: row.id,
    rowName: row.id === '' ? '' : row.name,
    name: row.id === '' ? testCase.name : testCase.name + ' · ' + row.name,
    enabled: true,
    delayMs: 0,
    variables: mergeVariableRows(testCase.variables, row.variables),
    assertions: Array.isArray(testCase.assertions) ? testCase.assertions : [],
    extract: Array.isArray(testCase.extract) ? testCase.extract : [],
  }))
  const flow = {
    id: testCase.id,
    projectId: testCase.projectId,
    name: testCase.name,
    stopOnFailure: true,
    steps,
  }
  return startRun({
    ...options,
    flow,
    flowId: testCase.id,
    targetKind: 'case',
    suiteId: '',
    suiteName: '',
    stopOnFailure: true,
  })
}

export async function runCase(options = {}) {
  const started = await startCaseRun(options)
  return started.done
}

export function listRuns(options = {}) {
  const store = loadStore()
  const projectId = str(options.projectId, '')
  const targetKind = str(options.targetKind, '')
  const status = str(options.status, '')
  const suiteId = str(options.suiteId, '')
  const flowId = str(options.flowId, '')
  const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 100)
  return (store.flowRuns || [])
    .filter((run) => projectId === '' || run.projectId === projectId)
    .filter((run) => targetKind === '' || (run.targetKind || 'flow') === targetKind)
    .filter((run) => status === '' || run.status === status)
    .filter((run) => suiteId === '' || run.suiteId === suiteId)
    .filter((run) => flowId === '' || run.flowId === flowId)
    .slice()
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .slice(0, limit)
    .map(publicRunSummary)
}

function reportTargetKey(run) {
  const kind = run.targetKind || 'flow'
  if (kind === 'suite') return 'suite:' + (run.suiteId || run.flowId || '')
  if (kind === 'case') return 'case:' + (run.flowId || '')
  return 'flow:' + (run.flowId || '')
}

function reportStepKey(step, index) {
  if (step.stepId) return step.stepId
  return [step.caseId || '', step.requestId || '', String(index)].join('|')
}

function reportStepOutcome(step) {
  if (step.notRun === true) return 'not-run'
  if (step.cancelled === true) return 'cancelled'
  if (step.skipped === true) return 'skipped'
  if (step.ok === true) return 'passed'
  if (step.ok === false) return 'failed'
  return 'pending'
}

function reportBaselineRun(store, run) {
  const key = reportTargetKey(run)
  const selection = run.suiteSelection || ''
  const accepted = selection === '' ? null : (selection === 'failed' ? new Set(['all', 'failed']) : new Set([selection]))
  return (store.flowRuns || [])
    .filter((item) => item.id !== run.id && reportTargetKey(item) === key)
    .filter((item) => String(item.startedAt) < String(run.startedAt))
    .filter((item) => item.status !== 'running')
    .filter((item) => accepted === null || accepted.has(item.suiteSelection || ''))
    .slice()
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))[0] || null
}

function reportFlake(store, run) {
  const key = reportTargetKey(run)
  const history = (store.flowRuns || [])
    .filter((item) => reportTargetKey(item) === key && item.status !== 'running')
    .slice()
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .slice(0, 10)
  const steps = new Map()
  for (const step of run.steps || []) {
    const stepKey = reportStepKey(step, step.index)
    let passes = 0
    let failures = 0
    let runs = 0
    let transitions = 0
    let previous = ''
    for (const candidate of history) {
      const found = (candidate.steps || []).find((item, index) => reportStepKey(item, index) === stepKey)
      if (!found) continue
      const outcome = reportStepOutcome(found)
      if (outcome !== 'passed' && outcome !== 'failed') continue
      runs += 1
      if (outcome === 'passed') passes += 1
      else failures += 1
      if (previous !== '' && previous !== outcome) transitions += 1
      previous = outcome
    }
    const state = runs < 2 ? 'new' : passes > 0 && failures > 0 ? 'flaky' : failures > 0 ? 'failing' : 'stable'
    steps.set(stepKey, { state, runs, passes, failures, transitions })
  }
  return { historyCount: history.length, steps }
}

export function getRunReport(runId, format = 'json') {
  if (format !== 'json') throw new StoreError('report_format_unsupported', '暂不支持的报告格式: ' + format, 400)
  const store = loadStore()
  const run = findFlowRun(store, runId)
  if (run === null) throw new StoreError('run_not_found', '运行记录不存在: ' + runId, 404)
  const safe = publicRun(run, store)
  const summary = publicRunSummary(run)
  const baseline = reportBaselineRun(store, run)
  const baselineSteps = new Map((baseline ? baseline.steps || [] : []).map((step, index) => [reportStepKey(step, index), step]))
  const flake = reportFlake(store, run)
  const comparison = { newFailures: 0, fixed: 0, stillFailing: 0, newSteps: 0, removedSteps: 0, durationDeltaMs: baseline ? summary.ms - (Number(baseline.ms) || 0) : 0 }
  const currentKeys = new Set()
  const steps = (safe.steps || []).map((step) => {
    const stepKey = reportStepKey(step, step.index)
    currentKeys.add(stepKey)
    const before = baselineSteps.get(stepKey) || null
    const outcome = reportStepOutcome(step)
    const beforeOutcome = before === null ? '' : reportStepOutcome(before)
    let change = 'unchanged'
    if (before === null) change = 'new'
    else if (beforeOutcome === 'failed' && outcome === 'passed') change = 'fixed'
    else if (beforeOutcome === 'failed' && outcome === 'failed') change = 'still-failing'
    else if (beforeOutcome !== 'failed' && outcome === 'failed') change = 'regressed'
    else if (beforeOutcome !== outcome) change = 'changed'
    if (outcome === 'failed' && beforeOutcome !== 'failed') comparison.newFailures += 1
    if (change === 'fixed') comparison.fixed += 1
    if (change === 'still-failing') comparison.stillFailing += 1
    if (change === 'new') comparison.newSteps += 1
    const results = step.assertions && Array.isArray(step.assertions.results) ? step.assertions.results : []
    const extractRows = Array.isArray(step.extract)
      ? step.extract
      : Object.entries(step.extract || {}).map(([variable, value]) => ({ variable, ...(isObject(value) ? value : {}) }))
    return {
      index: step.index,
      stepId: step.stepId,
      caseId: step.caseId || null,
      rowId: step.rowId || '',
      rowName: step.rowName || '',
      requestId: step.requestId,
      name: step.name,
      method: step.method,
      url: step.url,
      phase: step.phase || '',
      queued: step.queued === true,
      skipped: step.skipped === true,
      notRun: step.notRun === true,
      cancelled: step.cancelled === true,
      reason: step.reason || '',
      ok: step.ok === true,
      status: step.status,
      ms: step.ms,
      size: step.size,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
      error: step.error || null,
      warnings: Array.isArray(step.warnings) ? step.warnings : [],
      assertions: {
        passed: step.assertions && Number(step.assertions.passed) || 0,
        total: step.assertions && Number(step.assertions.total) || 0,
        results: results.map((item) => ({
          type: item.type,
          op: item.op,
          path: item.path || '',
          header: item.header || '',
          passed: item.passed === true,
          error: item.error || '',
        })),
      },
      extract: extractRows.map((item) => ({
        variable: item.variable,
        ok: item.ok === true,
        masked: item.masked === true || item.value === '***',
      })),
      request: step.request ? { method: step.request.method, url: step.request.url } : null,
      response: step.response ? { status: step.response.status, ms: step.response.ms, size: step.response.size, contentType: step.response.contentType } : null,
      baseline: before === null ? null : { status: beforeOutcome, ok: before.ok === true, ms: before.ms, change },
      flake: flake.steps.get(stepKey) || { state: 'new', runs: 0, passes: 0, failures: 0, transitions: 0 },
    }
  })
  for (const stepKey of baselineSteps.keys()) if (!currentKeys.has(stepKey)) comparison.removedSteps += 1
  const flakySteps = steps
    .filter((step) => step.flake.state === 'flaky')
    .map((step) => ({ stepId: step.stepId, name: step.name, rowName: step.rowName, state: step.flake.state, passes: step.flake.passes, failures: step.flake.failures }))
  return {
    schemaVersion: 1,
    generatedAt: nowIso(),
    run: {
      id: summary.id,
      targetKind: summary.targetKind,
      flowId: summary.flowId,
      flowName: summary.flowName,
      suiteId: summary.suiteId,
      suiteName: summary.suiteName,
      suiteSelection: summary.suiteSelection,
      projectId: summary.projectId,
      status: summary.status,
      source: summary.source,
      sessionId: summary.sessionId,
      environmentId: summary.environmentId,
      environmentName: summary.environmentName,
      stopOnFailure: summary.stopOnFailure,
      startedAt: summary.startedAt,
      finishedAt: summary.finishedAt,
      ms: summary.ms,
      error: summary.error,
    },
    summary,
    variables: Object.keys(safe.variables || {}),
    baseline: baseline === null ? null : {
      runId: baseline.id,
      status: baseline.status,
      startedAt: baseline.startedAt,
      ms: baseline.ms,
      suiteSelection: baseline.suiteSelection || '',
    },
    comparison,
    flake: { historyCount: flake.historyCount, flakySteps, failingSteps: steps.filter((step) => step.flake.state === 'failing').length },
    steps,
  }
}

export function listFlowRuns(flowId, limit = 20) {
  return listRuns({ flowId, limit })
}

export function getFlowRun(runId) {
  const store = loadStore()
  const run = findFlowRun(store, runId)
  if (run === null) throw new StoreError('run_not_found', '运行记录不存在: ' + runId, 404)
  return publicRun(run, store)
}

export async function clearFlowRuns(flowId) {
  return mutate((draft) => {
    const before = (draft.flowRuns || []).length
    draft.flowRuns = (draft.flowRuns || []).filter((run) => run.flowId !== flowId)
    return { removed: before - draft.flowRuns.length, revision: draft.revision }
  }, { domains: ['flowRuns'] })
}

export { extractValue, variablesToObject }
