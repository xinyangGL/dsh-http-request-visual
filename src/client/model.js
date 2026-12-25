import { t } from './i18n.js'

export const EMPTY_BODY = { type: 'none', raw: '', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' }
export const EMPTY_AUTH = { type: 'none', token: '', username: '', password: '', key: '', value: '', in: 'header' }

export function preferredProject(projects, stored, live) {
  const list = Array.isArray(projects) ? projects : []
  const sorted = list.slice().sort((a, b) => String(b.lastSeenAt || b.updatedAt || '').localeCompare(String(a.lastSeenAt || a.updatedAt || '')))
  return list.find((item) => item.id === live) || list.find((item) => item.id === stored) || sorted[0] || null
}

export function emptyRequest(projectId) {
  return {
    id: '',
    projectId: projectId || '',
    collectionId: null,
    name: '',
    method: 'GET',
    url: '',
    params: [],
    headers: [],
    body: { ...EMPTY_BODY },
    auth: { ...EMPTY_AUTH },
    variables: [],
    assertions: [],
    description: '',
    purpose: '',
    expectation: '',
    contract: '',
    visibility: 'private',
    key: '',
    tags: [],
    status: 'active',
    notes: [],
    lastVerifiedAt: '',
    stats: null,
    rev: 0,
  }
}

export function fromServer(request) {
  const base = emptyRequest(request.projectId)
  const body = request.body && typeof request.body === 'object' ? request.body : {}
  const auth = request.auth && typeof request.auth === 'object' ? request.auth : {}
  return {
    ...base,
    ...request,
    body: { ...EMPTY_BODY, ...body, urlencoded: Array.isArray(body.urlencoded) ? body.urlencoded : [], formdata: Array.isArray(body.formdata) ? body.formdata : [] },
    auth: { ...EMPTY_AUTH, ...auth },
    params: Array.isArray(request.params) ? request.params : [],
    headers: Array.isArray(request.headers) ? request.headers : [],
    variables: Array.isArray(request.variables) ? request.variables : [],
    assertions: Array.isArray(request.assertions) ? request.assertions : [],
    contract: typeof request.contract === 'string' ? request.contract : '',
  }
}

// Same readable fallback title the host stores for an unnamed request:
// "METHOD host/path", never the query string (the likeliest place to carry a
// token). Mirrors defaultRequestName in src/host/util.js.
export function defaultRequestTitle(method, url) {
  const verb = String(method || 'GET').trim().toUpperCase() || 'GET'
  const text = String(url || '').trim()
  if (text === '') return verb
  try {
    const parsed = new URL(text)
    return verb + ' ' + parsed.host + parsed.pathname
  } catch {
    const base = text.split(/[?#]/)[0].replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    return verb + ' ' + (base || text)
  }
}

export function toServer(draft) {
  return {
    name: draft.name && String(draft.name).trim() !== '' ? String(draft.name).trim() : defaultRequestTitle(draft.method, draft.url),
    method: draft.method,
    url: draft.url,
    params: draft.params,
    headers: draft.headers,
    body: draft.body,
    auth: draft.auth,
    variables: draft.variables,
    assertions: draft.assertions,
    description: draft.description,
    purpose: draft.purpose,
    expectation: draft.expectation,
    contract: draft.contract || '',
    visibility: draft.visibility,
    key: draft.key || '',
    tags: Array.isArray(draft.tags) ? draft.tags : [],
    status: draft.status || 'active',
    notes: Array.isArray(draft.notes) ? draft.notes : [],
    collectionId: draft.collectionId || null,
    projectId: draft.projectId,
  }
}

export function methodTone(method) {
  return 'hv-method hv-method-' + String(method || 'GET').toLowerCase()
}

export function statusTone(status) {
  if (!status) return 'hv-status hv-status-none'
  if (status >= 200 && status < 300) return 'hv-status hv-status-2xx'
  if (status >= 300 && status < 400) return 'hv-status hv-status-3xx'
  if (status >= 400 && status < 500) return 'hv-status hv-status-4xx'
  return 'hv-status hv-status-5xx'
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return value + ' B'
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
  return (value / (1024 * 1024)).toFixed(2) + ' MB'
}

export function formatMs(ms) {
  const value = Number(ms) || 0
  return value < 1000 ? value + ' ms' : (value / 1000).toFixed(2) + ' s'
}

export function prettyBody(text, contentType) {
  const type = String(contentType || '')
  if (text === '' || text === undefined || text === null) return ''
  if (type.includes('json') || /^[\[{]/.test(text.trim())) {
    try {
      return JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      return text
    }
  }
  return text
}

export function headerRowsFromObject(object) {
  return Object.entries(object || {}).map(([key, value]) => ({ key, value: String(value), enabled: true }))
}

export function relativeTime(iso) {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''
  const diff = Date.now() - then
  if (diff < 60_000) return t('justNow')
  if (diff < 3_600_000) return t('minutesAgo', { n: Math.floor(diff / 60_000) })
  if (diff < 86_400_000) return t('hoursAgo', { n: Math.floor(diff / 3_600_000) })
  return new Date(then).toLocaleString()
}

export function emptyFlow(projectId) {
  return { id: '', projectId: projectId || '', name: '', description: '', stopOnFailure: true, steps: [] }
}

export function emptyFlowStep(requestId) {
  return { id: '', requestId: requestId || null, caseId: null, name: '', enabled: true, delayMs: 0, variables: [], assertions: [], extract: [] }
}

export function emptyCaseRow() {
  return { id: '', name: '', variables: [] }
}

export function emptyCase(projectId) {
  return {
    id: '',
    projectId: projectId || '',
    key: '',
    name: '',
    requestId: null,
    tags: [],
    status: 'active',
    assertions: [],
    extract: [],
    variables: [],
    rows: [],
    notes: [],
    purpose: '',
    expectation: '',
    description: '',
    lastVerifiedAt: '',
    lastRun: null,
    rev: 0,
  }
}

export function fromServerCase(testCase) {
  const base = emptyCase(testCase.projectId)
  return {
    ...base,
    ...testCase,
    tags: Array.isArray(testCase.tags) ? testCase.tags : [],
    assertions: Array.isArray(testCase.assertions) ? testCase.assertions : [],
    extract: Array.isArray(testCase.extract) ? testCase.extract : [],
    variables: Array.isArray(testCase.variables) ? testCase.variables : [],
    rows: (Array.isArray(testCase.rows) ? testCase.rows : []).map((row) => ({
      ...emptyCaseRow(),
      ...row,
      variables: Array.isArray(row.variables) ? row.variables : [],
    })),
    notes: Array.isArray(testCase.notes) ? testCase.notes : [],
  }
}

export function emptySuite(projectId) {
  return {
    id: '',
    projectId: projectId || '',
    key: '',
    name: '',
    description: '',
    tags: [],
    status: 'active',
    variables: [],
    notes: [],
    stopOnFailure: true,
    steps: [],
    lastRun: null,
    rev: 0,
  }
}

export function fromServerSuite(suite) {
  const base = emptySuite(suite.projectId)
  return {
    ...base,
    ...suite,
    tags: Array.isArray(suite.tags) ? suite.tags : [],
    variables: Array.isArray(suite.variables) ? suite.variables : [],
    notes: Array.isArray(suite.notes) ? suite.notes : [],
    steps: (Array.isArray(suite.steps) ? suite.steps : []).map((step) => ({
      ...emptyFlowStep(step.requestId),
      ...step,
      variables: Array.isArray(step.variables) ? step.variables : [],
      assertions: Array.isArray(step.assertions) ? step.assertions : [],
      extract: Array.isArray(step.extract) ? step.extract : [],
    })),
  }
}

export function parseTags(text) {
  return String(text || '')
    .split(',')
    .map((tag) => tag.trim().toLowerCase().replace(/\s+/g, '-'))
    .filter((tag) => tag !== '')
    .slice(0, 8)
}

export function formatTags(tags) {
  return Array.isArray(tags) ? tags.join(', ') : ''
}

export function emptyExtractor() {
  return { variable: '', from: 'json', path: '', header: '', regex: '', required: true, defaultValue: '' }
}

export function fromServerFlow(flow) {
  const base = emptyFlow(flow.projectId)
  return {
    ...base,
    ...flow,
    steps: (Array.isArray(flow.steps) ? flow.steps : []).map((step) => ({
      ...emptyFlowStep(step.requestId),
      ...step,
      variables: Array.isArray(step.variables) ? step.variables : [],
      assertions: Array.isArray(step.assertions) ? step.assertions : [],
      extract: (Array.isArray(step.extract) ? step.extract : []).map((item) => ({ ...emptyExtractor(), ...item })),
    })),
  }
}

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
export const BODY_TYPES = ['none', 'json', 'text', 'xml', 'urlencoded', 'formdata', 'binary']
export const AUTH_TYPES = ['none', 'bearer', 'basic', 'apiKey']
export const ASSERTION_TYPES = ['status', 'json', 'body', 'header', 'time']
export const ASSERTION_OPS = [
  'eq',
  'neq',
  'contains',
  'not_contains',
  'matches',
  'not_matches',
  'gt',
  'gte',
  'lt',
  'lte',
  'exists',
  'type',
  'length',
  'in',
]

export function flowSignature(flow) {
  if (!flow) return ''
  const steps = (Array.isArray(flow.steps) ? flow.steps : []).map((step) => ({
    id: step.id || '',
    requestId: step.requestId || null,
    caseId: step.caseId || null,
    name: step.name || '',
    enabled: step.enabled !== false,
    delayMs: Number(step.delayMs) || 0,
    variables: (Array.isArray(step.variables) ? step.variables : []).map((row) => ({
      key: row.key || '',
      value: row.value === undefined || row.value === null ? '' : String(row.value),
      enabled: row.enabled !== false,
    })),
    assertions: (Array.isArray(step.assertions) ? step.assertions : []).map((row) => ({
      type: row.type || 'status',
      op: row.op || 'eq',
      path: row.path || '',
      header: row.header || '',
      expected: row.expected === undefined || row.expected === null ? '' : String(row.expected),
      enabled: row.enabled !== false,
    })),
    extract: (Array.isArray(step.extract) ? step.extract : []).map((row) => ({
      variable: row.variable || '',
      from: row.from || 'json',
      path: row.path || '',
      header: row.header || '',
      regex: row.regex || '',
      required: row.required !== false,
      defaultValue: row.defaultValue === undefined || row.defaultValue === null ? '' : String(row.defaultValue),
    })),
  }))
  return JSON.stringify({
    name: flow.name || '',
    description: flow.description || '',
    stopOnFailure: flow.stopOnFailure !== false,
    steps,
  })
}

export function activeRunForFlow(activeRun, flowId) {
  return Boolean(activeRun && activeRun.flowId && activeRun.flowId === flowId)
}
