// Persistent store for the visual HTTP workbench.
//
// Layout: <DSH_HOME>/http-request-visual/store.json, schemaVersion 6.
// Every mutation runs through a single-writer queue, bumps a revision and
// substitutes the file atomically, so concurrent panel and agent writes are
// serialized instead of overwriting each other.

import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  promises as fsp,
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import {
  clone,
  isObject,
  isSensitiveName,
  newId,
  normalizeMethod,
  normalizeRows,
  normalizeVariableRows,
  nowIso,
  redactHeaderValue,
  redactHeaders,
  redactResponseHeaders,
  redactUrl,
  redactUrlTemplate,
  redactVariables,
  str,
  uniqueName,
} from './util.js'
import { assertionSensitive } from './redaction.js'

export const SCHEMA_VERSION = 6
export const HISTORY_LIMIT = 200
export const RESPONSE_SAMPLE_BYTES = 4096
export const MAX_STORE_BYTES = 8 * 1024 * 1024
export const HARD_STORE_BYTES = 16 * 1024 * 1024
const MIN_HISTORY = 50
const MIN_RUNS = 20

export class StoreError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    this.status = status
    this.details = details
  }
}

export function dshHomeDir() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function dataDir() {
  return process.env.DSH_HTTP_VISUAL_DIR || join(dshHomeDir(), 'http-request-visual')
}

export function storeFile() {
  return join(dataDir(), 'store.json')
}

export function legacyStoreFile() {
  return join(dshHomeDir(), 'postman-desktop', 'store.json')
}

export function emptyStore() {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    updatedAt: nowIso(),
    projects: [],
    collections: [],
    requests: [],
    environments: [],
    history: [],
    flows: [],
    cases: [],
    suites: [],
    flowRuns: [],
    settings: {
      historyLimit: HISTORY_LIMIT,
      responseSampleBytes: RESPONSE_SAMPLE_BYTES,
      activeEnvironmentByProject: {},
      legacyActiveEnvironmentId: null,
      migrate: null,
    },
  }
}

const notices = []

export function takeNotices() {
  const copy = notices.slice()
  notices.length = 0
  return copy
}

export function noteNotice(notice) {
  notices.push(notice)
  if (notices.length > 20) notices.shift()
}

export function normalizeBody(input) {
  const body = isObject(input) ? input : {}
  const type = ['none', 'json', 'text', 'xml', 'urlencoded', 'formdata', 'binary'].includes(body.type)
    ? body.type
    : 'none'
  const rawLanguage = typeof body.rawLanguage === 'string' ? body.rawLanguage : (type === 'xml' ? 'xml' : 'json')
  return {
    type,
    raw: type === 'none' || type === 'binary' ? '' : str(body.raw, ''),
    rawLanguage,
    urlencoded: normalizeRows(body.urlencoded, { description: false }),
    formdata: normalizeRows(body.formdata, { description: false }),
    binaryBase64: type === 'binary' ? str(body.binaryBase64, '') : '',
  }
}

export function normalizeAuth(input) {
  const auth = isObject(input) ? input : {}
  const type = ['none', 'bearer', 'basic', 'apiKey'].includes(auth.type) ? auth.type : 'none'
  const where = auth.in === 'query' ? 'query' : 'header'
  return {
    type,
    token: str(auth.token, ''),
    username: str(auth.username, ''),
    password: str(auth.password, ''),
    key: str(auth.key, 'X-API-Key'),
    value: str(auth.value, ''),
    in: where,
  }
}

// Assertions need an identity that survives masking: two probes of the same
// header are legal, so position alone cannot tell a deletion from an edit.
// Fresh ids are random and never derived from the expected value, so a masked
// projection cannot be used as an offline verifier for a low-entropy secret.

export function normalizeAssertions(input) {
  if (!Array.isArray(input)) return []
  const out = []
  for (const item of input) {
    if (!isObject(item)) continue
    if (!['status', 'json', 'body', 'header', 'time'].includes(item.type)) continue
    const rawOp = str(item.op, item.type === 'status' ? 'eq' : item.type === 'time' ? 'lte' : 'contains')
    // Older stores could contain time+eq, which used to mean lte. Normalize on
    // load so upgrading does not turn a saved assertion into an invalid one.
    const op = item.type === 'time' && rawOp === 'eq' ? 'lte' : rawOp
    const assertion = {
      id: str(item.id, ''),
      type: item.type,
      op,
      expected: item.expected === undefined ? '' : String(item.expected),
      path: str(item.path, ''),
      header: str(item.header, ''),
      enabled: item.enabled !== false,
    }
    if (assertion.id === '') assertion.id = newId('a')
    out.push(assertion)
  }
  return out
}

const NOTE_KINDS = ['gotcha', 'convention', 'fixture', 'deprecation']
const MAX_TAGS = 8
const MAX_NOTES = 10
const MAX_NOTE_TEXT = 280

export function normalizeTags(input) {
  const raw = Array.isArray(input) ? input : (typeof input === 'string' ? input.split(',') : [])
  const out = []
  for (const item of raw) {
    let tag = String(item === undefined || item === null ? '' : item).trim().toLowerCase()
    if (tag === '') continue
    tag = tag.replace(/\s+/g, '-').replace(/[^a-z0-9\u4e00-\u9fa5._-]/g, '').slice(0, 32)
    if (tag === '' || out.includes(tag)) continue
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

export function normalizeNotes(input) {
  const list = Array.isArray(input) ? input : []
  const out = []
  for (const item of list) {
    if (!isObject(item)) continue
    const text = str(item.text, '').trim().slice(0, MAX_NOTE_TEXT)
    if (text === '') continue
    out.push({
      kind: NOTE_KINDS.includes(item.kind) ? item.kind : 'convention',
      text,
      createdBy: ['agent', 'panel', 'import'].includes(item.createdBy) ? item.createdBy : 'panel',
      sessionId: str(item.sessionId, ''),
      at: str(item.at, nowIso()),
    })
    if (out.length >= MAX_NOTES) break
  }
  return out
}

export function normalizeRequest(input, defaults = {}) {
  const source = isObject(input) ? input : {}
  const projectId = str(source.projectId, str(defaults.projectId, ''))
  if (projectId === '') throw new StoreError('missing_project', 'request.projectId is required')
  return {
    id: str(source.id, '') || newId('r'),
    projectId,
    collectionId: source.collectionId === null || source.collectionId === undefined || source.collectionId === ''
      ? null
      : String(source.collectionId),
    name: str(source.name, str(defaults.name, '未命名请求')).trim() || '未命名请求',
    method: normalizeMethod(source.method),
    url: str(source.url, ''),
    params: normalizeRows(source.params),
    headers: normalizeRows(source.headers),
    body: normalizeBody(source.body),
    auth: normalizeAuth(source.auth),
    variables: normalizeVariableRows(source.variables),
    assertions: normalizeAssertions(source.assertions),
    description: str(source.description, ''),
    purpose: str(source.purpose, ''),
    expectation: str(source.expectation, ''),
    key: str(source.key, '').trim().slice(0, 64),
    tags: normalizeTags(source.tags),
    status: ['active', 'draft', 'deprecated'].includes(source.status) ? source.status : 'active',
    notes: normalizeNotes(source.notes),
    lastVerifiedAt: str(source.lastVerifiedAt, ''),
    visibility: source.visibility === 'private' ? 'private' : 'shared',
    ownerSessionId: source.visibility === 'private' ? str(source.ownerSessionId, str(defaults.ownerSessionId, '')) : '',
    order: typeof source.order === 'number' ? source.order : (defaults.order || 0),
    createdAt: str(source.createdAt, nowIso()),
    updatedAt: nowIso(),
    rev: Number.isInteger(source.rev) && source.rev > 0 ? source.rev : 1,
  }
}

export function normalizeExtractor(input) {
  const item = isObject(input) ? input : {}
  const from = ['json', 'header', 'status', 'body'].includes(item.from)
    ? item.from
    : (str(item.path, '') !== '' ? 'json' : 'status')
  return {
    variable: str(item.variable, '').trim(),
    from,
    path: str(item.path, ''),
    header: str(item.header, ''),
    regex: str(item.regex, ''),
    required: item.required !== false,
    defaultValue: item.defaultValue === undefined ? '' : String(item.defaultValue),
  }
}

export function normalizeFlowStep(input) {
  const step = isObject(input) ? input : {}
  return {
    id: str(step.id, '') || newId('s'),
    requestId: step.requestId === null || step.requestId === undefined || step.requestId === ''
      ? null
      : String(step.requestId),
    name: str(step.name, ''),
    enabled: step.enabled !== false,
    delayMs: Math.min(Math.max(Number(step.delayMs) || 0, 0), 10000),
    timeoutMs: Number(step.timeoutMs) > 0 ? Math.min(Math.max(Number(step.timeoutMs), 1000), 120000) : null,
    followRedirects: step.followRedirects === false ? false : (step.followRedirects === true ? true : null),
    verifyTls: step.verifyTls === false ? false : (step.verifyTls === true ? true : null),
    allowPrivateNetwork: step.allowPrivateNetwork === true ? true : (step.allowPrivateNetwork === false ? false : null),
    retries: Math.min(Math.max(Number(step.retries) || 0, 0), 5),
    retryDelayMs: Math.min(Math.max(Number(step.retryDelayMs) || 0, 0), 10000),
    caseId: step.caseId === null || step.caseId === undefined || step.caseId === ''
      ? null
      : String(step.caseId),
    variables: normalizeVariableRows(step.variables),
    assertions: normalizeAssertions(step.assertions),
    extract: (Array.isArray(step.extract) ? step.extract : [])
      .map(normalizeExtractor)
      .filter((item) => item.variable !== ''),
  }
}

export function normalizeFlow(input, defaults = {}) {
  const source = isObject(input) ? input : {}
  const projectId = str(source.projectId, str(defaults.projectId, ''))
  if (projectId === '') throw new StoreError('missing_project', 'flow.projectId is required')
  const steps = (Array.isArray(source.steps) ? source.steps : []).slice(0, 100).map((step) => normalizeFlowStep(step))
  const seen = new Set()
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    if (!seen.has(step.id)) {
      seen.add(step.id)
      continue
    }
    let candidate = step.id + '#' + index
    let suffix = 1
    while (seen.has(candidate)) candidate = step.id + '#' + index + '-' + suffix++
    step.id = candidate
    seen.add(candidate)
  }
  return {
    id: str(source.id, '') || newId('f'),
    projectId,
    name: str(source.name, str(defaults.name, '未命名流程')).trim() || '未命名流程',
    description: str(source.description, ''),
    stopOnFailure: source.stopOnFailure !== false,
    steps,
    createdAt: str(source.createdAt, nowIso()),
    updatedAt: nowIso(),
    rev: Number.isInteger(source.rev) && source.rev > 0 ? source.rev : 1,
  }
}

const MAX_CASE_ROWS = 50
const MAX_ROW_VARIABLES = 30

export function normalizeCaseRows(input) {
  const list = Array.isArray(input) ? input : []
  const out = []
  const seen = new Set()
  for (let index = 0; index < list.length && out.length < MAX_CASE_ROWS; index += 1) {
    const row = isObject(list[index]) ? list[index] : null
    if (row === null) continue
    const name = str(row.name, '').trim().slice(0, 80)
    const variables = normalizeVariableRows(row.variables).slice(0, MAX_ROW_VARIABLES)
    if (name === '' && variables.length === 0) continue
    let id = str(row.id, '').trim()
    if (id === '' || seen.has(id)) id = newId('row')
    while (seen.has(id)) id = newId('row')
    seen.add(id)
    out.push({ id, name, variables })
  }
  return out
}

export function normalizeCase(input, defaults = {}) {
  const source = isObject(input) ? input : {}
  const projectId = str(source.projectId, str(defaults.projectId, ''))
  if (projectId === '') throw new StoreError('missing_project', 'case.projectId is required')
  return {
    id: str(source.id, '') || newId('c'),
    projectId,
    key: str(source.key, '').trim().slice(0, 64),
    name: str(source.name, str(defaults.name, '未命名用例')).trim() || '未命名用例',
    requestId: source.requestId === null || source.requestId === undefined || source.requestId === ''
      ? null
      : String(source.requestId),
    tags: normalizeTags(source.tags),
    status: ['active', 'draft', 'deprecated'].includes(source.status) ? source.status : 'active',
    assertions: normalizeAssertions(source.assertions),
    extract: (Array.isArray(source.extract) ? source.extract : [])
      .map(normalizeExtractor)
      .filter((item) => item.variable !== ''),
    variables: normalizeVariableRows(source.variables),
    rows: normalizeCaseRows(source.rows),
    notes: normalizeNotes(source.notes),
    purpose: str(source.purpose, ''),
    expectation: str(source.expectation, ''),
    description: str(source.description, ''),
    lastVerifiedAt: str(source.lastVerifiedAt, ''),
    sourceHistoryId: str(source.sourceHistoryId, ''),
    lastRun: isObject(source.lastRun) ? { ...source.lastRun } : null,
    createdAt: str(source.createdAt, nowIso()),
    updatedAt: nowIso(),
    rev: Number.isInteger(source.rev) && source.rev > 0 ? source.rev : 1,
  }
}

export function normalizeSuite(input, defaults = {}) {
  const source = isObject(input) ? input : {}
  const projectId = str(source.projectId, str(defaults.projectId, ''))
  if (projectId === '') throw new StoreError('missing_project', 'suite.projectId is required')
  const steps = (Array.isArray(source.steps) ? source.steps : []).slice(0, 100).map((step) => normalizeFlowStep(step))
  const seen = new Set()
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    if (!seen.has(step.id)) {
      seen.add(step.id)
      continue
    }
    let candidate = step.id + '#' + index
    let suffix = 1
    while (seen.has(candidate)) candidate = step.id + '#' + index + '-' + suffix++
    step.id = candidate
    seen.add(candidate)
  }
  return {
    id: str(source.id, '') || newId('su'),
    projectId,
    key: str(source.key, '').trim().slice(0, 64),
    name: str(source.name, str(defaults.name, '未命名套件')).trim() || '未命名套件',
    description: str(source.description, ''),
    tags: normalizeTags(source.tags),
    status: ['active', 'draft', 'deprecated'].includes(source.status) ? source.status : 'active',
    variables: normalizeVariableRows(source.variables),
    notes: normalizeNotes(source.notes),
    stopOnFailure: source.stopOnFailure !== false,
    steps,
    lastVerifiedAt: str(source.lastVerifiedAt, ''),
    baselineRunId: str(source.baselineRunId, ''),
    lastRun: isObject(source.lastRun) ? { ...source.lastRun } : null,
    createdAt: str(source.createdAt, nowIso()),
    updatedAt: nowIso(),
    rev: Number.isInteger(source.rev) && source.rev > 0 ? source.rev : 1,
  }
}

