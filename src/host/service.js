// Operations shared by the web routes and the three agent tools. Keeping the
// write paths here guarantees that both surfaces produce identical records and
// use the same single-writer queue.

import { createHash } from 'node:crypto'
import {
  RESPONSE_SAMPLE_BYTES,
  StoreError,
  activeEnvironmentId,
  appendHistory,
  findCase,
  findCollection,
  findEnvironment,
  findRequest,
  findSuite,
  loadStore,
  mutate,
  newRequest,
  normalizeCase,
  normalizeProjectSettings,
  normalizeFlowStep,
  normalizeRequest,
  normalizeSuite,
  findMaskedAssertion,
  publicAssertionFailures,
  publicAssertions,
  publicCase,
  publicEnvironment,
  publicHistory,
  publicRequest,
  publicStore,
  publicSuite,
  restoreMaskedAssertions,
  setActiveEnvironment,
  sensitiveHeadersFor,
  storeStats,
  takeNotices,
} from './store.js'
import {
  displayNameForCwd,
  ensureProject,
  findProject,
  findProjectByCwd,
  normalizeCwd,
  resolveSessionCwd,
} from './projects.js'
import { randomUUID } from 'node:crypto'
import { clone, isObject, isSensitiveHeader, isSensitiveName, nextOrder, normalizeRows, normalizeVariableRows, nowIso, redactHeaderValue, redactUrl, redactUrlTemplate, str, uniqueName } from './util.js'
import { executeRequest, historyResponseSample } from './engine.js'
import { redactBodyText } from './redaction.js'
import { importPostman } from './postman.js'
import { publishLive } from './live.js'
import { buildSuggestions } from './suggestions.js'

export { resolveSessionCwd }

function projectOrThrow(store, ref) {
  const project = findProject(store, ref)
  if (project !== null) return project
  const cwd = normalizeCwd(ref)
  if (cwd !== null) {
    const byCwd = store.projects.find((item) => item.key === cwd)
    if (byCwd !== undefined) return byCwd
  }
  throw new StoreError('project_not_found', '项目不存在: ' + ref, 404)
}

function resolveProjectForWrite(store, ref, cwd) {
  if (ref !== undefined && ref !== null && String(ref).trim() !== '') {
    const existing = findProject(store, ref)
    if (existing !== null) return existing
    if (normalizeCwd(ref) !== null) return ensureProject(store, ref).project
    throw new StoreError('project_not_found', '项目不存在: ' + ref, 404)
  }
  if (cwd !== undefined && cwd !== null && String(cwd).trim() !== '') {
    return ensureProject(store, cwd).project
  }
  throw new StoreError('project_required', '需要 projectId、项目名或工作区路径', 400)
}

export async function ensureProjectByCwd(cwd) {
  const result = await mutate((draft) => {
    const ensured = ensureProject(draft, cwd)
    return { project: clone(ensured.project), created: ensured.created }
  }, { domains: ['projects'] })
  return result
}

export function resolvedProjectForCwd(cwd) {
  const store = loadStore()
  const project = cwd ? store.projects.find((item) => item.key === normalizeCwd(cwd)) || null : null
  return {
    project: project === null ? null : clone(project),
    proposed: project === null && cwd ? { path: normalizeCwd(cwd), name: displayNameForCwd(cwd), willCreate: true } : null,
  }
}

export function bootstrapInfo(cwd) {
  const store = loadStore()
  const resolved = resolvedProjectForCwd(cwd)
  const stats = storeStats()
  return {
    ok: true,
    revision: store.revision,
    state: publicStore(store),
    resolved,
    notices: takeNotices(),
    stats,
    projects: store.projects.length,
  }
}

function haystack(values) {
  return values
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value).toLowerCase())
    .join('\n')
}

function capLimit(limit, fallback) {
  const value = Number(limit)
  // limit=0 means "all matches" for callers that need a true total before
  // applying their own display limit.
  if (value === 0) return Number.MAX_SAFE_INTEGER
  return Math.min(Math.max(Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback, 1), 500)
}

export function listRequests(projectId, query = '', limit = 100) {
  const store = loadStore()
  const needle = String(query || '').trim().toLowerCase()
  let list = store.requests
  if (projectId) {
    const project = projectOrThrow(store, projectId)
    list = list.filter((request) => request.projectId === project.id)
  }
  if (needle !== '') {
    list = list.filter((request) => haystack([
      request.id,
      request.name,
      request.key,
      request.method,
      request.url,
      request.purpose,
      request.expectation,
      request.contract,
      ...(Array.isArray(request.tags) ? request.tags : []),
      ...(Array.isArray(request.notes) ? request.notes.map((note) => note && note.text) : []),
    ]).includes(needle))
  }
  list = list.slice().sort((a, b) => {
    const ca = a.collectionId || ''
    const cb = b.collectionId || ''
    if (ca !== cb) return ca.localeCompare(cb)
    return (a.order || 0) - (b.order || 0)
  })
  return list.slice(0, capLimit(limit, 100)).map((request) => publicRequest(request, store))
}

function fingerprintRequest(request, context = {}) {
  const relevant = {
    method: String(request.method || ''),
    url: String(request.url || ''),
    params: request.params || [],
    headers: request.headers || [],
    body: request.body || {},
    auth: request.auth || {},
    assertions: request.assertions || [],
    variables: request.variables || [],
    environment: context.environment && typeof context.environment === 'object'
      ? context.environment
      : { id: String(context.environmentId || ''), rev: 0, variablesSha256: '' },
    overrides: context.variables && typeof context.variables === 'object' ? context.variables : {},
  }
  return 'v3:' + createHash('sha256').update(JSON.stringify(relevant)).digest('hex')
}

function environmentFingerprint(store, environmentId) {
  const id = str(environmentId, '')
  if (id === '') return { id: '', rev: 0, variablesSha256: '' }
  const environment = findEnvironment(store, id)
  if (environment === null) return { id, rev: 0, variablesSha256: 'missing' }
  return {
    id: environment.id,
    rev: Number(environment.rev) || 0,
    variablesSha256: createHash('sha256').update(JSON.stringify(environment.variables || [])).digest('hex'),
  }
}

// Fingerprints written by 0.14.0 (v2) included the environment id and
// call-level overrides but not the environment revision/variable hash. Accept
// them for the same request so upgrading does not turn a legitimate reuse into
// an idempotency_conflict.
export function v2Fingerprint(request, context = {}) {
  const relevant = {
    method: String(request.method || ''),
    url: String(request.url || ''),
    params: request.params || [],
    headers: request.headers || [],
    body: request.body || {},
    auth: request.auth || {},
    assertions: request.assertions || [],
    variables: request.variables || [],
    environment: String(context.environmentId || ''),
    overrides: context.variables && typeof context.variables === 'object' ? context.variables : {},
  }
  return 'v2:' + createHash('sha256').update(JSON.stringify(relevant)).digest('hex')
}

// Fingerprints written before 0.13.1 did not include the resolved environment or
// call-level overrides. Keep accepting them for the same request so an upgrade
// does not turn a legitimate reuse into an idempotency_conflict.
function legacyFingerprint(request) {
  const relevant = {
    method: String(request.method || ''),
    url: String(request.url || ''),
    params: request.params || [],
    headers: request.headers || [],
    body: request.body || {},
    auth: request.auth || {},
    assertions: request.assertions || [],
    variables: request.variables || [],
  }
  return createHash('sha256').update(JSON.stringify(relevant)).digest('hex')
}

const idempotencyInFlight = new Map()

function mutateIdempotencyGate() {
  let release = () => {}
  const promise = new Promise((resolve) => { release = resolve })
  promise.catch(() => {})
  promise.release = release
  return promise
}

function sensitiveTemplateHasMaskedValue(request) {
  if (!isObject(request)) return ''
  const masked = (value) => typeof value === 'string' && value.includes('***')
  if (masked(request.url)) return 'url'
  for (const row of Array.isArray(request.headers) ? request.headers : []) {
    if (isObject(row) && isSensitiveHeader(row.key) && masked(row.value)) return 'header:' + row.key
  }
  for (const row of Array.isArray(request.params) ? request.params : []) {
    if (isObject(row) && isSensitiveName(row.key) && masked(row.value)) return 'param:' + row.key
  }
  if (isObject(request.auth)) {
    if (masked(request.auth.token)) return 'auth.token'
    if (masked(request.auth.password)) return 'auth.password'
    if (masked(request.auth.value)) return 'auth.value'
  }
  return ''
}

function redactReusedRequest(request, extraSensitive = []) {
  if (!isObject(request)) return request
  const out = { ...request }
  if (isObject(out.body)) {
    const body = { ...out.body }
    if (typeof body.raw === 'string') body.raw = redactBodyText(body.raw, extraSensitive)
    for (const key of ['urlencoded', 'formdata']) {
      if (!Array.isArray(body[key])) continue
      body[key] = body[key].map((row) => {
        if (!isObject(row) || !isSensitiveName(row.key, extraSensitive)) return row
        return { ...row, value: redactHeaderValue(str(row.value, '')) }
      })
    }
    out.body = body
  }
  return out
}

