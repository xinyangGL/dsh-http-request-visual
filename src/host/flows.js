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

export async function runFlow(options) {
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
  const stop = stopOnFailure === undefined ? flow.stopOnFailure !== false : stopOnFailure !== false
  const runVariables = variablesToObject(variables)
  const collected = collectVariables(store, project.id, environment)
  const startedAt = nowIso()
  const startedMs = Date.now()
  const steps = []
  let failed = false
  let aborted = false
  for (let index = 0; index < flow.steps.length; index += 1) {
    const step = flow.steps[index]
    const request = step.requestId === null ? null : findRequest(store, step.requestId)
    const label = step.name || (request === null ? '未绑定请求' : request.name)
    if (signal && signal.aborted) {
      aborted = true
      failed = true
      steps.push(abortedStep(step, index, request, label))
      break
    }
    if (step.enabled === false) {
      steps.push({
        index, stepId: step.id, requestId: step.requestId, name: label,
        method: request === null ? 'GET' : request.method,
        url: request === null ? '' : request.url,
        skipped: true, cancelled: false, notRun: false, reason: 'disabled',
        ok: true, status: null, ms: 0, size: 0,
        assertions: { passed: 0, total: 0, results: [] }, extract: {},
        error: null, warnings: [], request: null, response: null,
        startedAt: nowIso(), finishedAt: nowIso(),
      })
      continue
    }
    if (request === null) {
      failed = true
      steps.push({
        index, stepId: step.id, requestId: step.requestId, name: label,
        method: 'GET', url: '', skipped: false, ok: false, status: null, ms: 0, size: 0,
        assertions: { passed: 0, total: 0, results: [] }, extract: {},
        error: { code: 'request_not_found', message: '步骤引用的请求不存在: ' + str(step.requestId, '') },
        warnings: [], request: null, response: null, startedAt: nowIso(), finishedAt: nowIso(),
      })
      if (stop) break
      continue
    }
    if (step.delayMs > 0) await delay(step.delayMs, signal)
    if (signal && signal.aborted) {
      // Aborted during the step delay: record the step as cancelled instead of
      // sending a request whose signal is already aborted.
      aborted = true
      failed = true
      steps.push(abortedStep(step, index, request, label))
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
      steps.push(cancelledStep)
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
    steps.push({
      index,
      stepId: step.id,
      requestId: step.requestId,
      name: label,
      method: (result.request && result.request.method) || request.method,
      url: (result.request && result.request.url) || request.url,
      skipped: false,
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
      steps.push(notRunStep(step, index, request, label, notRunReason))
    }
  }
  const finishedAt = nowIso()
  const run = {
    id: newId('run'),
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
  const saved = await mutate((draft) => {
    draft.flowRuns.push(run)
    return { run: publicRun(clone(run)), revision: draft.revision }
  }, { domains: ['flowRuns'], projectId: project.id })
  return { run: saved.run, flow: publicFlow(flow), project: clone(project), revision: saved.revision }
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