function normalizeRunStep(input, index) {
  const step = isObject(input) ? input : {}
  return {
    index: Number.isInteger(step.index) ? step.index : index,
    stepId: str(step.stepId, ''),
    requestId: step.requestId === null || step.requestId === undefined ? null : String(step.requestId),
    caseId: step.caseId === null || step.caseId === undefined || step.caseId === '' ? null : String(step.caseId),
    rowId: str(step.rowId, ''),
    rowName: str(step.rowName, ''),
    name: str(step.name, ''),
    method: normalizeMethod(step.method || step.request?.method),
    url: str(step.url, str(step.request?.url, '')),
    skipped: step.skipped === true,
    notRun: step.notRun === true,
    cancelled: step.cancelled === true,
    queued: step.queued === true,
    phase: str(step.phase, ''),
    reason: str(step.reason, ''),
    ok: step.ok === true,
    status: typeof step.status === 'number' ? step.status : null,
    ms: typeof step.ms === 'number' ? step.ms : 0,
    attempts: Number.isInteger(step.attempts) && step.attempts > 0 ? step.attempts : 1,
    size: typeof step.size === 'number' ? step.size : 0,
    assertions: isObject(step.assertions) ? step.assertions : { passed: 0, total: 0, results: [] },
    extract: isObject(step.extract) ? step.extract : {},
    error: step.error === undefined ? null : step.error,
    warnings: Array.isArray(step.warnings) ? step.warnings.slice(0, 20) : [],
    request: isObject(step.request) ? step.request : null,
    response: isObject(step.response) ? step.response : null,
    startedAt: str(step.startedAt, ''),
    finishedAt: str(step.finishedAt, ''),
  }
}

export function normalizeRun(input) {
  const run = isObject(input) ? input : {}
  return {
    id: str(run.id, '') || newId('run'),
    targetKind: ['flow', 'suite', 'case'].includes(run.targetKind) ? run.targetKind : 'flow',
    flowId: str(run.flowId, ''),
    flowName: str(run.flowName, ''),
    suiteId: str(run.suiteId, ''),
    suiteName: str(run.suiteName, ''),
    suiteSelection: ['', 'all', 'failed', 'tag', 'case'].includes(run.suiteSelection) ? run.suiteSelection : '',
    projectId: str(run.projectId, ''),
    status: ['passed', 'failed', 'cancelled', 'running', 'interrupted'].includes(run.status) ? run.status : 'failed',
    source: ['panel', 'agent', 'mcp', 'import'].includes(run.source) ? run.source : 'panel',
    sessionId: str(run.sessionId, ''),
    environmentId: run.environmentId === null || run.environmentId === undefined ? null : String(run.environmentId),
    environmentName: str(run.environmentName, ''),
    stopOnFailure: run.stopOnFailure !== false,
    variables: isObject(run.variables) ? { ...run.variables } : {},
    startedAt: str(run.startedAt, nowIso()),
    finishedAt: str(run.finishedAt, str(run.startedAt, nowIso())),
    ms: typeof run.ms === 'number' ? run.ms : 0,
    steps: (Array.isArray(run.steps) ? run.steps : []).slice(0, 500).map(normalizeRunStep),
    error: run.error === undefined ? null : run.error,
  }
}

export function newRequest(store, input) {
  const request = normalizeRequest(input)
  request.name = uniqueName(store, request.projectId, request.name)
  store.requests.push(request)
  return request
}

export function findRequest(store, id) {
  return store.requests.find((request) => request.id === id) || null
}

export function findFlow(store, id) {
  return (store.flows || []).find((flow) => flow.id === id) || null
}

export function findFlowRun(store, id) {
  return (store.flowRuns || []).find((run) => run.id === id) || null
}

export function findCase(store, id) {
  return (store.cases || []).find((item) => item.id === id) || null
}

export function findSuite(store, id) {
  return (store.suites || []).find((item) => item.id === id) || null
}

export function findCollection(store, id) {
  return store.collections.find((collection) => collection.id === id) || null
}

export function findEnvironment(store, id) {
  return store.environments.find((environment) => environment.id === id) || null
}

export function publicEnvironment(environment) {
  if (!isObject(environment)) return environment
  const variables = Array.isArray(environment.variables)
    ? environment.variables.map((variable) => {
        if (!isObject(variable)) return variable
        if (variable.secret === true) {
          return { ...variable, value: '', masked: true }
        }
        return { ...variable }
      })
    : []
  return { ...environment, variables }
}

export function requestStats(store, requestId) {
  const entries = (store.history || [])
    .filter((entry) => entry.requestId === requestId)
    .map((entry) => ({ ok: entry.ok === true, status: entry.status, ms: entry.ms, error: entry.error, createdAt: entry.createdAt }))
  for (const run of store.flowRuns || []) {
    for (const step of run.steps || []) {
      if (step.requestId !== requestId) continue
      if (step.notRun === true || step.skipped === true || step.status === null || step.status === undefined) continue
      entries.push({
        ok: step.ok === true,
        status: step.status,
        ms: step.ms,
        error: step.error && step.error.message ? step.error.message : null,
        createdAt: step.finishedAt || run.finishedAt || run.startedAt || '',
      })
    }
  }
  if (entries.length === 0) {
    return { runs: 0, passed: 0, failed: 0, lastStatus: null, lastMs: 0, p95Ms: 0, lastError: null, lastRunAt: '' }
  }
  const sorted = entries.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  const passed = entries.filter((entry) => entry.ok === true).length
  const durations = entries.map((entry) => Number(entry.ms) || 0).sort((a, b) => a - b)
  const p95 = durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] || 0
  const lastFailed = sorted.find((entry) => entry.ok !== true) || null
  return {
    runs: entries.length,
    passed,
    failed: entries.length - passed,
    lastStatus: sorted[0].status === undefined ? null : sorted[0].status,
    lastMs: Number(sorted[0].ms) || 0,
    p95Ms: p95,
    lastError: lastFailed && lastFailed.error ? lastFailed.error : null,
    lastRunAt: str(sorted[0].createdAt, ''),
  }
}

export function sensitiveHeadersFor(store, projectId) {
  if (!store || !Array.isArray(store.projects) || typeof projectId !== 'string') return []
  const project = store.projects.find((item) => item.id === projectId)
  const list = project && project.settings && Array.isArray(project.settings.sensitiveHeaders)
    ? project.settings.sensitiveHeaders
    : []
  return list
}

function publicVariables(rows) {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => {
    if (!isObject(row)) return row
    return row.secret === true ? { ...row, value: '', masked: true } : { ...row }
  })
}

function publicParams(rows, extraSensitive = []) {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => {
    if (!isObject(row)) return row
    const value = str(row.value, '')
    if (value === '' || !isSensitiveName(row.key, extraSensitive)) return { ...row }
    const redacted = redactHeaderValue(value)
    return redacted === value ? { ...row } : { ...row, value: redacted, masked: true }
  })
}

