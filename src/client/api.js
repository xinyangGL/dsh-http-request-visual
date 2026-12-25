import { ROUTE_PREFIX } from './constants.js'

async function request(path, options = {}) {
  const { method = 'GET', body, signal } = options
  const res = await fetch(ROUTE_PREFIX + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'x-dsh-http-visual': '1',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  if (res.status === 304) return { notModified: true }
  const text = await res.text()
  let data = null
  if (text !== '') {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const error = new Error((data && data.error) || 'HTTP ' + res.status)
    error.status = res.status
    error.code = data && data.code
    error.details = data && data.details
    error.payload = data
    throw error
  }
  return data
}

function query(params) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : '?' + text
}

// The host UI is a DSH page, so the plugin can ask the gateway which working
// directory this conversation belongs to. This is a best-effort internal read:
// older hosts, a missing token or a subagent without cwd all fall back to the
// manual workspace picker instead of blocking the first run.
export async function sessionCwd(sessionId = '') {
  let sid = typeof sessionId === 'string' ? sessionId : ''
  if (sid === '' && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem('dsh.sessions.current')
      const parsed = raw === null ? null : JSON.parse(raw)
      if (parsed && typeof parsed.sessionId === 'string') sid = parsed.sessionId
    } catch {
      sid = ''
    }
  }
  if (sid === '') return ''
  try {
    const res = await fetch('/api/session/list', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'hv-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
        method: 'session/list',
        payload: { args: { _request: {} } },
      }),
    })
    if (!res.ok) return ''
    const data = await res.json()
    const items = data && data.result && data.result.value && Array.isArray(data.result.value.items)
      ? data.result.value.items
      : []
    const found = items.find((item) => item && item.sessionId === sid) || null
    if (found === null) return ''
    if (typeof found.cwd === 'string' && found.cwd !== '') return found.cwd
    const values = found.projections && found.projections.values
    return values && typeof values.workingDirectory === 'string' ? values.workingDirectory : ''
  } catch {
    return ''
  }
}

