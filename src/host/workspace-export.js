// Git-friendly workspace export. The package is intentionally a subset of the
// store: no history, runs, timestamps, revisions or per-session fields, and no
// secret values. Repeated exports of an unchanged workspace are byte-identical.

import { createHash } from 'node:crypto'
import { isSensitiveHeader, isSensitiveName, redactHeaderValue, redactUrlTemplate } from './util.js'
import { assertionSensitive, redactBodyText } from './redaction.js'

export const WORKSPACE_EXPORT_VERSION = 2

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function sortById(items) {
  return items.slice().sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')))
}

function extraHeadersFor(store, projectId) {
  const project = (store.projects || []).find((item) => item.id === projectId)
  return project && project.settings && Array.isArray(project.settings.sensitiveHeaders)
    ? project.settings.sensitiveHeaders.map(String)
    : []
}

function rowsForExport(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : []
  return list.map((row) => {
    const extra = Array.isArray(options.extra) ? options.extra : []
    const sensitive = options.sensitive === true && (isSensitiveHeader(row.key, extra) || isSensitiveName(row.key))
    return {
      key: String(row.key || ''),
      value: sensitive ? redactHeaderValue(row.value) : String(row.value === undefined || row.value === null ? '' : row.value),
      enabled: row.enabled !== false,
      ...(options.descriptions === false ? {} : { description: String(row.description || '') }),
    }
  })
}

function variablesForExport(rows) {
  const list = Array.isArray(rows) ? rows : []
  return list.map((row) => ({
    key: String(row.key || ''),
    value: row.secret === true ? '' : String(row.value === undefined || row.value === null ? '' : row.value),
    secret: row.secret === true,
    enabled: row.enabled !== false,
    description: String(row.description || ''),
  }))
}

function authForExport(auth) {
  const source = auth && typeof auth === 'object' ? auth : {}
  return {
    type: String(source.type || 'none'),
    token: source.token ? redactHeaderValue(source.token) : '',
    username: String(source.username || ''),
    password: source.password ? redactHeaderValue(source.password) : '',
    key: String(source.key || ''),
    value: source.value ? redactHeaderValue(source.value) : '',
    in: source.in === 'query' ? 'query' : 'header',
  }
}

function notesForExport(notes) {
  const list = Array.isArray(notes) ? notes : []
  return list.map((note) => ({
    kind: String(note.kind || 'convention'),
    text: String(note.text || ''),
    createdBy: String(note.createdBy || 'panel'),
  }))
}

function assertionsForExport(assertions, extraSensitive = []) {
  const list = Array.isArray(assertions) ? assertions : []
  return list.map((item) => ({
    id: String(item.id || ''),
    type: String(item.type || ''),
    op: String(item.op || ''),
    expected: assertionSensitive(item, extraSensitive) ? '***' : String(item.expected === undefined || item.expected === null ? '' : item.expected),
    path: String(item.path || ''),
    header: String(item.header || ''),
    enabled: item.enabled !== false,
  }))
}

function bodyForExport(body, extraSensitive = []) {
  const source = body && typeof body === 'object' ? body : {}
  const raw = String(source.raw || '')
  const masked = redactBodyText(raw, extraSensitive)
  const binary = String(source.binaryBase64 || '')
  return {
    type: String(source.type || 'none'),
    raw: masked,
    rawLanguage: String(source.rawLanguage || 'json'),
    bodyRedacted: masked !== raw,
    urlencoded: rowsForExport(source.urlencoded, { descriptions: false, sensitive: true, extra: extraSensitive }),
    formdata: rowsForExport(source.formdata, { descriptions: false, sensitive: true, extra: extraSensitive }),
    binaryBase64: '',
    binaryOmitted: binary !== '',
  }
}

function requestForExport(request, store) {
  const settings = (store.projects.find((project) => project.id === request.projectId) || {}).settings || {}
  const extra = Array.isArray(settings.sensitiveHeaders) ? settings.sensitiveHeaders : []
  const header = (key) => isSensitiveHeader(key, extra)
  return {
    id: request.id,
    projectId: request.projectId,
    collectionId: request.collectionId,
    name: request.name,
    method: request.method,
    url: redactUrlTemplate(request.url, extra),
    params: (Array.isArray(request.params) ? request.params : []).map((row) => ({
      key: String(row.key || ''),
      value: isSensitiveName(row.key, extra) ? redactHeaderValue(row.value) : String(row.value === undefined || row.value === null ? '' : row.value),
      enabled: row.enabled !== false,
      description: String(row.description || ''),
    })),
    headers: (Array.isArray(request.headers) ? request.headers : []).map((row) => ({
      key: String(row.key || ''),
      value: header(row.key) ? redactHeaderValue(row.value) : String(row.value === undefined || row.value === null ? '' : row.value),
      enabled: row.enabled !== false,
      description: String(row.description || ''),
    })),
    body: bodyForExport(request.body, extra),
    auth: authForExport(request.auth),
    variables: variablesForExport(request.variables),
    assertions: assertionsForExport(request.assertions, extra),
    description: String(request.description || ''),
    purpose: String(request.purpose || ''),
    expectation: String(request.expectation || ''),
    contract: redactBodyText(String(request.contract || ''), extra),
    key: String(request.key || ''),
    tags: Array.isArray(request.tags) ? request.tags.map(String) : [],
    status: String(request.status || 'active'),
    notes: notesForExport(request.notes),
  }
}