export function publicRequest(request, store = null) {
  if (!isObject(request)) return request
  const auth = isObject(request.auth) ? { ...request.auth } : request.auth
  if (isObject(auth)) {
    if (auth.token) auth.token = '***'
    if (auth.password) auth.password = '***'
    if (auth.value) auth.value = '***'
  }
  const extraSensitive = store === null ? [] : sensitiveHeadersFor(store, request.projectId)
  const publicValue = {
    ...request,
    url: redactUrlTemplate(request.url, extraSensitive),
    auth,
    params: publicParams(request.params, extraSensitive),
    variables: publicVariables(request.variables),
    headers: redactHeaders(request.headers, extraSensitive),
  }
  if (store !== null) publicValue.stats = requestStats(store, request.id)
  return attachPublicAssertions(publicValue, request.assertions, extraSensitive)
}

function publicAssertion(assertion, extraSensitive) {
  if (!isObject(assertion)) return assertion
  const out = { ...assertion }
  if (assertionSensitive(out, extraSensitive)) {
    if (out.expected !== undefined) out.expected = '***'
    if (out.actual !== undefined) out.actual = '***'
  }
  return out
}

export function publicAssertions(value, extraSensitive) {
  if (Array.isArray(value)) return value.map((item) => publicAssertion(item, extraSensitive))
  if (!isObject(value)) return value
  const out = { ...value }
  if (Array.isArray(value.results)) {
    out.results = value.results.map((item) => publicAssertion(item, extraSensitive))
  }
  return out
}

// Public projections must not carry assertions: null. The output schema for
// assertion fields is an object, and an explicit null would fail the host's
// schema check just like an explicit undefined used to.
// assertionFailures is the failure-side twin of assertions: a legacy or
// imported store may still carry an explicit null, which the output schema
// does not accept. Drop it from every public projection too.
function dropNullAssertionFailures(out) {
  if (isObject(out) && Object.hasOwn(out, 'assertionFailures')
    && (out.assertionFailures === undefined || out.assertionFailures === null)) {
    delete out.assertionFailures
  }
  return out
}

function attachPublicAssertions(out, source, extraSensitive) {
  const assertions = publicAssertions(source, extraSensitive)
  if (assertions === undefined || assertions === null) delete out.assertions
  else out.assertions = assertions
  return dropNullAssertionFailures(out)
}

// Assertion failures produced by the engine carry only index/type/op/expected/
// actual, so the path or header that makes them sensitive lives on the request
// assertion with the same index. Correlate before masking, otherwise a failure
// would leak the expected value even though its definition was masked.
export function publicAssertionFailures(value, contexts = [], extraSensitive = []) {
  if (!Array.isArray(value)) return value
  const sources = (Array.isArray(contexts) ? contexts : []).filter((item) => isObject(item))
  return value.map((item) => {
    if (!isObject(item)) return item
    const source = sources.find((candidate) => Number.isInteger(item.index) && candidate.index === item.index)
    if (source !== undefined && assertionSensitive(source, extraSensitive)) {
      return {
        ...item,
        expected: item.expected === undefined ? item.expected : '***',
        actual: item.actual === undefined ? item.actual : '***',
      }
    }
    return publicAssertion(item, extraSensitive)
  })
}

// The panel and the agent read a request/case/suite/flow with expected values
// already masked. When that projection is written back unchanged, restore the
// stored value only when the assertion still targets the same path/header/type;
// a genuinely different assertion must not inherit the old secret.
export function restoreMaskedAssertions(incoming, existing, extraSensitive = []) {
  if (!Array.isArray(incoming)) return incoming
  const pool = Array.isArray(existing) ? existing : []
  const sameTarget = (left, right) => isObject(left) && isObject(right)
    && str(left.type, '') === str(right.type, '')
    && str(left.op, '') === str(right.op, '')
    && str(left.path, '') === str(right.path, '')
    && String(left.header || '').toLowerCase() === String(right.header || '').toLowerCase()
  // Assertion ids are the only reliable identity once duplicates exist. A
  // deleted row and a new row with the same target are different assertions;
  // matching by position or target would copy the removed secret into the new
  // row. Matching by id still requires the target to be unchanged, otherwise a
  // re-targeted row could inherit the old secret under a non-sensitive header.
  // Legacy stores (no ids at all) keep the old positional fallback.
  const positional = pool.length > 0 && pool.every((item) => str(item.id, '') === '')
    && incoming.length === pool.length
    && incoming.every((item, index) => sameTarget(item, pool[index]))
  return incoming.map((raw, index) => {
    if (!isObject(raw)) return raw
    const rawId = str(raw.id, '')
    let previous = rawId === '' ? undefined : pool.find((candidate) => isObject(candidate)
      && str(candidate.id, '') === rawId
      && sameTarget(candidate, raw))
    if (previous === undefined && positional) {
      const indexed = pool[index]
      if (sameTarget(indexed, raw)) previous = indexed
    }
    if (previous === undefined) return raw
    const out = { ...raw }
    for (const field of ['expected', 'actual']) {
      if (out[field] === '***' && previous[field] !== undefined) out[field] = previous[field]
    }
    return out
  })
}

export function findMaskedAssertion(assertions, extraSensitive = []) {
  if (!Array.isArray(assertions)) return -1
  // Any unresolved *** on a row that already has an identity (including a
  // re-targeted row whose id no longer matches its old target) is ambiguous;
  // fail closed instead of storing the mask as a literal value.
  return assertions.findIndex((item) => isObject(item)
    && (assertionSensitive(item, extraSensitive) || str(item.id, '') !== '')
    && (item.expected === '***' || item.actual === '***'))
}

function publicHistoryError(error, extraSensitive, ...contexts) {
  if (!isObject(error)) return error
  const mask = (item) => {
    if (!isObject(item)) return item
    const source = contexts
      .flatMap((list) => (Array.isArray(list) ? list : []))
      .find((candidate) => Number.isInteger(item.index) && candidate && candidate.index === item.index)
    if (source && assertionSensitive(source, extraSensitive)) {
      return { ...item, expected: item.expected === undefined ? item.expected : '***', actual: item.actual === undefined ? item.actual : '***' }
    }
    return publicAssertion(item, extraSensitive)
  }
  const out = dropNullAssertionFailures({ ...error })
  if (Array.isArray(out.failedAssertions)) {
    out.failedAssertions = out.failedAssertions.map(mask)
  }
  if (isObject(out.details)) {
    out.details = dropNullAssertionFailures({ ...out.details })
    if (Array.isArray(out.details.failedAssertions)) {
      out.details.failedAssertions = out.details.failedAssertions.map(mask)
    }
  }
  return out
}

function redactRedirects(redirects, extraSensitive = []) {
  if (!Array.isArray(redirects)) return redirects
  return redirects.map((item) => {
    if (!isObject(item)) return item
    const out = { ...item }
    if (typeof out.from === 'string') out.from = redactUrl(out.from, extraSensitive)
    if (typeof out.to === 'string') out.to = redactUrl(out.to, extraSensitive)
    if (typeof out.url === 'string') out.url = redactUrl(out.url, extraSensitive)
    return out
  })
}

export function publicHistory(entry, store = null) {
  if (!isObject(entry)) return entry
  const extraSensitive = store === null ? [] : sensitiveHeadersFor(store, entry.projectId)
  const request = isObject(entry.request)
    ? {
        ...entry.request,
        url: redactUrlTemplate(entry.request.url, extraSensitive),
        params: publicParams(entry.request.params, extraSensitive),
        variables: publicVariables(entry.request.variables),
        headers: redactHeaders(entry.request.headers, extraSensitive),
        auth: isObject(entry.request.auth)
          ? {
              ...entry.request.auth,
              token: entry.request.auth.token ? '***' : '',
              password: entry.request.auth.password ? '***' : '',
              value: entry.request.auth.value ? '***' : '',
            }
          : entry.request.auth,
      }
    : entry.request
  if (isObject(request)) attachPublicAssertions(request, entry.request.assertions, extraSensitive)
  const response = isObject(entry.response)
    ? {
        ...entry.response,
        headers: redactResponseHeaders(entry.response.headers, extraSensitive),
        redirects: redactRedirects(entry.response.redirects, extraSensitive),
      }
    : entry.response
  // environment/variables/secretKeys/masked are provenance, not secrets: the
  // values are non-secret by construction and the secret names are only labels.
  // Legacy rows have no masked flag; infer the badge from the same conservative
  // template scan replay/promote use, so the UI agrees with their 409 behavior.
  const masked = entry.masked === true
    || (entry.masked === undefined && JSON.stringify(entry.request || {}).includes('***'))
  return attachPublicAssertions({
    ...entry,
    url: redactUrlTemplate(entry.url, extraSensitive),
    request,
    response,
    error: publicHistoryError(
      entry.error,
      extraSensitive,
      isObject(entry.assertions) ? entry.assertions.results : [],
      isObject(entry.request) ? entry.request.assertions : [],
    ),
    masked,
  }, entry.assertions, extraSensitive)
}

export function publicFlow(flow, store = null) {
  if (!isObject(flow)) return flow
  const extraSensitive = store !== null && flow.projectId ? sensitiveHeadersFor(store, flow.projectId) : []
  return dropNullAssertionFailures({
    ...flow,
    steps: (Array.isArray(flow.steps) ? flow.steps : []).map((step) => attachPublicAssertions({
      ...step,
      variables: Array.isArray(step.variables)
        ? step.variables.map((variable) => (isObject(variable) && variable.secret === true
            ? { ...variable, value: '***', masked: true }
            : { ...variable }))
        : [],
      extract: Array.isArray(step.extract) ? step.extract.map((item) => ({ ...item })) : [],
    }, step.assertions, extraSensitive)),
  })
}

export function publicRunSummary(run) {
  if (!isObject(run)) return run
  const steps = Array.isArray(run.steps) ? run.steps : []
  const disabled = steps.filter((step) => step.skipped === true && step.reason === 'disabled')
  const skipped = steps.filter((step) => step.skipped === true && step.reason !== 'disabled')
  const executed = steps.filter((step) => step.queued !== true && step.skipped !== true && step.notRun !== true && step.cancelled !== true)
  return {
    id: run.id,
    targetKind: run.targetKind || 'flow',
    flowId: run.flowId,
    flowName: run.flowName,
    suiteId: run.suiteId || '',
    suiteName: run.suiteName || '',
    suiteSelection: run.suiteSelection || '',
    projectId: run.projectId,
    status: run.status,
    source: run.source,
    sessionId: run.sessionId,
    environmentId: run.environmentId,
    environmentName: run.environmentName,
    stopOnFailure: run.stopOnFailure,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    ms: run.ms,
    stepCount: steps.length - disabled.length,
    disabledSteps: disabled.length,
    queuedSteps: steps.filter((step) => step.queued === true).length,
    executedSteps: executed.length,
    passedSteps: executed.filter((step) => step.ok === true).length,
    failedSteps: executed.filter((step) => step.ok !== true).length,
    skippedSteps: skipped.length,
    notRunSteps: steps.filter((step) => step.notRun === true).length,
    cancelledSteps: steps.filter((step) => step.cancelled === true).length,
    error: run.error === null || run.error === undefined ? null : run.error,
  }
}