// A send/dry-run result is returned by the tool, echoed by the panel and
// printed by formatSend. Mask assertion values with the project's custom
// sensitive headers before any of those surfaces see them.
function publicSendResult(result, store, project) {
  if (!isObject(result) || !isObject(project)) return result
  const extraSensitive = sensitiveHeadersFor(store, project.id)
  const sources = result.assertions && Array.isArray(result.assertions.results) ? result.assertions.results : []
  const out = { ...result }
  // The engine only puts assertions on the top-level result. Writing the
  // projected value unconditionally would create an explicit
  // "assertions: undefined" key when a path does not carry one, which the host
  // rejects as non-lossless JSON. Only write the key when it really exists.
  const assertions = publicAssertions(result.assertions, extraSensitive)
  if (assertions !== undefined && assertions !== null) out.assertions = assertions
  else delete out.assertions
  if (isObject(result.request)) {
    out.request = { ...result.request }
    const requestAssertions = publicAssertions(result.request.assertions, extraSensitive)
    if (requestAssertions !== undefined && requestAssertions !== null) out.request.assertions = requestAssertions
    else delete out.request.assertions
  }
  if (isObject(result.failure)) {
    out.failure = { ...result.failure }
    const assertionFailures = publicAssertionFailures(result.failure.assertionFailures, sources, extraSensitive)
    if (assertionFailures !== undefined && assertionFailures !== null) out.failure.assertionFailures = assertionFailures
    else delete out.failure.assertionFailures
  }
  if (isObject(result.details) && Array.isArray(result.details.failedAssertions)) {
    out.details = {
      ...result.details,
      failedAssertions: publicAssertionFailures(result.details.failedAssertions, sources, extraSensitive),
    }
  }
  if (isObject(result.error)) {
    out.error = { ...result.error }
    if (isObject(result.error.details) && Array.isArray(result.error.details.failedAssertions)) {
      out.error.details = {
        ...result.error.details,
        failedAssertions: publicAssertionFailures(result.error.details.failedAssertions, sources, extraSensitive),
      }
    }
  }
  // historyRequest is internal plumbing for buildHistory; it must not travel
  // through the agent/panel result where it would expose the raw template.
  delete out.historyRequest
  return out
}

function rejectMaskedAssertions(value, extraSensitive, field = 'assertions') {
  const index = findMaskedAssertion(value, extraSensitive)
  if (index >= 0) {
    throw new StoreError(
      'masked_value_unresolved',
      '断言仍含掩码值 ***，无法从掩码还原；请重新填写完整值',
      409,
      { field, index },
    )
  }
}

function buildHistory(projectId, request, requestId, result, source, sessionId, callId, meta = {}) {
  const trace = result.trace || null
  const rawRequest = result.historyRequest || request
  let storedRequest = rawRequest
  if (rawRequest && typeof rawRequest === 'object' && Object.hasOwn(rawRequest, 'contract')) {
    storedRequest = { ...rawRequest }
    delete storedRequest.contract
  }
  return {
    tool: meta.tool || '',
    runId: meta.runId || '',
    parentHistoryId: meta.parentHistoryId || '',
    idempotencyKey: meta.idempotencyKey || '',
    requestFingerprint: meta.requestFingerprint || '',
    projectId,
    requestId: requestId || null,
    callId: callId || '',
    source,
    sessionId: sessionId || '',
    method: request.method,
    // Persist the same template projection the history row exposes: literal
    // credentials are masked at rest, while {{vars}} stay editable.
    url: (result.historyRequest && result.historyRequest.url) || redactUrlTemplate(request.url, meta.sensitiveHeaders || []),
    status: result.response ? result.response.status : null,
    ms: result.timing ? result.timing.ms : 0,
    size: result.response ? result.response.size : 0,
    ok: result.ok === true,
    verdict: result.verdict || (result.ok === true ? 'passed' : 'failed'),
    expectedHttpFailure: result.expectedHttpFailure === true,
    error: result.error || null,
    request: storedRequest,
    response: historyResponseSample(result, meta.captureBodyBytes ?? RESPONSE_SAMPLE_BYTES, meta.sensitiveHeaders || []),
    timings: result.timing ? { ...result.timing } : null,
    captureBytes: meta.captureBodyBytes ?? RESPONSE_SAMPLE_BYTES,
    assertions: result.assertions,
    // Provenance makes a replay honest: it records which environment and
    // non-secret variables produced this call, and whether any secret was
    // resolved (in which case the stored request template is masked).
    environment: trace && trace.environmentId
      ? { id: trace.environmentId, name: trace.environmentName, rev: trace.environmentRev ?? null }
      : null,
    variables: trace ? trace.variables : {},
    secretKeys: trace ? trace.secretKeys : [],
    masked: trace ? trace.masked === true : false,
  }
}

async function performDryRun(options) {
  const { requestId, request: requestInput, projectRef, cwd, environment, variables, timeoutMs, followRedirects, verifyTls, allowPrivateNetwork } = options
  const store = loadStore({ reload: true })
  const project = projectRef ? findProject(store, projectRef) : (cwd ? findProject(store, cwd) : null)
  const scoped = (typeof projectRef === 'string' && projectRef.trim() !== '') || (typeof cwd === 'string' && cwd.trim() !== '')
  if (project === null) {
    if (scoped) throw new StoreError('project_not_found', '未找到项目；dryRun 不会自动创建项目，请先指定 project 或 cwd', 404)
    throw new StoreError('project_required', '按 requestId 预演需要明确项目；请传 project 或已登记的工作区 cwd', 400)
  }
  let request
  if (requestId) {
    const found = findRequest(store, requestId)
    if (found === null) throw new StoreError('request_not_found', '请求不存在: ' + requestId, 404)
    if (found.projectId !== project.id) {
      throw new StoreError('request_project_mismatch', '请求不属于当前项目: ' + requestId, 404, { requestId, projectId: project.id })
    }
    request = clone(found)
    if (requestInput && typeof requestInput === 'object') {
      request = normalizeRequest({ ...preserveMasked(request, requestInput, sensitiveHeadersFor(store, project.id)), id: request.id, projectId: request.projectId })
    }
  } else {
    if (requestInput === undefined || requestInput === null) throw new StoreError('request_required', '需要 requestId 或完整请求', 400)
    request = normalizeRequest({ ...requestInput, projectId: project.id })
  }
  const result = await executeRequest({
    request,
    store,
    projectId: project.id,
    environmentId: environment,
    overrides: variables,
    timeoutMs,
    followRedirects,
    verifyTls,
    allowPrivateNetwork,
    dryRun: true,
  })
  return { result: publicSendResult(result, store, project), project: clone(project), callId: null, historyId: null, revision: store.revision, savedRequest: null, dryRun: true }
}

async function resolveSendTarget(options) {
  const { requestId, request: requestInput, projectRef, cwd } = options
  let request
  let project
  if (requestId) {
    const store = loadStore()
    const found = findRequest(store, requestId)
    if (found === null) throw new StoreError('request_not_found', '请求不存在: ' + requestId, 404)
    request = clone(found)
    project = projectOrThrow(store, request.projectId)
    const requestedRef = projectRef !== undefined && projectRef !== null && String(projectRef).trim() !== ''
    let scopedProject = null
    if (requestedRef) {
      scopedProject = findProject(store, projectRef)
      if (scopedProject === null) {
        const requestedCwd = normalizeCwd(projectRef)
        if (requestedCwd !== null) scopedProject = store.projects.find((item) => item.key === requestedCwd) || null
      }
      if (scopedProject === null) throw new StoreError('project_not_found', '项目不存在: ' + projectRef, 404)
    } else if (cwd !== undefined && cwd !== null && String(cwd).trim() !== '') {
      scopedProject = findProjectByCwd(store, cwd)
    }
    if (scopedProject === null) {
      throw new StoreError('project_required', '按 requestId 发送需要明确项目；请传 project 或已登记的工作区 cwd', 400, { requestId })
    }
    if (request.projectId !== scopedProject.id) {
      throw new StoreError('request_project_mismatch', '请求不属于当前项目: ' + requestId, 404, { requestId, projectId: scopedProject.id })
    }
    if (requestInput && typeof requestInput === 'object') {
      const merged = preserveMasked(request, requestInput, sensitiveHeadersFor(store, project.id))
      request = normalizeRequest({ ...merged, id: request.id, projectId: request.projectId })
    }
  } else {
    if (requestInput === undefined || requestInput === null) {
      throw new StoreError('request_required', '需要 requestId 或完整请求', 400)
    }
    const ensured = await mutate((draft) => {
      const target = resolveProjectForWrite(draft, projectRef, cwd)
      return { project: clone(target) }
    }, { domains: ['projects'] })
    project = ensured.project
    request = normalizeRequest({ ...requestInput, projectId: project.id })
  }
  return { request, project }
}