function stepForExport(step, extraSensitive = []) {
  const source = step && typeof step === 'object' ? step : {}
  return {
    id: String(source.id || ''),
    name: String(source.name || ''),
    requestId: source.requestId === null || source.requestId === undefined ? null : String(source.requestId),
    caseId: source.caseId === null || source.caseId === undefined ? null : String(source.caseId),
    enabled: source.enabled !== false,
    variables: variablesForExport(source.variables),
    assertions: assertionsForExport(source.assertions, extraSensitive),
    extract: (Array.isArray(source.extract) ? source.extract : []).map((item) => ({
      variable: String(item.variable || ''),
      from: String(item.from || 'json'),
      path: String(item.path || ''),
      header: String(item.header || ''),
      required: item.required !== false,
      defaultValue: String(item.defaultValue === undefined || item.defaultValue === null ? '' : item.defaultValue),
    })),
  }
}

function collectionForExport(collection) {
  return {
    id: collection.id,
    projectId: collection.projectId,
    name: collection.name,
    description: String(collection.description || ''),
    order: Number(collection.order) || 0,
  }
}

function environmentForExport(environment) {
  return {
    id: environment.id,
    projectId: environment.projectId === null || environment.projectId === undefined ? null : String(environment.projectId),
    name: environment.name,
    order: Number(environment.order) || 0,
    variables: variablesForExport(environment.variables),
  }
}

function flowForExport(flow, store) {
  const extra = extraHeadersFor(store, flow.projectId)
  return {
    id: flow.id,
    projectId: flow.projectId,
    name: flow.name,
    description: String(flow.description || ''),
    stopOnFailure: flow.stopOnFailure !== false,
    steps: (Array.isArray(flow.steps) ? flow.steps : []).map((step) => stepForExport(step, extra)),
  }
}

function caseForExport(item, store) {
  const extra = extraHeadersFor(store, item.projectId)
  return {
    id: item.id,
    projectId: item.projectId,
    key: String(item.key || ''),
    name: item.name,
    requestId: item.requestId === null || item.requestId === undefined ? null : String(item.requestId),
    tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
    status: String(item.status || 'active'),
    assertions: assertionsForExport(item.assertions, extra),
    extract: (Array.isArray(item.extract) ? item.extract : []).map((entry) => ({
      variable: String(entry.variable || ''),
      from: String(entry.from || 'json'),
      path: String(entry.path || ''),
      header: String(entry.header || ''),
      required: entry.required !== false,
      defaultValue: String(entry.defaultValue === undefined || entry.defaultValue === null ? '' : entry.defaultValue),
    })),
    variables: variablesForExport(item.variables),
    rows: (Array.isArray(item.rows) ? item.rows : []).map((row) => ({
      id: String(row.id || ''),
      name: String(row.name || ''),
      variables: variablesForExport(row.variables),
    })),
    notes: notesForExport(item.notes),
    purpose: String(item.purpose || ''),
    expectation: String(item.expectation || ''),
    description: String(item.description || ''),
  }
}

function suiteForExport(item, store) {
  const extra = extraHeadersFor(store, item.projectId)
  return {
    id: item.id,
    projectId: item.projectId,
    key: String(item.key || ''),
    name: item.name,
    description: String(item.description || ''),
    tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
    status: String(item.status || 'active'),
    variables: variablesForExport(item.variables),
    notes: notesForExport(item.notes),
    stopOnFailure: item.stopOnFailure !== false,
    steps: (Array.isArray(item.steps) ? item.steps : []).map((step) => stepForExport(step, extra)),
  }
}

function boundedNumber(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function projectForExport(project) {
  const settings = project.settings || {}
  const retention = settings.retention || {}
  return {
    id: project.id,
    name: project.name,
    description: String(project.description || ''),
    settings: {
      captureBodyBytes: boundedNumber(settings.captureBodyBytes, 4096, 0, 65536),
      sensitiveHeaders: Array.isArray(settings.sensitiveHeaders) ? settings.sensitiveHeaders.map(String) : [],
      retention: {
        historyDays: boundedNumber(retention.historyDays, 0, 0, 3650),
        maxHistory: boundedNumber(retention.maxHistory, 200, 50, 1000),
      },
    },
  }
}

export function buildWorkspaceExport(store, options = {}) {
  const projectId = typeof options.projectId === 'string' ? options.projectId : ''
  const project = store.projects.find((item) => item.id === projectId)
  if (project === undefined) {
    const error = new Error('项目不存在: ' + projectId)
    error.code = 'project_not_found'
    error.status = 404
    throw error
  }
  const payload = {
    format: 'dsh-http-visual-workspace',
    formatVersion: WORKSPACE_EXPORT_VERSION,
    schemaVersion: Number(store.schemaVersion) || 6,
    project: projectForExport(project),
    collections: sortById(store.collections.filter((item) => item.projectId === projectId)).map(collectionForExport),
    environments: sortById(store.environments.filter((item) => item.projectId === projectId || item.projectId === null)).map(environmentForExport),
    requests: sortById(store.requests.filter((item) => item.projectId === projectId)).map((item) => requestForExport(item, store)),
    flows: sortById((store.flows || []).filter((item) => item.projectId === projectId)).map((item) => flowForExport(item, store)),
    cases: sortById((store.cases || []).filter((item) => item.projectId === projectId)).map((item) => caseForExport(item, store)),
    suites: sortById((store.suites || []).filter((item) => item.projectId === projectId)).map((item) => suiteForExport(item, store)),
  }
  payload.counts = {
    collections: payload.collections.length,
    environments: payload.environments.length,
    requests: payload.requests.length,
    flows: payload.flows.length,
    cases: payload.cases.length,
    suites: payload.suites.length,
  }
  payload.digest = sha256(JSON.stringify(payload))
  return payload
}

export function serializeWorkspaceExport(payload) {
  return JSON.stringify(payload, null, 2) + '\n'
}