function redactExtract(extract) {
  if (Array.isArray(extract)) {
    return extract.map((item) => {
      if (!isObject(item)) return item
      if (isSensitiveName(item.variable)) return { ...item, value: '***', masked: true }
      return { ...item }
    })
  }
  if (!isObject(extract)) return extract
  const out = {}
  for (const [name, value] of Object.entries(extract)) {
    if (isSensitiveName(name)) {
      out[name] = isObject(value) ? { ...value, value: '***', masked: true } : '***'
      continue
    }
    out[name] = isObject(value) ? { ...value } : value
  }
  return out
}

function publicRunRequest(request, extraSensitive) {
  if (!isObject(request)) return request
  const out = {
    ...request,
    url: redactUrlTemplate(request.url, extraSensitive),
    params: publicParams(request.params, extraSensitive),
    variables: publicVariables(request.variables),
    headers: redactHeaders(request.headers, extraSensitive),
  }
  return attachPublicAssertions(out, request.assertions, extraSensitive)
}

export function publicRun(run, store = null) {
  if (!isObject(run)) return run
  const extraSensitive = store !== null && run.projectId ? sensitiveHeadersFor(store, run.projectId) : []
  return dropNullAssertionFailures({
    ...run,
    variables: redactVariables(run.variables),
    steps: (Array.isArray(run.steps) ? run.steps : []).map((step) => {
      const out = {
        ...step,
        url: redactUrlTemplate(step.url, extraSensitive),
        extract: redactExtract(step.extract),
        request: publicRunRequest(step.request, extraSensitive),
        response: isObject(step.response)
          ? {
              ...step.response,
              headers: redactResponseHeaders(step.response.headers, extraSensitive),
              redirects: redactRedirects(step.response.redirects, extraSensitive),
            }
          : step.response,
      }
      return attachPublicAssertions(out, step.assertions, extraSensitive)
    }),
  })
}

export function publicCase(item, store = null) {
  if (!isObject(item)) return item
  const extraSensitive = store !== null && item.projectId ? sensitiveHeadersFor(store, item.projectId) : []
  return attachPublicAssertions({
    ...item,
    variables: Array.isArray(item.variables)
      ? item.variables.map((variable) => (isObject(variable) && variable.secret === true
          ? { ...variable, value: '***', masked: true }
          : { ...variable }))
      : [],
    extract: Array.isArray(item.extract) ? item.extract.map((row) => ({ ...row })) : [],
    rows: (Array.isArray(item.rows) ? item.rows : []).map((row) => ({
      ...row,
      variables: (Array.isArray(row.variables) ? row.variables : []).map((variable) => (isObject(variable) && variable.secret === true
        ? { ...variable, value: '***', masked: true }
        : { ...variable })),
    })),
    notes: Array.isArray(item.notes) ? item.notes.map((row) => ({ ...row })) : [],
  }, item.assertions, extraSensitive)
}

export function publicSuite(item, store = null) {
  if (!isObject(item)) return item
  const extraSensitive = store !== null && item.projectId ? sensitiveHeadersFor(store, item.projectId) : []
  return dropNullAssertionFailures({
    ...item,
    variables: Array.isArray(item.variables)
      ? item.variables.map((variable) => (isObject(variable) && variable.secret === true
          ? { ...variable, value: '***', masked: true }
          : { ...variable }))
      : [],
    steps: (Array.isArray(item.steps) ? item.steps : []).map((step) => attachPublicAssertions({
      ...step,
      variables: Array.isArray(step.variables)
        ? step.variables.map((variable) => (isObject(variable) && variable.secret === true
            ? { ...variable, value: '***', masked: true }
            : { ...variable }))
        : [],
      extract: Array.isArray(step.extract) ? step.extract.map((row) => ({ ...row })) : [],
    }, step.assertions, extraSensitive)),
    notes: Array.isArray(item.notes) ? item.notes.map((row) => ({ ...row })) : [],
  })
}

export function publicStore(store) {
  return {
    schemaVersion: store.schemaVersion,
    revision: store.revision,
    updatedAt: store.updatedAt,
    projects: store.projects.map((project) => ({ ...project })),
    collections: store.collections.map((collection) => ({ ...collection })),
    requests: store.requests.map((request) => publicRequest(request, store)),
    environments: store.environments.map(publicEnvironment),
    history: store.history.map((entry) => publicHistory(entry, store)),
    flows: (store.flows || []).map((flow) => publicFlow(flow, store)),
    cases: (store.cases || []).map((item) => publicCase(item, store)),
    suites: (store.suites || []).map((item) => publicSuite(item, store)),
    flowRuns: (store.flowRuns || []).map(publicRunSummary),
    settings: {
      historyLimit: store.settings.historyLimit,
      responseSampleBytes: store.settings.responseSampleBytes,
      activeEnvironmentByProject: { ...store.settings.activeEnvironmentByProject },
    },
  }
}

export function normalizeProjectSettings(input) {
  const settings = isObject(input) ? input : {}
  const capture = Number(settings.captureBodyBytes)
  const retention = isObject(settings.retention) ? settings.retention : {}
  const historyDays = Number(retention.historyDays)
  const maxHistory = Number(retention.maxHistory)
  const sensitiveHeaders = (Array.isArray(settings.sensitiveHeaders) ? settings.sensitiveHeaders : [])
    .map((item) => String(item).trim().toLowerCase())
    .filter((item) => item !== '')
    .slice(0, 32)
  return {
    captureBodyBytes: Number.isFinite(capture) ? Math.min(Math.max(Math.trunc(capture), 0), 65536) : RESPONSE_SAMPLE_BYTES,
    sensitiveHeaders,
    retention: {
      historyDays: Number.isFinite(historyDays) ? Math.min(Math.max(Math.trunc(historyDays), 0), 3650) : 0,
      maxHistory: Number.isFinite(maxHistory) ? Math.min(Math.max(Math.trunc(maxHistory), 50), 1000) : HISTORY_LIMIT,
    },
  }
}

function normalizeProject(input) {
  const source = isObject(input) ? input : {}
  return {
    id: str(source.id, '') || newId('p'),
    key: typeof source.key === 'string' ? source.key : null,
    path: typeof source.path === 'string' ? source.path : null,
    name: str(source.name, '未命名项目'),
    alias: typeof source.alias === 'string' && source.alias !== '' ? source.alias : null,
    kind: ['workspace', 'imported', 'manual'].includes(source.kind)
      ? source.kind
      : (source.alias === 'legacy-v1' ? 'imported' : 'workspace'),
    status: ['active', 'unbound', 'missing', 'conflict'].includes(source.status)
      ? source.status
      : (source.alias === 'legacy-v1' ? 'unbound' : 'active'),
    createdAt: str(source.createdAt, nowIso()),
    lastSeenAt: str(source.lastSeenAt, str(source.createdAt, nowIso())),
    settings: normalizeProjectSettings(source.settings),
    rev: 1,
  }
}

function projectAssetCount(store, projectId) {
  return store.requests.filter((item) => item.projectId === projectId).length
    + store.flows.filter((item) => item.projectId === projectId).length * 2
    + (store.cases || []).filter((item) => item.projectId === projectId).length * 2
    + (store.suites || []).filter((item) => item.projectId === projectId).length * 3
    + store.history.filter((item) => item.projectId === projectId).length
}

function markProjectConflicts(store) {
  const groups = new Map()
  for (const project of store.projects) {
    if (typeof project.key !== 'string' || project.key === '') continue
    const list = groups.get(project.key) || []
    list.push(project)
    groups.set(project.key, list)
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue
    list.sort((a, b) => (
      projectAssetCount(store, b.id) - projectAssetCount(store, a.id)
      || String(a.createdAt).localeCompare(String(b.createdAt))
    ))
    if (list[0].status === 'unbound') list[0].status = 'active'
    for (const project of list.slice(1)) project.status = 'conflict'
  }
}

function normalizeHistoryResponse(input) {
  if (!isObject(input)) return null
  const bodyBytes = Number(input.bodyBytes)
  return {
    ...input,
    bodySha256: str(input.bodySha256, ''),
    bodyBytes: Number.isFinite(bodyBytes) ? Math.max(0, Math.trunc(bodyBytes)) : null,
    bodyTruncated: input.bodyTruncated === true,
    contentType: str(input.contentType, ''),
  }
}

// Stores written before 0.14.13 have no assertion ids. Normalization mints
// random ids, but they must be written back before the next load or every read
// (and every CLI export) would mint a different set.
function hasUnidentifiedAssertionRow(list) {
  return (Array.isArray(list) ? list : [])
    .some((item) => isObject(item) && str(item.id, '') === '')
}

function hasUnidentifiedStepAssertions(steps) {
  return (Array.isArray(steps) ? steps : [])
    .some((step) => isObject(step) && hasUnidentifiedAssertionRow(step.assertions))
}

// Only editable assets need migration. History and run snapshots are immutable
// evidence whose older rows can keep assertion copies without ids; scanning
// them would rewrite the store on every read and never become clean.
function hasUnidentifiedAssertions(store) {
  if (!isObject(store)) return false
  const rows = [...(Array.isArray(store.requests) ? store.requests : []),
    ...(Array.isArray(store.cases) ? store.cases : [])]
  if (rows.some((item) => isObject(item) && hasUnidentifiedAssertionRow(item.assertions))) return true
  return [...(Array.isArray(store.flows) ? store.flows : []),
    ...(Array.isArray(store.suites) ? store.suites : [])]
    .some((item) => isObject(item) && hasUnidentifiedStepAssertions(item.steps))
}