function findIdempotentReplay(store, project, params) {
  const { idempotencyKey, requestFingerprint, previousFingerprint, previousV2Fingerprint, resolvedEnvironmentFingerprint } = params
  if (typeof idempotencyKey !== 'string' || idempotencyKey === '') return null
  // 0.14.0 fingerprints did not include the environment revision. Accept them
  // only while that environment has not changed; otherwise the reused evidence
  // could describe a different secret value.
  const v2EnvironmentChanged = (entry) => {
    if (entry.requestFingerprint !== previousV2Fingerprint) return false
    const currentId = String(resolvedEnvironmentFingerprint.id || '')
    const recorded = entry.environment
    if (!recorded) return currentId !== ''
    const recordedId = typeof recorded === 'string' ? recorded : String(recorded.id || '')
    if (recordedId !== currentId) return true
    // 0.14.0 did not record a revision. If an environment is resolved, its
    // variables may have changed since then, so the evidence cannot be reused
    // safely; only the no-environment case stays compatible.
    if (currentId === '') return false
    const recordedRev = typeof recorded === 'object' && recorded !== null ? recorded.rev : null
    if (recordedRev === null || recordedRev === undefined) return true
    return Number(recordedRev) !== resolvedEnvironmentFingerprint.rev
  }
    const key = idempotencyKey.slice(0, 128)
    const existing = store.history
      .filter((item) => item.projectId === project.id && item.idempotencyKey === key)
      .slice()
      .reverse()
      .find(() => true)
    if (existing !== undefined) {
      const fingerprintMatches = existing.requestFingerprint === ''
        || existing.requestFingerprint === requestFingerprint
        || existing.requestFingerprint === previousFingerprint
        || (existing.requestFingerprint === previousV2Fingerprint && !v2EnvironmentChanged(existing))
      if (!fingerprintMatches) {
        throw new StoreError('idempotency_conflict', '同一个幂等键已用于另一个请求；请换一个 idempotencyKey', 409, {
          idempotencyKey: key,
          historyId: existing.id,
        })
      }
      const reusedView = publicHistory(existing, store)
      const reused = {
        ok: existing.ok === true,
        verdict: existing.verdict,
        httpOk: typeof existing.status === 'number' && existing.status >= 200 && existing.status < 400,
        expectedHttpFailure: existing.expectedHttpFailure === true,
        code: existing.error && existing.error.code ? existing.error.code : (existing.ok === true ? null : 'http_error'),
        message: existing.error && existing.error.message ? existing.error.message : '',
        request: redactReusedRequest(reusedView.request, sensitiveHeadersFor(store, project.id)),
        response: reusedView.response,
        assertions: reusedView.assertions,
        timing: existing.timings || { ms: existing.ms },
        warnings: [],
        error: reusedView.error || null,
        details: null,
        failure: existing.ok === true ? null : {
          code: existing.error && existing.error.code ? existing.error.code : 'http_error',
          message: existing.error && existing.error.message ? existing.error.message : '',
          status: existing.status,
          statusText: existing.response ? existing.response.statusText : '',
          url: reusedView.url,
          bodyPreview: existing.response && existing.response.bodyText ? existing.response.bodyText.slice(0, 2000) : '',
          bodyBase64: '',
          assertionFailures: [],
        },
        trace: null,
        reused: true,
      }
      return {
        result: publicSendResult(reused, store, project),
        project: clone(project),
        callId: existing.callId,
        historyId: existing.id,
        revision: store.revision,
        savedRequest: null,
        idempotent: true,
      }
    }
  return null
}

export async function performSend(options) {
  const idemKey = typeof options.idempotencyKey === 'string' ? options.idempotencyKey.trim() : ''
  if (idemKey !== '' && options.idemLockHeld !== true) {
    const lockKey = 'idem:' + idemKey.slice(0, 128)
    const previous = idempotencyInFlight.get(lockKey)
    if (previous !== undefined) {
      await previous.catch(() => {})
      return performSend({ ...options, idemLockHeld: true })
    }
    const gate = mutateIdempotencyGate()
    idempotencyInFlight.set(lockKey, gate)
    try {
      return await performSend({ ...options, idemLockHeld: true })
    } finally {
      idempotencyInFlight.delete(lockKey)
      gate.release()
    }
  }
  const {
    requestId,
    request: requestInput,
    projectRef,
    cwd,
    environment,
    variables,
    timeoutMs,
    followRedirects,
    verifyTls,
    allowPrivateNetwork,
    source,
    sessionId,
    save,
    signal,
    dryRun,
    idempotencyKey,
    tool,
    runId,
    parentHistoryId,
  } = options
  if (dryRun === true) return performDryRun(options)
  const { request, project } = await resolveSendTarget(options)
  const store = loadStore()
  const captureBodyBytes = project.settings && Number.isFinite(Number(project.settings.captureBodyBytes))
    ? Number(project.settings.captureBodyBytes)
    : RESPONSE_SAMPLE_BYTES
  const resolvedEnvironment = environment || activeEnvironmentId(store, project.id) || ''
  const resolvedEnvironmentFingerprint = environmentFingerprint(store, resolvedEnvironment)
  const requestFingerprint = fingerprintRequest(request, {
    environmentId: resolvedEnvironment,
    environment: resolvedEnvironmentFingerprint,
    variables,
  })
  const previousFingerprint = legacyFingerprint(request)
  const previousV2Fingerprint = v2Fingerprint(request, { environmentId: resolvedEnvironment, variables })
  const replay = findIdempotentReplay(store, project, {
    idempotencyKey,
    requestFingerprint,
    previousFingerprint,
    previousV2Fingerprint,
    resolvedEnvironmentFingerprint,
  })
  if (replay !== null) return replay
  const live = source === 'agent'
  const liveStartedAt = Date.now()
  // Every send gets one evidence id. The live start/end frames, the stored
  // history row, and the tool result all carry it, so a developer can point at
  // exactly one call instead of guessing from request id plus timestamp.
  const callId = 'c_' + randomUUID().replace(/-/g, '').slice(0, 16)
  const liveBase = {
    kind: 'request',
    callId,
    id: request.id,
    projectId: project.id,
    projectName: project.name,
    sessionId: sessionId || '',
    method: request.method,
    url: redactUrl(request.url),
    name: request.name,
  }
  if (live) publishLive({ ...liveBase, phase: 'start' })
  let result
  try {
    result = await executeRequest({
      request,
      store,
      projectId: project.id,
      environmentId: environment,
      overrides: variables,
      timeoutMs,
      followRedirects,
      verifyTls,
      allowPrivateNetwork,
      signal,
    })
  } catch (error) {
    if (live) {
      publishLive({
        ...liveBase,
        phase: 'end',
        status: null,
        ms: Date.now() - liveStartedAt,
        ok: false,
        code: (error && error.code) || 'request_failed',
        error: (error && error.message) || '请求失败',
        persisted: false,
      })
    }
    throw error
  }
  const response = result && result.response ? result.response : null
  const assertions = result && result.assertions ? result.assertions : null
  const total = assertions && Number.isFinite(assertions.total) ? assertions.total : 0
  const passed = assertions && Number.isFinite(assertions.passed) ? assertions.passed : 0
  const assertionsFailed = total > 0 && passed < total
  const ok = result.ok === true && !assertionsFailed
  const endFrame = {
    ...liveBase,
    url: redactUrl(result && result.request ? result.request.url : request.url),
    phase: 'end',
    status: response ? response.status : null,
    ms: response && typeof response.ms === 'number' ? response.ms : Date.now() - liveStartedAt,
    ok,
    verdict: result.verdict || (ok ? 'passed' : 'failed'),
    expectedHttpFailure: result.expectedHttpFailure === true,
    code: ok ? null : (assertionsFailed ? 'assertion_failed' : (result.code || 'http_error')),
    message: result.message || '',
    error: ok ? null : (assertionsFailed ? '断言未通过 (' + passed + '/' + total + ')' : (result.message || null)),
    ...(assertions ? { assertions: { passed, total } } : {}),
  }
  let recorded
  try {
    recorded = await mutate((draft) => {
      const entry = appendHistory(draft, buildHistory(project.id, request, requestId, result, source, sessionId, callId, {
        tool: tool || '',
        runId: runId || '',
        parentHistoryId: parentHistoryId || '',
        idempotencyKey: idempotencyKey || '',
        requestFingerprint,
        captureBodyBytes,
        sensitiveHeaders: project.settings && Array.isArray(project.settings.sensitiveHeaders) ? project.settings.sensitiveHeaders : [],
      }))
      return { historyId: entry.id, revision: draft.revision }
    }, { domains: ['history'], projectId: project.id })
  } catch (error) {
    // The live end frame must not claim evidence that was never stored. A
    // history failure is surfaced as persisted:false plus a distinct code.
    if (live) {
      publishLive({
        ...endFrame,
        ok: false,
        code: 'history_write_failed',
        error: '历史写入失败: ' + String(error && error.message ? error.message : error),
        persisted: false,
      })
    }
    throw error
  }
  if (live) publishLive({ ...endFrame, historyId: recorded.historyId, persisted: true })
  let savedRequest = null
  let savedRevision = recorded.revision
  if (save) {
    const saveOptions = save === true ? {} : save
    const saveInput = {
      ...request,
      ...saveOptions,
      name: saveOptions.name || request.name || request.method + ' ' + request.url,
    }
    if (requestId) {
      // The caller reused one named request. Saving after the send updates
      // that request in place, so a rename via saveName/saveOptions.name
      // never leaves a second copy behind (and never a duplicate id).
      const updated = await updateRequest(requestId, saveInput)
      savedRequest = updated.request
      savedRevision = updated.revision
      return {
        result: publicSendResult(result, store, project),
        project,
        callId,
        historyId: recorded.historyId,
        revision: savedRevision,
        savedRequest,
      }
    }
    // Saving after a send is an upsert: a same-key or same-name request in
    // this project is updated in place instead of growing a ' (2)' copy, so
    // agents can save on every call and still land on one reusable request.
    const saved = await saveRequest({
      projectRef: project.id,
      input: saveInput,
      sessionId,
      mode: 'upsert',
    })
    savedRequest = saved.request
    savedRevision = saved.revision
  }
  return {
    result: publicSendResult(result, store, project),
    project,
    callId,
    historyId: recorded.historyId,
    revision: savedRevision,
    savedRequest,
  }
}