export const api = {
  prefix: ROUTE_PREFIX,
  sessionCwd,
  eventsUrl(projectId) {
    return ROUTE_PREFIX + '/events' + query({ projectId })
  },
  contractExportUrl(projectId) {
    return ROUTE_PREFIX + '/contract/export' + query({ projectId })
  },
  bootstrap(cwd, ensure = false) {
    return request('/bootstrap' + query({ cwd, ensure: ensure ? '1' : '' }))
  },
  state(since) {
    return request('/state' + query({ since }))
  },
  live(projectId) {
    return request('/live' + query({ projectId }))
  },
  clearLive(options = {}) {
    return request('/live' + query({ projectId: options.projectId, sessionId: options.sessionId }), { method: 'DELETE' })
  },
  undoClearLive(options = {}) {
    return request('/live/undo' + query({ projectId: options.projectId, sessionId: options.sessionId }), { method: 'POST' })
  },
  health() {
    return request('/health')
  },
  projects() {
    return request('/projects')
  },
  createProject(cwd, name) {
    return request('/projects', { method: 'POST', body: { cwd, name } })
  },
  renameProject(id, name) {
    return request('/projects/' + encodeURIComponent(id), { method: 'PATCH', body: { name } })
  },
  deleteProject(id) {
    return request('/projects/' + encodeURIComponent(id) + '?confirm=1', { method: 'DELETE' })
  },
  requests(projectId, search) {
    return request('/requests' + query({ projectId, query: search }))
  },
  createRequest(input) {
    return request('/requests', { method: 'POST', body: input })
  },
  updateRequest(id, input) {
    return request('/requests/' + encodeURIComponent(id), { method: 'PATCH', body: input })
  },
  deleteRequest(id) {
    return request('/requests/' + encodeURIComponent(id), { method: 'DELETE' })
  },
  duplicateRequest(id, name) {
    return request('/requests/' + encodeURIComponent(id) + '/duplicate', { method: 'POST', body: { name } })
  },
  send(payload, options = {}) {
    return request('/send', { method: 'POST', body: payload, signal: options.signal })
  },
  history(projectId, limit, filters = {}) {
    return request('/history' + query({ projectId, limit, ...filters }))
  },
  evidence(projectId, sessionId, limit) {
    return request('/evidence' + query({ projectId, sessionId, limit }))
  },
  clearHistory(projectId) {
    return request('/history' + query({ projectId }), { method: 'DELETE' })
  },
  promote(historyId, name) {
    return request('/history/' + encodeURIComponent(historyId) + '/promote', { method: 'POST', body: { name } })
  },
  replay(historyId, options = {}) {
    return request('/history/' + encodeURIComponent(historyId) + '/replay', {
      method: 'POST',
      body: { sessionId: options.sessionId, variables: options.variables, environment: options.environment },
    })
  },
  environments() {
    return request('/environments')
  },
  createEnvironment(projectId, input) {
    return request('/environments', { method: 'POST', body: { projectId, ...input } })
  },
  updateEnvironment(id, input) {
    return request('/environments/' + encodeURIComponent(id), { method: 'PATCH', body: input })
  },
  deleteEnvironment(id) {
    return request('/environments/' + encodeURIComponent(id), { method: 'DELETE' })
  },
  activateEnvironment(id, projectId) {
    return request('/environments/' + encodeURIComponent(id) + '/activate', { method: 'POST', body: { projectId } })
  },
  clearActiveEnvironment(projectId) {
    return request('/environments/active' + query({ projectId }), { method: 'DELETE' })
  },
  parseCurl(command) {
    return request('/curl', { method: 'POST', body: { command } })
  },
  exportCurl(payload) {
    return request('/curl/export', { method: 'POST', body: payload })
  },
  importPostman(collection, projectId) {
    return request('/import/postman', { method: 'POST', body: { collection, projectId } })
  },
  flows(projectId) {
    return request('/flows' + query({ projectId }))
  },
  createFlow(input) {
    return request('/flows', { method: 'POST', body: input })
  },
  updateFlow(id, input) {
    return request('/flows/' + encodeURIComponent(id), { method: 'PATCH', body: input })
  },
  deleteFlow(id) {
    return request('/flows/' + encodeURIComponent(id), { method: 'DELETE' })
  },
  runFlow(id, payload) {
    return request('/flows/' + encodeURIComponent(id) + '/run', { method: 'POST', body: payload })
  },
  startFlowRun(id, payload) {
    return request('/flows/' + encodeURIComponent(id) + '/runs', { method: 'POST', body: payload })
  },
  flowRuns(id, limit) {
    return request('/flows/' + encodeURIComponent(id) + '/runs' + query({ limit }))
  },
  clearFlowRuns(id) {
    return request('/flows/' + encodeURIComponent(id) + '/runs', { method: 'DELETE' })
  },
  cases(projectId, search) {
    return request('/cases' + query({ projectId, query: search }))
  },
  getCase(id) {
    return request('/cases/' + encodeURIComponent(id))
  },
  createCase(input) {
    return request('/cases', { method: 'POST', body: input })
  },
  updateCase(id, input) {
    return request('/cases/' + encodeURIComponent(id), { method: 'PATCH', body: input })
  },
  deleteCase(id) {
    return request('/cases/' + encodeURIComponent(id), { method: 'DELETE' })
  },
  runCase(id, payload) {
    return request('/cases/' + encodeURIComponent(id) + '/run', { method: 'POST', body: payload || {} })
  },
  suites(projectId, search) {
    return request('/suites' + query({ projectId, query: search }))
  },
  getSuite(id) {
    return request('/suites/' + encodeURIComponent(id))
  },
  createSuite(input) {
    return request('/suites', { method: 'POST', body: input })
  },
  updateSuite(id, input) {
    return request('/suites/' + encodeURIComponent(id), { method: 'PATCH', body: input })
  },
  deleteSuite(id) {
    return request('/suites/' + encodeURIComponent(id), { method: 'DELETE' })
  },
  runSuite(id, payload) {
    return request('/suites/' + encodeURIComponent(id) + '/run', { method: 'POST', body: payload || {} })
  },
  context(projectId) {
    return request('/context' + query({ projectId }))
  },
  suggestions(projectId) {
    return request('/suggestions' + query({ projectId }))
  },
  applySuggestion(payload) {
    return request('/suggestions/apply', { method: 'POST', body: payload })
  },
  runs(projectId, options) {
    return request('/runs' + query({ projectId, targetKind: options && options.targetKind, status: options && options.status, suiteId: options && options.suiteId, flowId: options && options.flowId, limit: options && options.limit }))
  },
  runReport(id) {
    return request('/runs/' + encodeURIComponent(id) + '/report').then((data) => (data && data.report ? data.report : data))
  },
  getRun(id) {
    return request('/runs/' + encodeURIComponent(id) + query({ _t: Date.now() }))
  },
  activeRuns(projectId) {
    return request('/runs/active' + query({ projectId, _t: Date.now() }))
  },
  runEvents(id, after) {
    return request('/runs/' + encodeURIComponent(id) + '/events' + query({ after }))
  },
  cancelRun(id) {
    return request('/runs/' + encodeURIComponent(id) + '/cancel', { method: 'POST' })
  },
}