function normalizeStore(input) {
  const source = isObject(input) ? input : {}
  const store = emptyStore()
  store.revision = Number.isInteger(source.revision) ? source.revision : 0
  store.updatedAt = str(source.updatedAt, nowIso())
  store.projects = (Array.isArray(source.projects) ? source.projects : []).map(normalizeProject)
  store.collections = (Array.isArray(source.collections) ? source.collections : []).map((item) => ({
    id: str(item?.id, '') || newId('c'),
    projectId: str(item?.projectId, ''),
    name: str(item?.name, '未命名集合'),
    description: str(item?.description, ''),
    order: typeof item?.order === 'number' ? item.order : 0,
    createdAt: str(item?.createdAt, nowIso()),
    updatedAt: str(item?.updatedAt, str(item?.createdAt, nowIso())),
    rev: 1,
  }))
  store.requests = (Array.isArray(source.requests) ? source.requests : [])
    .filter((item) => isObject(item) && typeof item.projectId === 'string' && item.projectId !== '')
    .map((item) => normalizeRequest(item))
  store.environments = (Array.isArray(source.environments) ? source.environments : []).map((item) => ({
    id: str(item?.id, '') || newId('e'),
    projectId: item?.projectId === null || item?.projectId === undefined || item?.projectId === ''
      ? null
      : String(item.projectId),
    name: str(item?.name, '未命名环境'),
    variables: normalizeVariableRows(item?.variables),
    order: typeof item?.order === 'number' ? item.order : 0,
    createdAt: str(item?.createdAt, nowIso()),
    updatedAt: str(item?.updatedAt, str(item?.createdAt, nowIso())),
    rev: Number.isInteger(item?.rev) && item.rev > 0 ? item.rev : 1,
  }))
  store.history = (Array.isArray(source.history) ? source.history : [])
    .filter((item) => isObject(item) && typeof item.projectId === 'string')
    .map((item) => ({
      id: str(item.id, '') || newId('h'),
      projectId: str(item.projectId, ''),
      requestId: item.requestId === null || item.requestId === undefined ? null : String(item.requestId),
      callId: str(item.callId, ''),
      source: ['panel', 'agent', 'mcp', 'import'].includes(item.source) ? item.source : 'panel',
      sessionId: str(item.sessionId, ''),
      tool: str(item.tool, '').slice(0, 64),
      runId: str(item.runId, ''),
      parentHistoryId: str(item.parentHistoryId, ''),
      idempotencyKey: str(item.idempotencyKey, '').slice(0, 128),
      requestFingerprint: str(item.requestFingerprint, ''),
      createdAt: str(item.createdAt, nowIso()),
      method: normalizeMethod(item.method || item.request?.method),
      url: str(item.url, str(item.request?.url, '')),
      status: typeof item.status === 'number' ? item.status : null,
      ms: typeof item.ms === 'number' ? item.ms : 0,
      size: typeof item.size === 'number' ? item.size : 0,
      ok: item.ok === true,
      verdict: ['passed', 'failed'].includes(item.verdict) ? item.verdict : (item.ok === true ? 'passed' : 'failed'),
      expectedHttpFailure: item.expectedHttpFailure === true,
      error: item.error === undefined ? null : item.error,
      request: isObject(item.request) ? normalizeRequest({ ...item.request, projectId: item.projectId }) : null,
      response: normalizeHistoryResponse(item.response),
      timings: isObject(item.timings) ? { ...item.timings } : null,
      captureBytes: Number.isInteger(item.captureBytes) ? item.captureBytes : 0,
      assertions: isObject(item.assertions) ? item.assertions : { passed: 0, total: 0, results: [] },
      environment: isObject(item.environment) && str(item.environment.id, '') !== ''
        ? {
            id: str(item.environment.id, ''),
            name: str(item.environment.name, ''),
            rev: Number.isInteger(item.environment.rev) ? item.environment.rev : null,
          }
        : null,
      variables: isObject(item.variables) ? { ...item.variables } : {},
      secretKeys: Array.isArray(item.secretKeys) ? item.secretKeys.map(String).slice(0, 50) : [],
      // Keep undefined for pre-0.12.2 rows: both replay and promote use it
      // to run the conservative "template still looks masked" scan.
      masked: item.masked === true ? true : item.masked === false ? false : undefined,
    }))
  store.flows = (Array.isArray(source.flows) ? source.flows : [])
    .filter((item) => isObject(item) && typeof item.projectId === 'string' && item.projectId !== '')
    .map((item) => normalizeFlow(item))
  store.cases = (Array.isArray(source.cases) ? source.cases : [])
    .filter((item) => isObject(item) && typeof item.projectId === 'string' && item.projectId !== '')
    .map((item) => normalizeCase(item))
  store.suites = (Array.isArray(source.suites) ? source.suites : [])
    .filter((item) => isObject(item) && typeof item.projectId === 'string' && item.projectId !== '')
    .map((item) => normalizeSuite(item))
  store.flowRuns = (Array.isArray(source.flowRuns) ? source.flowRuns : [])
    .filter((item) => isObject(item) && typeof item.projectId === 'string' && item.projectId !== '')
    .map((item) => normalizeRun(item))
  markProjectConflicts(store)
  const settings = isObject(source.settings) ? source.settings : {}
  store.settings = {
    historyLimit: Number.isInteger(settings.historyLimit) ? settings.historyLimit : HISTORY_LIMIT,
    responseSampleBytes: Number.isInteger(settings.responseSampleBytes) ? settings.responseSampleBytes : RESPONSE_SAMPLE_BYTES,
    activeEnvironmentByProject: isObject(settings.activeEnvironmentByProject)
      ? { ...settings.activeEnvironmentByProject }
      : {},
    legacyActiveEnvironmentId: typeof settings.legacyActiveEnvironmentId === 'string'
      ? settings.legacyActiveEnvironmentId
      : null,
    migrate: isObject(settings.migrate) ? { ...settings.migrate } : null,
  }
  return store
}

function legacyHistoryRequest(item, projectId) {
  const request = isObject(item.request) ? item.request : {}
  const body = isObject(request.body) ? request.body : {}
  return normalizeRequest({
    projectId,
    name: str(request.name, 'v1 请求'),
    method: request.method,
    url: str(request.url, ''),
    params: request.params,
    headers: request.headers,
    body: {
      type: body.type || (str(request.bodyType, '') === 'raw' ? 'text' : 'none'),
      raw: str(body.raw, str(request.body, '')),
      urlencoded: body.urlencoded,
      formdata: body.formdata,
      binaryBase64: body.binaryBase64,
    },
    auth: request.auth,
    description: str(request.description, ''),
    createdAt: str(item.at, nowIso()),
  })
}

export function migrateLegacy(sourceFile = legacyStoreFile()) {
  if (!existsSync(sourceFile)) return { migrated: false, store: null }
  const rawText = readFileSync(sourceFile, 'utf8')
  const digest = createHash('sha256').update(rawText).digest('hex')
  const store = emptyStore()
  const legacyProject = normalizeProject({
    id: newId('p'),
    key: null,
    path: null,
    name: '发包台导入',
    alias: 'legacy-v1',
    createdAt: nowIso(),
  })
  store.projects.push(legacyProject)
  let parsed = null
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new StoreError('legacy_corrupt', 'legacy store is not valid JSON', 500)
  }
  if (!isObject(parsed)) throw new StoreError('legacy_corrupt', 'legacy store is not an object', 500)
  const collections = Array.isArray(parsed.collections) ? parsed.collections : []
  let collectionOrder = 0
  for (const collection of collections) {
    if (!isObject(collection)) continue
    const mapped = {
      id: newId('c'),
      projectId: legacyProject.id,
      name: str(collection.name, '导入集合'),
      description: str(collection.description, ''),
      order: collectionOrder,
      createdAt: str(collection.createdAt, nowIso()),
      updatedAt: nowIso(),
      rev: 1,
    }
    collectionOrder += 1
    store.collections.push(mapped)
    const requests = Array.isArray(collection.requests) ? collection.requests : []
    let requestOrder = 0
    for (const request of requests) {
      if (!isObject(request)) continue
      const normalized = normalizeRequest({
        projectId: legacyProject.id,
        collectionId: mapped.id,
        name: str(request.name, '导入请求'),
        method: request.method,
        url: str(request.url, ''),
        params: request.params,
        headers: request.headers,
        body: {
          type: isObject(request.body) ? request.body.type : 'none',
          raw: isObject(request.body) ? request.body.raw : str(request.body, ''),
          urlencoded: isObject(request.body) ? request.body.urlencoded : [],
          formdata: isObject(request.body) ? request.body.formdata : [],
          binaryBase64: isObject(request.body) ? request.body.binaryBase64 : '',
        },
        auth: request.auth,
        description: str(request.description, ''),
        order: requestOrder,
      })
      requestOrder += 1
      normalized.name = uniqueName(store, legacyProject.id, normalized.name)
      store.requests.push(normalized)
    }
  }
  const environments = Array.isArray(parsed.environments) ? parsed.environments : []
  let environmentOrder = 0
  for (const environment of environments) {
    if (!isObject(environment)) continue
    store.environments.push({
      id: newId('e'),
      projectId: null,
      name: str(environment.name, '导入环境'),
      variables: normalizeVariableRows(environment.variables),
      order: environmentOrder,
      createdAt: str(environment.createdAt, nowIso()),
      updatedAt: nowIso(),
      rev: 1,
    })
    environmentOrder += 1
  }
  const history = Array.isArray(parsed.history) ? parsed.history : []
  for (const item of history) {
    if (!isObject(item)) continue
    const response = isObject(item.response) ? item.response : null
    const requestTemplate = legacyHistoryRequest(item, legacyProject.id)
    store.history.push({
      id: newId('h'),
      projectId: legacyProject.id,
      requestId: null,
      source: 'panel',
      sessionId: '',
      createdAt: str(item.at, nowIso()),
      method: requestTemplate.method,
      url: requestTemplate.url,
      status: typeof response?.status === 'number' ? response.status : null,
      ms: typeof item.ms === 'number' ? item.ms : (typeof response?.ms === 'number' ? response.ms : 0),
      size: typeof response?.size === 'number' ? response.size : 0,
      ok: typeof response?.status === 'number' ? response.status < 400 : false,
      error: null,
      request: requestTemplate,
      response: response === null ? null : {
        status: typeof response.status === 'number' ? response.status : null,
        statusText: str(response.statusText, ''),
        headers: Array.isArray(response.headers) ? response.headers : [],
        bodyText: str(response.bodyText, str(response.body, '')).slice(0, RESPONSE_SAMPLE_BYTES),
        bodyBase64: '',
        contentType: str(response.contentType, ''),
        size: typeof response.size === 'number' ? response.size : 0,
        ms: typeof response.ms === 'number' ? response.ms : 0,
        truncated: str(response.bodyText, str(response.body, '')).length > RESPONSE_SAMPLE_BYTES,
      },
      assertions: { passed: 0, total: 0, results: [] },
    })
  }
  store.settings.migrate = { from: 'postman-desktop', at: nowIso(), sha256: digest }
  store.settings.legacyActiveEnvironmentId = typeof parsed.activeEnvironmentId === 'string'
    ? parsed.activeEnvironmentId
    : null
  return { migrated: true, store, digest, sourceFile }
}

const RUN_LIMIT_PER_FLOW = 20
const RUN_LIMIT_TOTAL = 120

function pruneRuns(store) {
  const byFlow = new Map()
  for (const run of store.flowRuns) {
    const list = byFlow.get(run.flowId) || []
    list.push(run)
    byFlow.set(run.flowId, list)
  }
  let keep = []
  for (const list of byFlow.values()) {
    list.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    keep.push(...list.slice(0, RUN_LIMIT_PER_FLOW))
  }
  if (keep.length > RUN_LIMIT_TOTAL) {
    keep.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
    keep = keep.slice(0, RUN_LIMIT_TOTAL)
  }
  keep.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
  store.flowRuns = keep
}