export async function createRequest(options) {
  const { projectRef, cwd, input, sessionId, onDuplicate = 'error', source = 'panel' } = options
  const payload = input || {}
  return mutate((draft) => {
    const project = resolveProjectForWrite(draft, projectRef, cwd)
    const extraSensitive = sensitiveHeadersFor(draft, project.id)
    if (str(payload.url, '').includes('***')) {
      throw new StoreError('masked_url_unresolved', 'URL 仍含掩码值 ***，无法从掩码还原；请重新填写完整 URL 后再保存或发送', 409, { url: payload.url })
    }
    const request = normalizeRequest({
      ...payload,
      projectId: project.id,
      ownerSessionId: sessionId || '',
    })
    rejectMaskedAssertions(request.assertions, extraSensitive)
    const maskedParam = (request.params || []).find((row) => isObject(row)
      && isSensitiveName(row.key, extraSensitive)
      && str(row.value, '').includes('***'))
    if (maskedParam !== undefined) {
      throw new StoreError('masked_value_unresolved', '参数仍含掩码值 ***，无法从掩码还原；请重新填写完整值', 409, { field: 'params', key: maskedParam.key })
    }
    const duplicate = draft.requests.find((item) => (
      item.projectId === project.id && item.name.toLowerCase() === request.name.toLowerCase()
    ))
    if (duplicate !== undefined && onDuplicate === 'error') {
      throw new StoreError('duplicate_name', '项目内已存在同名请求: ' + request.name, 409, {
        id: duplicate.id,
        name: duplicate.name,
      })
    }
    if (duplicate !== undefined) request.name = uniqueName(draft, project.id, request.name)
    request.order = nextOrder(draft.requests.filter((item) => item.projectId === project.id && item.collectionId === request.collectionId))
    draft.requests.push(request)
    return {
      request: publicRequest(clone(request), draft),
      project: clone(project),
      revision: draft.revision,
      source,
    }
  }, { domains: ['requests'], projectId: null })
}

function preserveMasked(existing, incoming, extraSensitive = []) {
  const next = { ...existing, ...incoming }
  if (incoming.auth !== undefined && existing.auth) {
    next.auth = { ...existing.auth, ...incoming.auth }
    if (incoming.auth.token === '***') next.auth.token = existing.auth.token
    if (incoming.auth.password === '***') next.auth.password = existing.auth.password
    if (incoming.auth.value === '***') next.auth.value = existing.auth.value
  }
  if (Array.isArray(incoming.headers) && Array.isArray(existing.headers)) {
    next.headers = incoming.headers.map((row) => {
      if (isObject(row) && isSensitiveHeader(row.key, extraSensitive)) {
        const previous = existing.headers.find((item) => String(item.key).toLowerCase() === String(row.key).toLowerCase())
        if (previous !== undefined) {
          const previousValue = str(previous.value, '')
          const incomingValue = str(row.value, '')
          if (incomingValue === '***' || (incomingValue.includes('***') && incomingValue === redactHeaderValue(previousValue))) {
            return { ...row, value: previous.value }
          }
        }
      }
      return row
    })
  }
  if (Array.isArray(incoming.variables) && Array.isArray(existing.variables)) {
    next.variables = normalizeVariableRows(incoming.variables.map((variable) => {
      if (variable.masked === true && (variable.value === '' || variable.value === undefined || variable.value === '***')) {
        const previous = existing.variables.find((item) => item.key === variable.key)
        return previous === undefined ? variable : { ...variable, value: previous.value }
      }
      return variable
    }))
  }
  if (Array.isArray(incoming.params) && Array.isArray(existing.params)) {
    next.params = incoming.params.map((row) => {
      if (!isObject(row) || !isSensitiveName(row.key, extraSensitive)) return row
      const previous = existing.params.find((item) => String(item.key).toLowerCase() === String(row.key).toLowerCase())
      if (previous === undefined) return row
      const previousValue = str(previous.value, '')
      const incomingValue = str(row.value, '')
      if (incomingValue === previousValue) return { ...row, value: previous.value }
      if (incomingValue === '***' || incomingValue === redactHeaderValue(previousValue)) {
        return { ...row, value: previous.value }
      }
      return row
    })
    const stuck = next.params.find((row) => {
      if (!isObject(row) || !isSensitiveName(row.key, extraSensitive) || !str(row.value, '').includes('***')) return false
      const previous = existing.params.find((item) => String(item.key).toLowerCase() === String(row.key).toLowerCase())
      return previous === undefined || str(previous.value, '') !== str(row.value, '')
    })
    if (stuck !== undefined) {
      throw new StoreError('masked_value_unresolved', '参数仍含掩码值 ***，无法从掩码还原；请重新填写完整值', 409, { field: 'params', key: stuck.key })
    }
  }
  if (Array.isArray(incoming.assertions)) {
    next.assertions = restoreMaskedAssertions(incoming.assertions, existing.assertions, extraSensitive)
    rejectMaskedAssertions(next.assertions, extraSensitive)
  }
  // The panel loads a request with credential-bearing URL parts already masked.
  // Saving that draft unchanged must not persist the mask literally; only restore
  // when the incoming URL is exactly the masked projection of the stored one.
  if (typeof incoming.url === 'string' && incoming.url.includes('***') && typeof existing.url === 'string' && existing.url !== '') {
    if (incoming.url === redactUrlTemplate(existing.url, extraSensitive)) next.url = existing.url
  }
  if (typeof incoming.url === 'string' && incoming.url.includes('***') && typeof next.url === 'string' && next.url.includes('***')) {
    throw new StoreError('masked_url_unresolved', 'URL 仍含掩码值 ***，无法从掩码还原；请重新填写完整 URL 后再保存或发送', 409, { url: next.url })
  }
  return next
}

export async function updateRequest(id, patch) {
  const baseRev = patch && patch.baseRev !== undefined ? Number(patch.baseRev) : null
  const clean = { ...patch }
  delete clean.baseRev
  delete clean.id
  delete clean.projectId
  delete clean.createdAt
  delete clean.rev
  return mutate((draft) => {
    const existing = findRequest(draft, id)
    if (existing === null) throw new StoreError('request_not_found', '请求不存在: ' + id, 404)
    if (baseRev !== null && Number.isFinite(baseRev) && existing.rev !== baseRev) {
      throw new StoreError('conflict', '请求已被其他会话修改', 409, { current: publicRequest(existing, draft) })
    }
    const merged = preserveMasked(existing, clean, sensitiveHeadersFor(draft, existing.projectId))
    if (clean.name !== undefined) {
      const name = str(clean.name, existing.name).trim()
      const duplicate = draft.requests.find((item) => (
        item.id !== existing.id
        && item.projectId === existing.projectId
        && item.name.toLowerCase() === name.toLowerCase()
      ))
      if (duplicate !== undefined) {
        throw new StoreError('duplicate_name', '项目内已存在同名请求: ' + name, 409, { id: duplicate.id })
      }
    }
    const normalized = normalizeRequest({
      ...merged,
      id: existing.id,
      projectId: existing.projectId,
      createdAt: existing.createdAt,
    })
    if (normalized.key !== '') {
      const keyClash = draft.requests.find((item) => (
        item.id !== existing.id
        && item.projectId === existing.projectId
        && item.key === normalized.key
      ))
      if (keyClash !== undefined) {
        throw new StoreError('duplicate_key', '项目内已存在相同 key 的请求: ' + normalized.key, 409, { id: keyClash.id, key: normalized.key })
      }
    }
    normalized.rev = existing.rev + 1
    normalized.updatedAt = nowIso()
    const index = draft.requests.findIndex((item) => item.id === id)
    draft.requests[index] = normalized
    return { request: publicRequest(clone(normalized), draft), revision: draft.revision }
  }, { domains: ['requests'], projectId: null })
}

export async function deleteRequest(id) {
  return mutate((draft) => {
    const index = draft.requests.findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('request_not_found', '请求不存在: ' + id, 404)
    const cases = (draft.cases || []).filter((item) => item.requestId === id)
    const caseIds = new Set(cases.map((item) => item.id))
    const suites = (draft.suites || []).filter((suite) => (suite.steps || []).some((step) => step.requestId === id || (step.caseId !== null && caseIds.has(step.caseId))))
    const flows = (draft.flows || []).filter((flow) => (flow.steps || []).some((step) => step.requestId === id))
    if (cases.length > 0 || suites.length > 0 || flows.length > 0) {
      throw new StoreError('request_in_use', '请求仍被用例、套件或流程引用，删除后会破坏运行；请先删除或改用其他请求', 409, {
        requestId: id,
        cases: cases.map((item) => ({ id: item.id, name: item.name })),
        suites: suites.map((item) => ({ id: item.id, name: item.name })),
        flows: flows.map((item) => ({ id: item.id, name: item.name })),
      })
    }
    draft.requests.splice(index, 1)
    return { deleted: id, revision: draft.revision }
  }, { domains: ['requests'], projectId: null })
}

export async function createCollection(projectRef, input) {
  return mutate((draft) => {
    const project = resolveProjectForWrite(draft, projectRef, input.cwd)
    const collection = {
      id: input.id || undefined,
      projectId: project.id,
      name: str(input.name, '新集合').trim() || '新集合',
      description: str(input.description, ''),
      order: nextOrder(draft.collections.filter((item) => item.projectId === project.id)),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      rev: 1,
    }
    if (collection.id === undefined) delete collection.id
    const duplicate = draft.collections.find((item) => item.projectId === project.id && item.name.toLowerCase() === collection.name.toLowerCase())
    if (duplicate !== undefined) collection.name = collection.name + ' (2)'
    draft.collections.push(collection)
    return { collection: clone(collection), project: clone(project), revision: draft.revision }
  }, { domains: ['collections'] })
}

export async function updateCollection(id, patch) {
  return mutate((draft) => {
    const collection = findCollection(draft, id)
    if (collection === null) throw new StoreError('collection_not_found', '集合不存在: ' + id, 404)
    if (patch.name !== undefined) collection.name = str(patch.name, collection.name)
    if (patch.description !== undefined) collection.description = str(patch.description, '')
    collection.updatedAt = nowIso()
    collection.rev += 1
    return { collection: clone(collection), revision: draft.revision }
  }, { domains: ['collections'] })
}

export async function deleteCollection(id) {
  return mutate((draft) => {
    const index = draft.collections.findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('collection_not_found', '集合不存在: ' + id, 404)
    draft.collections.splice(index, 1)
    let unassigned = 0
    for (const request of draft.requests) {
      if (request.collectionId === id) {
        request.collectionId = null
        unassigned += 1
      }
    }
    return { deleted: id, unassigned, revision: draft.revision }
  }, { domains: ['collections', 'requests'] })
}

export async function renameProject(id, name) {
  return mutate((draft) => {
    const project = draft.projects.find((item) => item.id === id)
    if (project === undefined) throw new StoreError('project_not_found', '项目不存在: ' + id, 404)
    project.name = str(name, project.name).trim() || project.name
    project.rev += 1
    return { project: clone(project), revision: draft.revision }
  }, { domains: ['projects'] })
}

export async function updateProjectSettings(id, input) {
  return mutate((draft) => {
    const project = draft.projects.find((item) => item.id === id)
    if (project === undefined) throw new StoreError('project_not_found', '项目不存在: ' + id, 404)
    project.settings = normalizeProjectSettings({ ...(project.settings || {}), ...(isObject(input) ? input : {}) })
    project.rev += 1
    project.updatedAt = nowIso()
    return { project: clone(project), revision: draft.revision }
  }, { domains: ['projects'] })
}

export async function deleteProject(id) {
  return mutate((draft) => {
    const index = draft.projects.findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('project_not_found', '项目不存在: ' + id, 404)
    draft.projects.splice(index, 1)
    draft.collections = draft.collections.filter((item) => item.projectId !== id)
    draft.requests = draft.requests.filter((item) => item.projectId !== id)
    draft.environments = draft.environments.filter((item) => item.projectId !== id)
    draft.flows = draft.flows.filter((item) => item.projectId !== id)
    draft.cases = draft.cases.filter((item) => item.projectId !== id)
    draft.suites = draft.suites.filter((item) => item.projectId !== id)
    draft.flowRuns = draft.flowRuns.filter((item) => item.projectId !== id)
    draft.history = draft.history.filter((item) => item.projectId !== id)
    delete draft.settings.activeEnvironmentByProject[id]
    return { deleted: id, revision: draft.revision }
  }, { domains: ['projects', 'projects-deleted', 'cases', 'suites'] })
}

export async function createEnvironment(projectRef, input, cwd) {
  return mutate((draft) => {
    let projectId = null
    if (input.global !== true) {
      const project = resolveProjectForWrite(draft, projectRef, cwd)
      projectId = project.id
    }
    const environment = {
      id: 'e_' + randomUUID().replace(/-/g, '').slice(0, 16),
      projectId,
      name: str(input.name, '新环境').trim() || '新环境',
      variables: normalizeVariableRows(input.variables),
      order: nextOrder(draft.environments),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      rev: 1,
    }
    draft.environments.push(environment)
    return { environment: publicEnvironment(clone(environment)), revision: draft.revision }
  }, { domains: ['environments'] })
}

export async function updateEnvironment(id, patch) {
  return mutate((draft) => {
    const environment = findEnvironment(draft, id)
    if (environment === null) throw new StoreError('environment_not_found', '环境不存在: ' + id, 404)
    if (patch.name !== undefined) environment.name = str(patch.name, environment.name)
    const warnings = []
    if (Array.isArray(patch.variables)) {
      environment.variables = normalizeVariableRows(patch.variables.map((variable) => {
        if (variable.masked === true && (variable.value === '' || variable.value === undefined || variable.value === '***')) {
          const lookupKey = variable.originalKey === undefined || variable.originalKey === ''
            ? variable.key
            : variable.originalKey
          const previous = environment.variables.find((item) => item.key === lookupKey)
          if (previous === undefined) {
            warnings.push('secret_value_missing')
            return variable
          }
          if (lookupKey !== variable.key) warnings.push('secret_renamed')
          return { ...variable, value: previous.value }
        }
        return variable
      }))
    }
    environment.updatedAt = nowIso()
    environment.rev += 1
    return { environment: publicEnvironment(clone(environment)), revision: draft.revision, warnings }
  }, { domains: ['environments'] })
}

export async function deleteEnvironment(id) {
  return mutate((draft) => {
    const index = draft.environments.findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('environment_not_found', '环境不存在: ' + id, 404)
    const [removed] = draft.environments.splice(index, 1)
    for (const projectId of Object.keys(draft.settings.activeEnvironmentByProject)) {
      if (draft.settings.activeEnvironmentByProject[projectId] === id) delete draft.settings.activeEnvironmentByProject[projectId]
    }
    if (draft.settings.legacyActiveEnvironmentId === id) draft.settings.legacyActiveEnvironmentId = null
    return { deleted: id, projectId: removed.projectId, revision: draft.revision }
  }, { domains: ['environments'] })
}

export async function activateEnvironment(projectId, environmentId) {
  return mutate((draft) => {
    setActiveEnvironment(draft, projectId, environmentId)
    return { projectId, environmentId, revision: draft.revision }
  }, { domains: ['environments'], projectId })
}

export async function clearHistory(projectId) {
  return mutate((draft) => {
    const before = draft.history.length
    draft.history = projectId ? draft.history.filter((entry) => entry.projectId !== projectId) : []
    return { removed: before - draft.history.length, revision: draft.revision }
  }, { domains: ['history'], projectId: projectId || null })
}

export async function replayHistory(id, input = {}) {
  // Replay must see the current environment revision, not a cache that may
  // predate a panel edit in this same process.
  const store = loadStore({ reload: true })
  const entry = store.history.find((item) => item.id === id)
  if (entry === undefined) throw new StoreError('history_not_found', '历史记录不存在: ' + id, 404)
  const saved = entry.requestId ? store.requests.find((item) => item.id === entry.requestId) : undefined
  if (saved === undefined && (!isObject(entry.request) || str(entry.request.url, '') === '')) {
    throw new StoreError(
      'replay_snapshot_unavailable',
      '这条历史没有可复跑的请求模板；请用仍存在的已保存请求重新发送，或补充变量后重新发起',
      409,
      { historyId: entry.id },
    )
  }
  // Records written before provenance existed have no masked flag. Keep the
  // old conservative guard only for them; new records know exactly whether a
  // secret was resolved, so a literal "***" in a body no longer blocks replay.
  const legacyMasked = entry.masked === undefined && JSON.stringify(entry.request || {}).includes('***')
  if (saved === undefined && (entry.masked === true || legacyMasked)) {
    throw new StoreError(
      'replay_needs_saved_request',
      '历史快照中的敏感值已脱敏，无法忠实复跑；请从仍存在的已保存请求复跑，或补充变量后重新发送',
      409,
      { historyId: entry.id },
    )
  }
  const recorded = entry.environment && entry.environment.id ? entry.environment : null
  const overrideEnvironment = input.environment || input.environmentId || ''
  let environment = overrideEnvironment
  let environmentChanged = false
  if (environment === '' && recorded !== null) {
    const current = findEnvironment(store, recorded.id)
    if (current === null) {
      throw new StoreError('replay_environment_missing', '历史记录使用的环境已删除，无法忠实复跑', 409, { historyId: entry.id, environmentId: recorded.id })
    }
    environmentChanged = recorded.rev !== null && recorded.rev !== undefined && current.rev !== recorded.rev
    const secretKeys = Array.isArray(entry.secretKeys) ? entry.secretKeys : []
    if (environmentChanged && secretKeys.length > 0 && input.confirm !== true) {
      throw new StoreError(
        'replay_environment_changed',
        '历史记录使用的环境已变更，其中的密钥值可能不同；可传 confirm:true 按当前环境继续，或从已保存请求重新发送',
        409,
        { historyId: entry.id, environmentId: recorded.id, secretKeys },
      )
    }
    environment = recorded.id
  }
  const variables = { ...(entry.variables && typeof entry.variables === 'object' ? entry.variables : {}) }
  if (Array.isArray(input.variables)) {
    for (const row of input.variables) {
      if (row && typeof row === 'object' && row.key) variables[row.key] = row.value
    }
  } else if (input.variables && typeof input.variables === 'object') {
    Object.assign(variables, input.variables)
  }
  const out = await performSend({
    ...(saved === undefined ? { request: entry.request } : { requestId: saved.id }),
    projectRef: entry.projectId,
    environment,
    variables,
    timeoutMs: input.timeoutMs,
    followRedirects: input.followRedirects,
    verifyTls: input.verifyTls,
    allowPrivateNetwork: input.allowPrivateNetwork,
    source: input.source || 'panel',
    sessionId: input.sessionId || entry.sessionId || '',
    tool: input.tool || 'http_visual_run',
    parentHistoryId: entry.id,
  })
  return {
    ...out,
    replay: {
      from: saved === undefined ? 'snapshot' : 'request',
      sourceHistoryId: entry.id,
      snapshot: saved === undefined,
      environmentChanged,
      overridden: overrideEnvironment !== '',
    },
  }
}

function templateHasMaskedValue(request) {
  if (!isObject(request)) return false
  const masked = (value) => typeof value === 'string' && value.includes('***')
  if (masked(request.url)) return true
  if ((request.headers || []).some((row) => isObject(row) && masked(row.value))) return true
  if ((request.params || []).some((row) => isObject(row) && masked(row.value))) return true
  if (isObject(request.body)) {
    if (masked(request.body.raw)) return true
    if ((request.body.urlencoded || []).some((row) => isObject(row) && masked(row.value))) return true
    if ((request.body.formdata || []).some((row) => isObject(row) && masked(row.value))) return true
  }
  if (isObject(request.auth)) {
    if (masked(request.auth.token) || masked(request.auth.password) || masked(request.auth.value)) return true
  }
  return false
}