function pruneHistory(store) {
  const globalLimit = store.settings.historyLimit || HISTORY_LIMIT
  const now = Date.now()
  const byProject = new Map()
  for (const entry of store.history) {
    const list = byProject.get(entry.projectId) || []
    list.push(entry)
    byProject.set(entry.projectId, list)
  }
  const keep = []
  for (const [projectId, list] of byProject.entries()) {
    const project = store.projects.find((item) => item.id === projectId)
    const retention = project && project.settings && project.settings.retention
      ? project.settings.retention
      : { historyDays: 0, maxHistory: HISTORY_LIMIT }
    const maxHistory = Number.isFinite(Number(retention.maxHistory))
      ? Math.max(1, Math.trunc(Number(retention.maxHistory)))
      : HISTORY_LIMIT
    // A project setting is authoritative; the global value is only the
    // fallback for stores written before per-project retention existed.
    const limit = project && project.settings && project.settings.retention ? maxHistory : globalLimit
    const days = Number.isFinite(Number(retention.historyDays)) ? Math.max(0, Number(retention.historyDays)) : 0
    const cutoff = days > 0 ? now - days * 24 * 60 * 60 * 1000 : 0
    const fresh = cutoff === 0 ? list : list.filter((entry) => {
      const at = Date.parse(String(entry.createdAt || ''))
      return !Number.isFinite(at) || at >= cutoff
    })
    fresh.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    keep.push(...fresh.slice(0, limit))
  }
  keep.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
  store.history = keep
}

function readStoreFile(file) {
  const text = readFileSync(file, 'utf8')
  const parsed = JSON.parse(text)
  if (!isObject(parsed)) throw new Error('store root is not an object')
  const needsAssertionIds = hasUnidentifiedAssertions(parsed)
  if (parsed.schemaVersion === SCHEMA_VERSION) return { store: normalizeStore(parsed), needsAssertionIds }
  if (parsed.schemaVersion === 5) {
    try {
      copyFileSync(file, file + '.v5.bak')
    } catch {
      /* backup is best effort */
    }
    noteNotice({ code: 'migrated_v5', message: 'store 已升级到 schema v6（新增历史工具溯源与响应指纹）' })
    return { store: normalizeStore(parsed), needsAssertionIds }
  }
  if (parsed.schemaVersion === 4) {
    try {
      copyFileSync(file, file + '.v4.bak')
    } catch {
      /* backup is best effort */
    }
    noteNotice({ code: 'migrated_v4', message: 'store 已升级到 schema v6（新增用例、套件、接口记忆与历史溯源）' })
    return { store: normalizeStore(parsed), needsAssertionIds }
  }
  if (parsed.schemaVersion === 3) {
    try {
      copyFileSync(file, file + '.v3.bak')
    } catch {
      /* backup is best effort */
    }
    noteNotice({ code: 'migrated_v3', message: 'store 已升级到 schema v6（新增用例、套件、接口记忆与历史溯源）' })
    return { store: normalizeStore(parsed), needsAssertionIds }
  }
  if (parsed.schemaVersion === 2) {
    noteNotice({ code: 'migrated_v2', message: 'store 已升级到 schema v6（新增用例、套件、接口记忆与历史溯源）' })
    return { store: normalizeStore(parsed), needsAssertionIds }
  }
  if (parsed.version === 1 && parsed.schemaVersion === undefined) {
    throw new Error('v1 store at v2 path')
  }
  throw new Error('unsupported store schemaVersion: ' + String(parsed.schemaVersion))
}

function writeAtomicSync(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  const fd = openSync(tmp, 'w', 0o600)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  let commit = null
  try {
    if (beforeWriteRenameHook) beforeWriteRenameHook(file)
    commit = acquireCommitGuardSync()
    assertActiveLockOwned()
    renameSync(tmp, file)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      /* the temporary file may already be gone */
    }
    throw error
  } finally {
    releaseCommitGuard(commit)
  }
  try {
    chmodBestEffort(file)
  } catch {
    /* best effort */
  }
}

async function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  try {
    const handle = await fsp.open(tmp, 'w', 0o600)
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (beforeWriteRenameHook) beforeWriteRenameHook(file)
    // The commit guard serializes the ownership check and the rename with
    // stale takeover and release. Without it, another process could move the
    // lock after the check and this writer would still overwrite its revision.
    const commit = acquireCommitGuardSync()
    try {
      assertActiveLockOwned()
      renameSync(tmp, file)
      chmodBestEffort(file)
    } finally {
      releaseCommitGuard(commit)
    }
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      /* the temporary file may already be gone */
    }
    throw error
  }
}

function chmodBestEffort(file) {
  try {
    chmodSync(file, 0o600)
  } catch {
    /* Windows may ignore POSIX modes */
  }
}

let cache = null
let cacheFile = ''
let cacheMtime = 0
let loadAttempted = false
let lastLoadError = null
const listeners = new Set()
let writeChain = Promise.resolve()
let activeLock = null
let lockLstat = lstatSync
let lockRead = readFileSync
let beforeTakeoverHook = null
let beforeReleaseRenameHook = null
let beforeWriteRenameHook = null
let afterRestoreLinkHook = null
const LOCK_RETRY_MS = 50
const LOCK_TIMEOUT_MS = 5000
const LOCK_STALE_MS = 30000
const LOCK_HEARTBEAT_MS = 10000

// A takeover can move a lock aside while the owner is still writing. The
// final pre-rename check narrows that window: if another writer now owns the
// path, this process must not overwrite its revision.
function assertActiveLockOwned() {
  if (activeLock !== null && !ownsLock(activeLock.file, activeLock.token)) {
    throw new StoreError('store_busy', 'store 锁已被另一个进程接管，请重试', 409)
  }
}

function fileMtime(file) {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

function rememberCache(store) {
  cache = store
  cacheFile = storeFile()
  cacheMtime = fileMtime(cacheFile)
  loadAttempted = true
}

function cacheFresh(file, mtime) {
  if (cache === null || cacheFile !== file) return false
  if (mtime === 0) return cacheMtime === 0
  return mtime === cacheMtime
}

function lockFile() {
  return storeFile() + '.lock'
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// The desktop host and bin/run-suite.mjs are separate processes. The in-process
// writeChain below only serializes one of them, so every mutation also takes a
// small file lock and reloads the store after acquiring it. The lock carries a
// token so a process can only release its own lock; a crashed writer is
// recovered by the stale timeout instead of blocking the store forever.
// readable=false means the lock content could not be inspected at all (for
// example EACCES). Such a lock may still belong to a live writer, so it is
// never treated as stale; readable=true covers empty or invalid JSON left by a
// crashed writer, which can be recovered after the stale timeout.
function inspectLock(file) {
  try {
    return { parsed: JSON.parse(lockRead(file, 'utf8')), readable: true }
  } catch (error) {
    if (error instanceof SyntaxError) return { parsed: null, readable: true }
    return { parsed: null, readable: false }
  }
}

function readLock(file) {
  return inspectLock(file).parsed
}

function ownsLock(file, token) {
  const parsed = readLock(file)
  return parsed !== null && parsed.token === token
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return Boolean(error && error.code === 'EPERM')
  }
}

function lockSnapshot(file) {
  let stat = null
  try {
    stat = lockLstat(file)
  } catch {
    /* an unreadable lock has no trustworthy inode or age */
  }
  const inspected = inspectLock(file)
  const parsed = inspected.parsed
  const pid = Number(parsed && parsed.pid)
  const age = stat ? Date.now() - stat.mtimeMs : Number.POSITIVE_INFINITY
  const liveOwner = parsed !== null && Number.isInteger(pid) && pid > 0 && isProcessAlive(pid)
  const directory = Boolean(stat && stat.isDirectory())
  return {
    token: parsed && typeof parsed.token === 'string' ? parsed.token : null,
    ino: stat ? stat.ino : null,
    dev: stat ? stat.dev : null,
    stale: inspected.readable && !directory && !liveOwner && Number.isFinite(age) && age > LOCK_STALE_MS,
    removable: Boolean(stat) && !directory,
  }
}

// A release marker is written before an owner's lock is swept away. Restore
// checks it both before and after linkSync, so a delayed takeover restore can
// never put a finished writer's token back on the main path and block the store
// forever. Markers only appear in the rare moved-aside race and are tiny.
function releasedMarker(file, token) {
  return file + '.released.' + token
}

function markLockReleased(file, token) {
  if (!token) return
  try {
    writeFileSync(releasedMarker(file, token), token + '\n', { flag: 'wx', mode: 0o600 })
  } catch {
    /* best effort: the following sweep may still remove every artifact */
  }
}

function isLockReleased(file, token) {
  if (!token) return false
  try {
    return lstatSync(releasedMarker(file, token)).isFile()
  } catch {
    return false
  }
}

function restoreQuarantine(file, quarantine) {
  // Only ever link back to a free path. A rename fallback races with a new
  // owner creating the lock and could overwrite it; leaving the quarantine in
  // place is the fail-closed outcome and its owner's release will clean it.
  if (existsSync(file)) return
  const inspected = inspectLock(quarantine)
  const parsed = inspected.parsed
  const token = parsed && typeof parsed.token === 'string' ? parsed.token : ''
  // A replacement lock always carries a token. An unreadable or tokenless
  // quarantine is not safe to restore, and a released token must stay gone.
  if (!token || isLockReleased(file, token)) {
    try { unlinkSync(quarantine) } catch { /* already gone */ }
    return
  }
  let linked = null
  try {
    linkSync(quarantine, file)
    linked = lstatSync(file)
  } catch {
    return
  }
  if (afterRestoreLinkHook) afterRestoreLinkHook(file, quarantine)
  let current = null
  try { current = lstatSync(file) } catch { current = null }
  const sameInode = linked !== null && current !== null
    && String(linked.ino) === String(current.ino)
    && String(linked.dev) === String(current.dev)
  if (!sameInode) {
    // A replacement owner created a new lock after our link. Never unlink that
    // path; remove only the quarantine copy, whose owner can still release it.
    try { unlinkSync(quarantine) } catch { /* already gone */ }
    return
  }
  // Re-check after linking: release may have written the marker while linkSync
  // was in flight. If so, the restored path is a finished writer, not an owner.
  if (isLockReleased(file, token)) {
    try { unlinkSync(file) } catch { /* already gone */ }
  }
  try { unlinkSync(quarantine) } catch { /* already gone */ }
}

function sameLockSnapshot(snapshot, file) {
  let stat = null
  try {
    stat = lockLstat(file)
  } catch {
    return false
  }
  if (snapshot.ino !== null && stat.ino !== null && String(snapshot.ino) !== String(stat.ino)) return false
  if (snapshot.dev !== null && stat.dev !== null && String(snapshot.dev) !== String(stat.dev)) return false
  const inspected = inspectLock(file)
  const parsed = inspected.parsed
  if (!inspected.readable) return false
  if (snapshot.token !== null) return parsed !== null && parsed.token === snapshot.token
  // The snapshot had no usable token. Accept only the same unreadable-or-tokenless
  // state; an in-place write of a fresh live token must win and trigger restore.
  return parsed === null || typeof parsed.token !== 'string'
}

// A stale lock is moved atomically before it is inspected again. If another
// process replaced it between the snapshot and the rename, the moved file no
// longer matches and is put back; this process then waits instead of deleting
// a lock that another writer now owns.
function takeOverStaleLock(file, snapshot, options = {}) {
  if (!snapshot.removable) return false
  const commit = options.guard === false ? null : acquireCommitGuardSync()
  try {
    // Re-inspect immediately before the rename. Without this, a lock created by
    // another writer after our stale snapshot would be moved aside as if it were
    // the old stale lock, opening a window for a third writer to acquire.
    if (!sameLockSnapshot(snapshot, file)) return false
    const quarantine = file + '.stale.' + randomUUID()
    try {
      renameSync(file, quarantine)
    } catch {
      return false
    }
    if (!sameLockSnapshot(snapshot, quarantine)) {
      restoreQuarantine(file, quarantine)
      return false
    }
    try {
      unlinkSync(quarantine)
      return true
    } catch {
      restoreQuarantine(file, quarantine)
      return false
    }
  } finally {
    releaseCommitGuard(commit)
  }
}

async function acquireStoreLock(options = {}) {
  const file = lockFile()
  const token = randomUUID()
  const started = Date.now()
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
    ? options.timeoutMs
    : LOCK_TIMEOUT_MS
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }) + '\n')
      } finally {
        closeSync(fd)
      }
      return { file, token }
    } catch (error) {
      if (!error || (error.code !== 'EEXIST' && error.code !== 'EISDIR')) throw error
      const snapshot = lockSnapshot(file)
      if (snapshot.stale) {
        if (beforeTakeoverHook) await beforeTakeoverHook(file, snapshot, 'async')
        if (takeOverStaleLock(file, snapshot)) continue
      }
      if (Date.now() - started >= timeoutMs) {
        throw new StoreError('store_busy', 'store 正被另一个进程写入，请稍后重试', 409, { retryAfterMs: LOCK_RETRY_MS })
      }
      await sleep(LOCK_RETRY_MS)
    }
  }
}