export async function promoteHistory(id, input = {}) {
  return mutate((draft) => {
    const entry = draft.history.find((item) => item.id === id)
    if (entry === undefined) throw new StoreError('history_not_found', '历史不存在: ' + id, 404)
    const project = draft.projects.find((item) => item.id === entry.projectId)
    if (project === undefined) throw new StoreError('project_not_found', '历史所属项目已删除', 404)
    const source = entry.request || {}
    if (!isObject(entry.request) || str(entry.request.url, '') === '') {
      throw new StoreError(
        'promote_snapshot_unavailable',
        '这条历史没有可保存为请求的模板；请用仍存在的已保存请求，或重新发送后再保存',
        409,
        { historyId: entry.id },
      )
    }
    // Records written before 0.12.2 have no masked flag. Replay already uses a
    // conservative legacy scan; promotion must do the same or it would link a
    // *** request and disable the replay guard.
    if (entry.masked !== false && templateHasMaskedValue(source)) {
      throw new StoreError(
        'promote_masked_snapshot',
        '历史快照中的敏感值已脱敏，不能直接保存为可用请求；请补充变量后重新发送，或从仍存在的已保存请求复跑',
        409,
        { historyId: entry.id, secretKeys: Array.isArray(entry.secretKeys) ? entry.secretKeys : [] },
      )
    }
    const request = normalizeRequest({
      ...source,
      projectId: entry.projectId,
      collectionId: input.collectionId === undefined ? null : input.collectionId,
      name: str(input.name, str(source.name, entry.method + ' ' + entry.url)),
      id: undefined,
    })
    delete request.id
    request.id = undefined
    request.name = uniqueName(draft, entry.projectId, request.name)
    request.order = nextOrder(draft.requests.filter((item) => item.projectId === entry.projectId))
    const created = normalizeRequest({ ...request, id: undefined })
    draft.requests.push(created)
    // Saving a snapshot as a request is also an explicit link: a later replay
    // should use the saved request instead of the masked snapshot.
    entry.requestId = created.id
    return { request: publicRequest(clone(created), draft), historyId: entry.id, revision: draft.revision }
  }, { domains: ['requests', 'history'], projectId: input.projectId || null })
}

export async function importCollection(options) {
  const parsed = importPostman(options.collection)
  if (parsed.ok !== true) {
    throw new StoreError('invalid_collection', parsed.message || '导入失败', 400)
  }
  return mutate((draft) => {
    const project = resolveProjectForWrite(draft, options.projectId, options.cwd)
    const collection = {
      id: 'c_import_' + Date.now().toString(36),
      projectId: project.id,
      name: parsed.collectionName,
      description: parsed.description,
      order: nextOrder(draft.collections.filter((item) => item.projectId === project.id)),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      rev: 1,
    }
    draft.collections.push(collection)
    let order = 0
    for (const item of parsed.requests) {
      const request = normalizeRequest({
        ...item,
        projectId: project.id,
        collectionId: collection.id,
        name: uniqueName(draft, project.id, item.name),
        order,
      })
      order += 1
      draft.requests.push(request)
    }
    let environment = null
    if (parsed.variables.length > 0 && options.importVariables !== false) {
      environment = {
        id: 'e_import_' + Date.now().toString(36),
        projectId: project.id,
        name: parsed.collectionName + ' 变量',
        variables: normalizeVariableRows(parsed.variables),
        order: nextOrder(draft.environments),
        createdAt: nowIso(),
        updatedAt: nowIso(),
        rev: 1,
      }
      draft.environments.push(environment)
    }
    return {
      collection: clone(collection),
      project: clone(project),
      imported: parsed.requests.length,
      environment: environment === null ? null : publicEnvironment(clone(environment)),
      warnings: parsed.warnings,
      revision: draft.revision,
    }
  }, { domains: ['collections', 'requests', 'environments'] })
}

function requireProjectId(store, ref) {
  const project = projectOrThrow(store, ref)
  return project
}

function assertCaseKey(draft, projectId, key, exceptId) {
  if (key === '') return
  const duplicate = (draft.cases || []).find((item) => item.projectId === projectId && item.key === key && item.id !== exceptId)
  if (duplicate !== undefined) {
    throw new StoreError('duplicate_key', '项目内已存在同 key 的用例: ' + key, 409, { id: duplicate.id, key: duplicate.key })
  }
}

function assertSuiteKey(draft, projectId, key, exceptId) {
  if (key === '') return
  const duplicate = (draft.suites || []).find((item) => item.projectId === projectId && item.key === key && item.id !== exceptId)
  if (duplicate !== undefined) {
    throw new StoreError('duplicate_key', '项目内已存在同 key 的套件: ' + key, 409, { id: duplicate.id, key: duplicate.key })
  }
}

function validateSuiteSteps(draft, steps, projectId) {
  for (const step of steps) {
    const label = (step.name || step.id || '未命名步骤')
    if (step.enabled !== false && step.caseId === null && step.requestId === null) {
      throw new StoreError('step_target_required', '套件步骤必须引用一个请求或用例: ' + label, 400, { stepId: step.id, name: step.name })
    }
    if (step.enabled !== false && step.caseId !== null && step.requestId !== null) {
      throw new StoreError('step_target_conflict', '套件步骤同时引用了请求和用例，请只保留一个: ' + label, 400, { stepId: step.id, name: step.name })
    }
    const testCase = step.caseId !== null ? findCase(draft, step.caseId) : null
    if (step.caseId !== null && testCase === null) {
      throw new StoreError('case_not_found', '用例不存在: ' + step.caseId + '（步骤: ' + label + '）', 404, { stepId: step.id })
    }
    if (testCase !== null && testCase.projectId !== projectId) {
      throw new StoreError('case_project_mismatch', '用例不属于当前项目: ' + testCase.id + '（步骤: ' + label + '）', 400, { stepId: step.id, name: step.name })
    }
    const request = step.requestId !== null ? findRequest(draft, step.requestId) : null
    if (step.requestId !== null && request === null) {
      throw new StoreError('request_not_found', '请求不存在: ' + step.requestId + '（步骤: ' + label + '）', 404, { stepId: step.id })
    }
    if (request !== null && request.projectId !== projectId) {
      throw new StoreError('request_project_mismatch', '请求不属于当前项目: ' + request.id + '（步骤: ' + label + '）', 400, { stepId: step.id, name: step.name })
    }
  }
}

export function listCases(projectId, query = '', limit = 200) {
  const store = loadStore()
  const project = projectId === '' ? null : requireProjectId(store, projectId)
  const needle = String(query || '').trim().toLowerCase()
  let list = (store.cases || []).filter((item) => project === null || item.projectId === project.id)
  if (needle !== '') {
    list = list.filter((item) => (
      haystack([item.id, item.name, item.key, item.description, ...(Array.isArray(item.tags) ? item.tags : [])]).includes(needle)
      || item.requestId === query
    ))
  }
  return list
    .slice()
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, capLimit(limit, 200))
    .map((item) => publicCase(item, store))
}

export function getCase(id) {
  const store = loadStore()
  const item = findCase(store, id)
  if (item === null) throw new StoreError('case_not_found', '用例不存在: ' + id, 404)
  return publicCase(item, store)
}

export async function createCase(options) {
  const { projectRef, cwd, input, sessionId = '' } = options
  return mutate((draft) => {
    const project = resolveProjectForWrite(draft, projectRef, cwd)
    const item = normalizeCase({ ...input, projectId: project.id })
    rejectMaskedAssertions(item.assertions, sensitiveHeadersFor(draft, project.id))
    assertCaseKey(draft, project.id, item.key, null)
    if (item.requestId === null || item.requestId === '') {
      throw new StoreError('request_id_required', '用例必须引用一个已保存请求（requestId）', 400)
    }
    const referenced = item.requestId === null || item.requestId === '' ? null : findRequest(draft, item.requestId)
    if (referenced === null) {
      throw new StoreError('request_not_found', '请求不存在: ' + item.requestId, 404)
    }
    if (referenced.projectId !== project.id) {
      throw new StoreError('request_project_mismatch', '请求不属于当前项目: ' + item.requestId, 400, { requestId: item.requestId, projectId: project.id })
    }
    draft.cases.push(item)
    return { case: publicCase(clone(item), draft), project: clone(project), revision: draft.revision }
  }, { domains: ['cases'], projectId: null })
}

export async function updateCase(id, patch) {
  const baseRev = patch && patch.baseRev !== undefined ? Number(patch.baseRev) : null
  const clean = { ...patch }
  delete clean.baseRev
  delete clean.id
  delete clean.projectId
  delete clean.createdAt
  delete clean.rev
  return mutate((draft) => {
    const existing = findCase(draft, id)
    if (existing === null) throw new StoreError('case_not_found', '用例不存在: ' + id, 404)
    if (baseRev !== null && Number.isFinite(baseRev) && existing.rev !== baseRev) {
      throw new StoreError('conflict', '用例已被其他会话修改', 409, { current: publicCase(existing, draft) })
    }
    const extraSensitive = sensitiveHeadersFor(draft, existing.projectId)
    const merged = { ...existing, ...clean }
    if (Array.isArray(clean.assertions)) {
      merged.assertions = restoreMaskedAssertions(clean.assertions, existing.assertions, extraSensitive)
    }
    if (Array.isArray(clean.variables)) {
      merged.variables = clean.variables.map((variable) => {
        if (variable.masked === true && (variable.value === '' || variable.value === undefined || variable.value === '***')) {
          const previous = existing.variables.find((row) => row.key === variable.key)
          return previous === undefined ? variable : { ...variable, value: previous.value }
        }
        return variable
      })
    }
    if (Array.isArray(clean.rows)) {
      merged.rows = clean.rows.map((row) => {
        if (!isObject(row) || !Array.isArray(row.variables)) return row
        const previous = (existing.rows || []).find((item) => item.id === row.id) || null
        if (previous === null) return row
        return {
          ...row,
          variables: row.variables.map((variable) => {
            if (variable.masked === true && (variable.value === '' || variable.value === undefined || variable.value === '***')) {
              const old = previous.variables.find((item) => item.key === variable.key)
              return old === undefined ? variable : { ...variable, value: old.value }
            }
            return variable
          }),
        }
      })
    }
    const normalized = normalizeCase({ ...merged, id: existing.id, projectId: existing.projectId, createdAt: existing.createdAt })
    if (Array.isArray(clean.assertions)) rejectMaskedAssertions(normalized.assertions, extraSensitive)
    normalized.rev = existing.rev + 1
    assertCaseKey(draft, existing.projectId, normalized.key, existing.id)
    if (normalized.requestId === null || normalized.requestId === '') {
      throw new StoreError('request_id_required', '用例必须引用一个已保存请求（requestId）', 400)
    }
    const referenced = normalized.requestId !== null ? findRequest(draft, normalized.requestId) : null
    if (normalized.requestId !== null && referenced === null) {
      throw new StoreError('request_not_found', '请求不存在: ' + normalized.requestId, 404)
    }
    if (referenced !== null && referenced.projectId !== existing.projectId) {
      throw new StoreError('request_project_mismatch', '请求不属于当前项目: ' + normalized.requestId, 400, { requestId: normalized.requestId, projectId: existing.projectId })
    }
    const index = draft.cases.findIndex((item) => item.id === id)
    draft.cases[index] = normalized
    return { case: publicCase(clone(normalized), draft), revision: draft.revision }
  }, { domains: ['cases'] })
}

export async function deleteCase(id) {
  return mutate((draft) => {
    const index = (draft.cases || []).findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('case_not_found', '用例不存在: ' + id, 404)
    draft.cases.splice(index, 1)
    const affectedSuites = []
    for (const suite of draft.suites || []) {
      const steps = []
      for (const step of suite.steps) {
        if (step.caseId !== id) continue
        const keptRequest = typeof step.requestId === 'string' && step.requestId !== ''
        step.caseId = null
        // Deleting a case must not silently reduce coverage. Disable every
        // affected step, including request-backed ones, so a suite cannot keep
        // passing without the assertions/extract rules that were just removed.
        step.enabled = false
        steps.push({ stepId: step.id, name: step.name, keptRequest, disabled: true })
      }
      if (steps.length > 0) {
        suite.rev = (Number.isInteger(suite.rev) ? suite.rev : 0) + 1
        suite.updatedAt = nowIso()
        affectedSuites.push({ id: suite.id, name: suite.name, revision: suite.rev, steps })
      }
    }
    return { deleted: id, affectedSuites, revision: draft.revision }
  }, { domains: ['cases', 'suites'] })
}

export function listSuites(projectId, query = '', limit = 200) {
  const store = loadStore()
  const project = projectId === '' ? null : requireProjectId(store, projectId)
  const needle = String(query || '').trim().toLowerCase()
  let list = (store.suites || []).filter((item) => project === null || item.projectId === project.id)
  if (needle !== '') {
    list = list.filter((item) => haystack([item.id, item.name, item.key, item.description, ...(Array.isArray(item.tags) ? item.tags : [])]).includes(needle))
  }
  return list
    .slice()
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, capLimit(limit, 200))
    .map((item) => publicSuite(item, store))
}

export function getSuite(id) {
  const store = loadStore()
  const item = findSuite(store, id)
  if (item === null) throw new StoreError('suite_not_found', '套件不存在: ' + id, 404)
  return publicSuite(item, store)
}

export async function createSuite(options) {
  const { projectRef, cwd, input, sessionId = '' } = options
  return mutate((draft) => {
    const project = resolveProjectForWrite(draft, projectRef, cwd)
    const item = normalizeSuite({ ...input, projectId: project.id })
    const extraSensitive = sensitiveHeadersFor(draft, project.id)
    item.steps.forEach((step, index) => rejectMaskedAssertions(step.assertions, extraSensitive, 'steps[' + index + '].assertions'))
    assertSuiteKey(draft, project.id, item.key, null)
    validateSuiteSteps(draft, item.steps, project.id)
    draft.suites.push(item)
    return { suite: publicSuite(clone(item), draft), project: clone(project), revision: draft.revision }
  }, { domains: ['suites'], projectId: null })
}

export async function updateSuite(id, patch) {
  const baseRev = patch && patch.baseRev !== undefined ? Number(patch.baseRev) : null
  const clean = { ...patch }
  delete clean.baseRev
  delete clean.id
  delete clean.projectId
  delete clean.createdAt
  delete clean.rev
  return mutate((draft) => {
    const existing = findSuite(draft, id)
    if (existing === null) throw new StoreError('suite_not_found', '套件不存在: ' + id, 404)
    if (baseRev !== null && Number.isFinite(baseRev) && existing.rev !== baseRev) {
      throw new StoreError('conflict', '套件已被其他会话修改', 409, { current: publicSuite(existing, draft) })
    }
    const extraSensitive = sensitiveHeadersFor(draft, existing.projectId)
    const merged = { ...existing, ...clean }
    if (Array.isArray(clean.variables)) {
      merged.variables = clean.variables.map((variable) => {
        if (variable.masked === true && (variable.value === '' || variable.value === undefined || variable.value === '***')) {
          const previous = existing.variables.find((row) => row.key === variable.key)
          return previous === undefined ? variable : { ...variable, value: previous.value }
        }
        return variable
      })
    }
    if (Array.isArray(clean.steps)) {
      const previousSteps = new Map((existing.steps || []).map((step) => [step.id, step]))
      merged.steps = clean.steps.map((raw) => {
        const step = normalizeFlowStep(raw)
        const previous = previousSteps.get(step.id)
        if (previous !== undefined) step.assertions = restoreMaskedAssertions(step.assertions, previous.assertions, extraSensitive)
        return step
      })
    }
    const normalized = normalizeSuite({ ...merged, id: existing.id, projectId: existing.projectId, createdAt: existing.createdAt })
    if (Array.isArray(clean.steps)) {
      normalized.steps.forEach((step, index) => rejectMaskedAssertions(step.assertions, extraSensitive, 'steps[' + index + '].assertions'))
    }
    normalized.rev = existing.rev + 1
    assertSuiteKey(draft, existing.projectId, normalized.key, existing.id)
    validateSuiteSteps(draft, normalized.steps, existing.projectId)
    const index = draft.suites.findIndex((item) => item.id === id)
    draft.suites[index] = normalized
    return { suite: publicSuite(clone(normalized), draft), revision: draft.revision }
  }, { domains: ['suites'] })
}

export async function deleteSuite(id) {
  return mutate((draft) => {
    const index = (draft.suites || []).findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('suite_not_found', '套件不存在: ' + id, 404)
    draft.suites.splice(index, 1)
    draft.flowRuns = (draft.flowRuns || []).filter((run) => run.suiteId !== id)
    return { deleted: id, revision: draft.revision }
  }, { domains: ['suites', 'flowRuns'] })
}