function commitGuardFile() {
  return lockFile() + '.commit'
}

function releaseCommitGuard(guard) {
  if (!guard) return
  try {
    if (ownsLock(guard.file, guard.token)) unlinkSync(guard.file)
    else removeOwnLockArtifacts(guard.file, guard.token)
  } catch {
    /* best effort: a stale guard is recovered by the takeover path */
  }
}

// Commit guard: a second, very short-lived lock around the ownership check and
// the store rename. Every lock mutation that could move store.json.lock also
// takes this guard, so a live writer cannot be overtaken between the check and
// the commit; a crashed guard holder is recovered after the stale timeout.
function acquireCommitGuardSync() {
  const file = commitGuardFile()
  const token = randomUUID()
  const started = Date.now()
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token, kind: 'commit' }) + '\n')
      } finally {
        closeSync(fd)
      }
      return { file, token }
    } catch (error) {
      if (!error || (error.code !== 'EEXIST' && error.code !== 'EISDIR')) throw error
      const snapshot = lockSnapshot(file)
      if (snapshot.stale && takeOverStaleLock(file, snapshot, { guard: false })) continue
      if (Date.now() - started >= 2000) {
        throw new StoreError('store_busy', 'store 提交保护锁正被占用，请稍后重试', 409, { retryAfterMs: 10 })
      }
      sleepSync(10)
    }
  }
}

function touchStoreLock(lock) {
  if (!ownsLock(lock.file, lock.token)) return
  let fd = null
  try {
    fd = openSync(lock.file, 'r+')
    const current = readFileSync(fd, 'utf8')
    let currentLock = null
    try {
      currentLock = JSON.parse(current)
    } catch {
      currentLock = null
    }
    if (currentLock === null || currentLock.token !== lock.token) return
    const payload = Buffer.from(JSON.stringify({ pid: process.pid, at: Date.now(), token: lock.token }) + '\n', 'utf8')
    // readFileSync(fd) left the descriptor at EOF. Write at position 0 and
    // truncate afterwards; otherwise a same-length heartbeat keeps the old
    // bytes and a different-length one corrupts the JSON.
    writeSync(fd, payload, 0, payload.length, 0)
    ftruncateSync(fd, payload.length)
  } catch {
    /* a heartbeat write is best effort */
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        /* ignore */
      }
    }
  }
}

// A stale takeover may have moved this lock (and a later same-snapshot check
// may put it back) between release's ownership check and its rename. The token
// is unique to this writer, so after its work is finished it is safe to remove
// every artifact still carrying that token; otherwise a restored copy would
// look like a live owner forever and block the store.
function removeOwnLockArtifacts(file, token) {
  const dir = dirname(file)
  const prefix = basename(file) + '.'
  // A takeover restore can hard-link a quarantine copy back to the main path
  // after the first read. Repeat the whole path+directory sweep until it stops
  // finding our token, so a copy restored during the sweep is not left behind.
  for (let pass = 0; pass < 4; pass += 1) {
    let removed = false
    try {
      const parsed = readLock(file)
      if (parsed !== null && parsed.token === token) {
        unlinkSync(file)
        removed = true
      }
    } catch {
      /* best effort */
    }
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (!name.startsWith(prefix)) continue
      const candidate = join(dir, name)
      let parsed = null
      try {
        parsed = readLock(candidate)
      } catch {
        continue
      }
      if (parsed !== null && parsed.token === token) {
        try {
          unlinkSync(candidate)
          removed = true
        } catch {
          /* another owner may already have removed it */
        }
      }
    }
    if (!removed && pass > 0) break
  }
}

function releaseStoreLock(lock) {
  if (lock === null || lock === undefined) return
  if (!ownsLock(lock.file, lock.token)) {
    // A stale takeover may have moved this lock aside. Its owner is finished, so
    // leaving a copy behind would make a later restore look like a live writer.
    markLockReleased(lock.file, lock.token)
    removeOwnLockArtifacts(lock.file, lock.token)
    return
  }
  let commit = null
  try {
    commit = acquireCommitGuardSync()
  } catch {
    // Do not move a lock without the commit guard. Marking ourselves released
    // and sweeping our token is the fail-closed cleanup.
    markLockReleased(lock.file, lock.token)
    removeOwnLockArtifacts(lock.file, lock.token)
    return
  }
  try {
    if (beforeReleaseRenameHook) beforeReleaseRenameHook(lock.file, lock.token)
    const quarantine = lock.file + '.release.' + randomUUID()
    try {
      renameSync(lock.file, quarantine)
      const parsed = readLock(quarantine)
      if (parsed !== null && parsed.token === lock.token) {
        try {
          unlinkSync(quarantine)
        } catch {
          /* the sweep below removes a copy carrying this token */
        }
      } else {
        // We moved somebody else's lock. Mark ourselves released before putting
        // it back, so a delayed restore of our own token cannot resurrect it.
        markLockReleased(lock.file, lock.token)
        restoreQuarantine(lock.file, quarantine)
      }
    } catch {
      // The path was moved aside by a stale takeover before our rename. Record
      // the release so its restore refuses to link this finished token back.
      markLockReleased(lock.file, lock.token)
    }
    removeOwnLockArtifacts(lock.file, lock.token)
  } finally {
    releaseCommitGuard(commit)
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// loadStore() also migrates legacy assertion ids. That migration is a full
// document write, so it must take the same cross-process lock as mutate();
// otherwise a read path could replace a concurrent PATCH with its stale clone,
// or two exports could mint different ids. Read paths are synchronous, hence
// this blocking variant. A caller already holding the lock (mutate) must not
// acquire it again; loadStore() detects activeLock first.
function acquireStoreLockSync(options = {}) {
  const file = lockFile()
  const token = randomUUID()
  const started = Date.now()
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
    ? options.timeoutMs
    : LOCK_TIMEOUT_MS
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }) + '\n')
      } finally {
        closeSync(fd)
      }
      return { file, token }
    } catch (error) {
      if (!error || (error.code !== 'EEXIST' && error.code !== 'EISDIR')) throw error
      const snapshot = lockSnapshot(file)
      if (snapshot.stale && takeOverStaleLock(file, snapshot)) continue
      if (Date.now() - started >= timeoutMs) {
        throw new StoreError('store_busy', 'store 正被另一个进程写入，请稍后重试', 409, { retryAfterMs: LOCK_RETRY_MS })
      }
      sleepSync(LOCK_RETRY_MS)
    }
  }
}

// Serialize a synchronous load-path write with mutate(). A caller that already
// holds the process lock (mutate) must not lock again; the active token proves
// that the current process owns it.
function withStoreLockSync(work) {
  if (activeLock !== null) {
    if (!ownsLock(activeLock.file, activeLock.token)) {
      throw new StoreError('store_busy', 'store 锁已被另一个进程接管，请重试', 409)
    }
    return work()
  }
  const lock = acquireStoreLockSync()
  activeLock = lock
  try {
    return work()
  } finally {
    if (activeLock === lock) activeLock = null
    releaseStoreLock(lock)
  }
}

export function lastStoreError() {
  return lastLoadError
}

export function loadStore(options = {}) {
  const file = storeFile()
  const mtime = fileMtime(file)
  if (cache !== null && options.reload !== true && cacheFresh(file, mtime)) return cache
  loadAttempted = true
  lastLoadError = null
  if (existsSync(file)) {
    try {
      let { store: next, needsAssertionIds } = readStoreFile(file)
      if (needsAssertionIds) {
        next = withStoreLockSync(() => {
          // Another process may have migrated the store while we waited for the
          // lock. Re-read under the lock so this write cannot resurrect a stale
          // snapshot, then persist only when ids are still missing.
          const reread = readStoreFile(file)
          return reread.needsAssertionIds ? persistAssertionIds(file, reread.store) : reread.store
        })
      }
      rememberCache(next)
      return cache
    } catch (error) {
      if (error instanceof StoreError) {
        lastLoadError = String(error.message)
        throw error
      }
      lastLoadError = String(error && error.message ? error.message : error)
      const unsupported = /unsupported store schemaVersion/i.test(lastLoadError)
      const code = unsupported ? 'store_schema_unsupported' : 'store_unreadable'
      const message = unsupported
        ? 'store.json 的 schemaVersion 高于本插件支持的版本，请升级插件；原文件已保留'
        : 'store.json 无法读取，原文件已保留，请检查文件权限或内容'
      throw new StoreError(code, message, 503, { path: file, reason: lastLoadError })
    }
  }
  const legacy = legacyStoreFile()
  if (existsSync(legacy)) {
    try {
      return withStoreLockSync(() => {
        // Another process may have migrated while this one waited for the lock.
        if (existsSync(file)) {
          const existing = readStoreFile(file)
          const loaded = existing.needsAssertionIds ? persistAssertionIds(file, existing.store) : existing.store
          rememberCache(loaded)
          return cache
        }
        if (!existsSync(legacy)) {
          cache = emptyStore()
          cacheFile = file
          cacheMtime = 0
          return cache
        }
        const result = migrateLegacy(legacy)
        if (!result.migrated || result.store === null) {
          cache = emptyStore()
          cacheFile = file
          cacheMtime = 0
          return cache
        }
        const backup = storeFile() + '.v1.bak'
        try {
          mkdirSync(dirname(storeFile()), { recursive: true })
          copyFileSync(legacy, backup)
        } catch {
          noteNotice({ code: 'legacy_backup_failed', message: '无法备份 v1 store' })
        }
        // Persist under the same lock, then cache only after the write succeeds.
        // A failed migration must surface as 503 instead of an empty store that
        // a later mutation could overwrite.
        persistAssertionIds(file, result.store)
        rememberCache(result.store)
        noteNotice({ code: 'migrated_v1', message: '已从发包台 v1 导入数据' })
        return cache
      })
    } catch (error) {
      if (error instanceof StoreError) {
        lastLoadError = String(error.message)
        throw error
      }
      lastLoadError = String(error && error.message ? error.message : error)
      throw new StoreError(
        'legacy_migration_failed',
        'v1 store 迁移失败，原文件已保留：' + lastLoadError,
        503,
        { path: legacy, reason: lastLoadError },
      )
    }
  }
  cache = emptyStore()
  cacheFile = file
  cacheMtime = 0
  return cache
}

function storeText(store) {
  return JSON.stringify(store, null, 2) + '\n'
}

async function persist(store) {
  await writeAtomic(storeFile(), storeText(store))
}

function persistSync(store) {
  writeAtomicSync(storeFile(), storeText(store))
}

function persistAssertionIds(file, store) {
  try {
    persistSync(store)
    return store
  } catch (error) {
    // A lost lock is a retryable 409, not a storage failure.
    if (error instanceof StoreError) throw error
    throw new StoreError(
      'assertion_id_persist_failed',
      '无法持久化断言 id：' + String(error && error.message ? error.message : error),
      503,
      { path: file, reason: String(error && error.message ? error.message : error) },
    )
  }
}

export async function saveStore(store) {
  store.updatedAt = nowIso()
  if (activeLock !== null) {
    // Never re-acquire after losing the lock: the draft was read under the old
    // lock and would overwrite a newer revision written by its new owner.
    if (!ownsLock(activeLock.file, activeLock.token)) {
      throw new StoreError('store_busy', 'store 锁已被另一个进程接管，请重试', 409)
    }
    await persist(store)
    rememberCache(store)
    return store
  }
  const lock = await acquireStoreLock()
  activeLock = lock
  try {
    await persist(store)
    rememberCache(store)
    return store
  } finally {
    if (activeLock === lock) activeLock = null
    releaseStoreLock(lock)
  }
}

export function saveStoreSync(store) {
  store.updatedAt = nowIso()
  return withStoreLockSync(() => {
    persistSync(store)
    rememberCache(store)
    return store
  })
}

// The store is a single JSON document. A soft cap keeps writes bounded; the
// oldest evidence is trimmed first, but a minimum is retained so the panel
// never becomes empty. A hard cap rejects the write instead of growing forever.
export function trimStoreForSize(store, maxBytes = MAX_STORE_BYTES, options = {}) {
  // The soft cap keeps at least a small evidence floor. When the caller is
  // rescuing a store that has already crossed the hard cap, the floor must not
  // make the next write fail forever, so it can be dropped to zero.
  const belowFloor = options.allowBelowFloor === true
  const minHistory = belowFloor ? 0 : MIN_HISTORY
  const minRuns = belowFloor ? 0 : MIN_RUNS
  // Measure the same bytes that persist() writes (pretty + trailing newline),
  // otherwise the cap is ~4.5% higher than the file it is supposed to bound.
  const size = () => Buffer.byteLength(storeText(store), 'utf8')
  let removedHistory = 0
  let removedRuns = 0
  const oldestHistory = () => store.history
    .slice()
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0]
  const oldestRun = () => store.flowRuns
    .slice()
    .sort((a, b) => String(a.startedAt || a.createdAt || '').localeCompare(String(b.startedAt || b.createdAt || '')))[0]
  while (size() > maxBytes && store.history.length > minHistory) {
    const oldest = oldestHistory()
    if (!oldest) break
    store.history = store.history.filter((entry) => entry !== oldest)
    removedHistory += 1
  }
  while (size() > maxBytes && store.flowRuns.length > minRuns) {
    const oldest = oldestRun()
    if (!oldest) break
    store.flowRuns = store.flowRuns.filter((run) => run !== oldest)
    removedRuns += 1
  }
  const bytes = size()
  return { store, removedHistory, removedRuns, bytes, overLimit: bytes > maxBytes }
}

export function mutate(worker, meta = {}) {
  const run = async () => {
    const lock = await acquireStoreLock({ timeoutMs: meta.lockTimeoutMs })
    const heartbeat = setInterval(() => touchStoreLock(lock), LOCK_HEARTBEAT_MS)
    if (typeof heartbeat.unref === 'function') heartbeat.unref()
    activeLock = lock
    try {
      // Re-read after the lock: another process may have written since this
      // process last loaded the store.
      const base = loadStore({ reload: true })
      const draft = clone(base)
      const value = await worker(draft)
      if (value && value.store === false) return value
      draft.revision = (Number.isInteger(base.revision) ? base.revision : 0) + 1
      draft.updatedAt = nowIso()
      pruneHistory(draft)
      pruneRuns(draft)
      let trimmed = trimStoreForSize(draft, MAX_STORE_BYTES)
      if (trimmed.bytes > HARD_STORE_BYTES) {
        const rescued = trimStoreForSize(draft, HARD_STORE_BYTES, { allowBelowFloor: true })
        trimmed = {
          ...rescued,
          removedHistory: trimmed.removedHistory + rescued.removedHistory,
          removedRuns: trimmed.removedRuns + rescued.removedRuns,
        }
      }
      if (trimmed.bytes > HARD_STORE_BYTES) {
        throw new StoreError('store_too_large', 'store 超过 16MB 上限，且没有可继续裁剪的历史或运行记录', 413, {
          bytes: trimmed.bytes,
          limit: HARD_STORE_BYTES,
          removedHistory: trimmed.removedHistory,
          removedRuns: trimmed.removedRuns,
        })
      }
      if (!ownsLock(lock.file, lock.token)) {
        throw new StoreError('store_busy', 'store 锁已被另一个进程接管，请重试', 409)
      }
      await saveStore(draft)
      const event = {
        revision: draft.revision,
        domains: Array.isArray(meta.domains) ? meta.domains : [],
        projectId: meta.projectId || null,
        at: draft.updatedAt,
      }
      emit(event)
      return value === undefined ? { revision: draft.revision } : value
    } finally {
      clearInterval(heartbeat)
      if (activeLock === lock) activeLock = null
      releaseStoreLock(lock)
    }
  }
  const next = writeChain.then(run, run)
  writeChain = next.catch(() => undefined)
  return next
}

export function emit(event) {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      /* listeners must not break writes */
    }
  }
}

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function storeRevision() {
  return loadStore().revision
}

export function storeStats() {
  const store = loadStore()
  let bytes = 0
  try {
    bytes = statSync(storeFile()).size
  } catch {
    bytes = 0
  }
  return { bytes, path: storeFile(), projects: store.projects.length, history: store.history.length }
}

export function activeEnvironmentId(store, projectId) {
  return store.settings.activeEnvironmentByProject[projectId]
    || store.settings.legacyActiveEnvironmentId
    || null
}

export function setActiveEnvironment(store, projectId, environmentId) {
  store.settings.activeEnvironmentByProject[projectId] = environmentId
}

export function appendHistory(store, entry) {
  const id = newId('h')
  const record = {
    id,
    projectId: entry.projectId,
    requestId: entry.requestId || null,
    callId: str(entry.callId, ''),
    source: entry.source || 'panel',
    sessionId: entry.sessionId || '',
    tool: str(entry.tool, '').slice(0, 64),
    runId: str(entry.runId, ''),
    parentHistoryId: str(entry.parentHistoryId, ''),
    idempotencyKey: str(entry.idempotencyKey, '').slice(0, 128),
    requestFingerprint: str(entry.requestFingerprint, ''),
    createdAt: entry.createdAt || nowIso(),
    method: normalizeMethod(entry.method),
    url: str(entry.url, ''),
    status: typeof entry.status === 'number' ? entry.status : null,
    ms: typeof entry.ms === 'number' ? entry.ms : 0,
    size: typeof entry.size === 'number' ? entry.size : 0,
    ok: entry.ok === true,
    verdict: entry.verdict === 'passed' || entry.verdict === 'failed' ? entry.verdict : (entry.ok === true ? 'passed' : 'failed'),
    expectedHttpFailure: entry.expectedHttpFailure === true,
    error: entry.error === undefined ? null : entry.error,
    request: entry.request || null,
    response: normalizeHistoryResponse(entry.response),
    timings: isObject(entry.timings) ? { ...entry.timings } : null,
    captureBytes: Number.isInteger(entry.captureBytes) ? entry.captureBytes : 0,
    assertions: entry.assertions || { passed: 0, total: 0, results: [] },
    environment: entry.environment || null,
    variables: entry.variables || {},
    secretKeys: Array.isArray(entry.secretKeys) ? entry.secretKeys : [],
    masked: entry.masked === true,
  }
  store.history.push(record)
  pruneHistory(store)
  return record
}

export function setLockLstatForTests(probe) {
  lockLstat = typeof probe === 'function' ? probe : lstatSync
}

export function setLockReadForTests(probe) {
  lockRead = typeof probe === 'function' ? probe : readFileSync
}

export function setLockBeforeTakeoverForTests(hook) {
  beforeTakeoverHook = typeof hook === 'function' ? hook : null
}

export function setLockBeforeReleaseForTests(hook) {
  beforeReleaseRenameHook = typeof hook === 'function' ? hook : null
}

export function setLockBeforeWriteRenameForTests(hook) {
  beforeWriteRenameHook = typeof hook === 'function' ? hook : null
}

export function setLockAfterRestoreLinkForTests(hook) {
  afterRestoreLinkHook = typeof hook === 'function' ? hook : null
}

export function resetStoreForTests(nextStore) {
  cache = nextStore === undefined ? null : clone(nextStore)
  cacheFile = nextStore === undefined ? '' : storeFile()
  cacheMtime = 0
  loadAttempted = nextStore !== undefined
  lastLoadError = null
  notices.length = 0
  listeners.clear()
  writeChain = Promise.resolve()
}