export async function saveRequest(options) {
  const { projectRef, cwd, input, sessionId = '', mode = 'upsert' } = options
  // An upsert that matched an existing request may send a partial `patch`
  // (only the fields the caller set). `input` still carries the full shape
  // used when the upsert has to create a new record, so defaults filled in
  // for a create never overwrite the stored url/body/tags/purpose of an edit.
  const patchInput = isObject(options.patch) ? options.patch : null
  return mutate((draft) => {
    const project = resolveProjectForWrite(draft, projectRef, cwd)
    const raw = isObject(input) ? input : {}
    const key = str(raw.key, '').trim().slice(0, 64)
    const name = str(raw.name, '').trim()
    const byKey = key === ''
      ? null
      : draft.requests.find((item) => item.projectId === project.id && item.key === key) || null
    const byName = name === ''
      ? null
      : draft.requests.find((item) => item.projectId === project.id && item.name.toLowerCase() === name.toLowerCase()) || null
    if (mode === 'create' && byKey !== null) {
      throw new StoreError('duplicate_key', '项目内已存在相同 key 的请求: ' + key, 409, { id: byKey.id, key: byKey.key })
    }
    if (mode === 'create' && byName !== null) {
      throw new StoreError('duplicate_name', '项目内已存在同名请求: ' + name, 409, { id: byName.id, name: byName.name })
    }
    const existing = mode === 'create' ? null : (byKey || byName)
    if (mode === 'update' && existing === null) {
      throw new StoreError('request_not_found', '请求不存在: ' + (key || name), 404)
    }
    if (existing !== null) {
      const edit = patchInput !== null ? patchInput : raw
      const merged = preserveMasked(existing, edit, sensitiveHeadersFor(draft, existing.projectId))
      const normalized = normalizeRequest({
        ...merged,
        id: existing.id,
        projectId: existing.projectId,
        createdAt: existing.createdAt,
        key: key || existing.key,
      })
      const duplicate = draft.requests.find((item) => (
        item.id !== existing.id
        && item.projectId === existing.projectId
        && item.name.toLowerCase() === normalized.name.toLowerCase()
      ))
      if (duplicate !== undefined) {
        throw new StoreError('duplicate_name', '项目内已存在同名请求: ' + normalized.name, 409, { id: duplicate.id })
      }
      if (normalized.key !== '') {
        const keyClash = draft.requests.find((item) => (
          item.id !== existing.id
          && item.projectId === existing.projectId
          && item.key === normalized.key
        ))
        if (keyClash !== undefined) {
          throw new StoreError('duplicate_key', '项目内已存在相同 key 的请求: ' + normalized.key, 409, { id: keyClash.id, key: normalized.key })
        }
      }
      normalized.rev = existing.rev + 1
      const index = draft.requests.findIndex((item) => item.id === existing.id)
      draft.requests[index] = normalized
      return {
        request: publicRequest(clone(normalized), draft),
        project: clone(project),
        created: false,
        revision: draft.revision,
      }
    }
    const masked = sensitiveTemplateHasMaskedValue(raw)
    if (masked !== '') {
      throw new StoreError('save_masked_snapshot', '请求模板中的 ' + masked + ' 已脱敏，不能保存为可发送请求；请改用 assets action=promote 并传 historyId，或补充真实变量后重新发送', 409, { field: masked })
    }
    // A create is always a fresh record. Incoming id/rev/createdAt may come
    // from a sent payload (resolveSendTarget normalizes inline requests);
    // keeping them would alias an existing saved request or duplicate an id.
    const fresh = { ...raw, projectId: project.id, ownerSessionId: sessionId || '' }
    fresh.id = undefined
    fresh.rev = 1
    fresh.createdAt = nowIso()
    fresh.order = undefined
    fresh.lastVerifiedAt = str(raw.lastVerifiedAt, '')
    const normalized = normalizeRequest(fresh)
    if (byName !== null && normalized.key !== '') {
      normalized.name = uniqueName(draft, project.id, normalized.name)
    }
    normalized.order = nextOrder(draft.requests.filter((item) => item.projectId === project.id && item.collectionId === normalized.collectionId))
    draft.requests.push(normalized)
    return {
      request: publicRequest(clone(normalized), draft),
      project: clone(project),
      created: true,
      revision: draft.revision,
    }
  }, { domains: ['requests'], projectId: null })
}

export function contextSummary(projectId) {
  const store = loadStore()
  const project = requireProjectId(store, projectId)
  const requests = store.requests.filter((item) => item.projectId === project.id)
  const cases = (store.cases || []).filter((item) => item.projectId === project.id)
  const suites = (store.suites || []).filter((item) => item.projectId === project.id)
  const flows = (store.flows || []).filter((item) => item.projectId === project.id)
  const environments = store.environments.filter((item) => item.projectId === project.id)
  const activeId = activeEnvironmentId(store, project.id)
  const activeEnvironment = environments.find((item) => item.id === activeId) || null
  const activeVariables = activeEnvironment === null
    ? []
    : activeEnvironment.variables.filter((item) => item.enabled !== false).map((item) => ({ key: item.key, secret: item.secret === true }))
  const runs = (store.flowRuns || []).filter((item) => item.projectId === project.id)
  const now = Date.now()
  const staleBefore = now - 30 * 24 * 60 * 60 * 1000
  const stale = requests.filter((item) => item.status !== 'deprecated' && (item.lastVerifiedAt === '' || Date.parse(item.lastVerifiedAt) < staleBefore))
  const tagCounts = new Map()
  for (const item of requests.concat(cases)) {
    for (const tag of item.tags || []) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
  }
  const tags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag, count]) => ({ tag, count }))
  const recentChanges = requests.map((item) => ({ kind: 'request', name: item.name, at: item.updatedAt, id: item.id }))
    .concat(cases.map((item) => ({ kind: 'case', name: item.name, at: item.updatedAt, id: item.id })))
    .concat(suites.map((item) => ({ kind: 'suite', name: item.name, at: item.updatedAt, id: item.id })))
    .concat(flows.map((item) => ({ kind: 'flow', name: item.name, at: item.updatedAt, id: item.id })))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 5)
  const recentFailures = runs
    .filter((run) => run.status === 'failed' || run.status === 'cancelled' || run.status === 'interrupted')
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    .slice(0, 5)
    .map((run) => ({ id: run.id, name: run.flowName || run.suiteName || '', status: run.status, startedAt: run.startedAt, error: run.error }))
  const recommended = []
  if (stale.length > 0) recommended.push('为 ' + stale.slice(0, 3).map((item) => item.name).join('、') + ' 补一次运行，刷新 lastVerifiedAt')
  if (requests.some((item) => item.purpose === '')) recommended.push('为缺少 purpose 的接口补一句用途，方便后续 agent 复用')
  if (cases.length === 0) recommended.push('把关键接口整理成用例，套件才能复用断言与提取')
  if (suites.length === 0) recommended.push('创建一个套件，把登录、鉴权、业务校验串起来')
  if (recommended.length === 0) recommended.push('资产结构完整，可以补充失败用例与数据行')
  const lines = []
  lines.push('项目 ' + project.name + '（' + project.id + '）')
  lines.push('资产: ' + requests.length + ' 接口 · ' + cases.length + ' 用例 · ' + suites.length + ' 套件 · ' + flows.length + ' 流程 · ' + environments.length + ' 环境')
  lines.push('当前环境: ' + (activeEnvironment === null
    ? '未设置'
    : activeEnvironment.name + (activeVariables.length === 0 ? '（无变量）' : '（变量 ' + activeVariables.map((item) => item.key + (item.secret ? '*' : '')).join(', ') + '）')))
  lines.push('命名约定/tag: ' + (tags.length > 0 ? tags.map((item) => item.tag + '×' + item.count).join(', ') : '暂无 tag'))
  lines.push('最近变更: ' + (recentChanges.length > 0 ? recentChanges.map((item) => item.kind + ' ' + item.name).join(' / ') : '暂无'))
  lines.push('最近失败: ' + (recentFailures.length > 0 ? recentFailures.map((item) => item.name + ' ' + item.status).join(' / ') : '暂无'))
  lines.push('待验证(>30 天或从未成功): ' + (stale.length > 0 ? stale.slice(0, 5).map((item) => item.name).join('、') + (stale.length > 5 ? ' 等 ' + stale.length + ' 个' : '') : '无'))
  lines.push('建议: ' + recommended.join('；'))
  return {
    project: { id: project.id, name: project.name, path: project.path },
    counts: { requests: requests.length, cases: cases.length, suites: suites.length, flows: flows.length, environments: environments.length, runs: runs.length },
    tags,
    environments: environments.map((item) => ({ id: item.id, name: item.name, variables: item.variables.length })),
    activeEnvironment: activeEnvironment === null ? null : { id: activeEnvironment.id, name: activeEnvironment.name, variables: activeVariables },
    recentChanges,
    recentFailures,
    stale: stale.slice(0, 10).map((item) => ({ id: item.id, name: item.name, lastVerifiedAt: item.lastVerifiedAt })),
    recommended,
    text: lines.join('\n').slice(0, 2000),
  }
}

export function suggestAssets(projectId) {
  const store = loadStore()
  const project = requireProjectId(store, projectId)
  const requests = store.requests.filter((item) => item.projectId === project.id)
  const cases = (store.cases || []).filter((item) => item.projectId === project.id)
  const suites = (store.suites || []).filter((item) => item.projectId === project.id)
  return {
    project: { id: project.id, name: project.name },
    counts: { requests: requests.length, cases: cases.length, suites: suites.length },
    suggestions: buildSuggestions({ requests, cases, suites }),
  }
}

export async function applySuggestion(input) {
  const body = isObject(input) ? input : {}
  const target = str(body.target, '')
  const field = str(body.field, '')
  const targetId = str(body.targetId, '')
  const projectId = str(body.projectId, '')
  if (target !== 'request' && target !== 'case' && target !== 'suite') {
    throw new StoreError('invalid_target', 'target 必须是 request、case 或 suite', 400)
  }
  if (field !== 'key' && field !== 'tags') {
    throw new StoreError('invalid_field', 'field 必须是 key 或 tags', 400)
  }
  const store = loadStore()
  const project = requireProjectId(store, projectId)
  const table = target === 'request' ? store.requests : (target === 'case' ? (store.cases || []) : (store.suites || []))
  const find = target === 'request' ? findRequest : (target === 'case' ? findCase : findSuite)
  const existing = find(store, targetId)
  if (existing === null || existing.projectId !== project.id) {
    throw new StoreError(target + '_not_found', '资产不存在: ' + targetId, 404)
  }
  let value = body.value
  if (field === 'key') {
    value = str(value, '').trim().slice(0, 64)
    if (value === '') throw new StoreError('invalid_key', 'key 不能为空', 400)
    const duplicate = table.find((item) => item.id !== targetId && item.projectId === project.id && item.key === value)
    if (duplicate !== undefined) {
      throw new StoreError('duplicate_key', '项目内已存在相同 key: ' + value, 409, { id: duplicate.id, key: duplicate.key })
    }
  } else {
    value = Array.isArray(value) ? value : []
    if (value.length === 0) throw new StoreError('invalid_tags', 'tags 不能为空', 400)
  }
  const patch = { baseRev: existing.rev }
  patch[field] = value
  const result = target === 'request'
    ? await updateRequest(targetId, patch)
    : (target === 'case' ? await updateCase(targetId, patch) : await updateSuite(targetId, patch))
  return {
    target,
    targetId,
    field,
    value,
    asset: result[target],
    revision: result.revision,
  }
}
