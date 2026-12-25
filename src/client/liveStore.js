// Module-level activity store shared by the always-on bridge and the right
// sidebar component. It is deliberately framework-free so the host bridge can
// update it before React has mounted the tab body.

const MAX_NODES = 120
const listeners = new Set()
let items = []
let connection = { state: 'idle', at: '' }
let lastEventAt = null
let snapshot = { items: [], version: 0, connection, lastEventAt }
let activeProjectId = ''

function emit() {
  snapshot = { items, version: snapshot.version + 1, connection, lastEventAt }
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* a stale listener must not break the feed */
    }
  }
}

function nowIso() {
  return new Date().toISOString()
}

function requestKey(payload) {
  // A call id identifies one execution. Concurrent calls that reuse the same
  // saved request id must stay separate nodes, otherwise their end frames
  // overwrite each other.
  const callId = typeof payload.callId === 'string' ? payload.callId : ''
  if (callId !== '') return 'call\u0000' + callId
  const session = typeof payload.sessionId === 'string' ? payload.sessionId : ''
  const project = typeof payload.projectId === 'string' ? payload.projectId : ''
  return session + '\u0000' + project + '\u0000' + payload.id
}

function findRun(runId) {
  return items.find((item) => item.kind === 'run' && item.runId === runId) || null
}

function stepPhase(step, ended) {
  if (step.cancelled === true) return 'cancelled'
  if (step.notRun === true) return 'notrun'
  if (step.skipped === true) return 'skipped'
  if (step.queued === true) return 'queued'
  return ended ? 'end' : 'start'
}

function trim() {
  if (items.length > MAX_NODES) items = items.slice(items.length - MAX_NODES)
}

function formatUrl(value) {
  const text = typeof value === 'string' ? value : ''
  if (text === '') return ''
  try {
    const parsed = new URL(text)
    return parsed.pathname + (parsed.search === '' ? '' : parsed.search)
  } catch {
    return text
  }
}

// The host now generates a readable fallback title, but older rows and live
// frames may still arrive without a name. Show "METHOD /path" instead of a
// generic "HTTP" placeholder so every activity row is identifiable.
function liveRequestName(payload, url) {
  const name = typeof payload.name === 'string' ? payload.name.trim() : ''
  if (name !== '' && name !== '未命名请求') return name
  const method = String(payload.method || 'GET').toUpperCase()
  return url === '' ? method : method + ' ' + url
}

function errorText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') return value.message || value.code || ''
  return String(value)
}

function stepNode(step, ended, at, previous) {
  const source = step !== null && typeof step === 'object' ? step : {}
  const request = source.request !== null && typeof source.request === 'object' ? source.request : {}
  const response = source.response !== null && typeof source.response === 'object' ? source.response : {}
  const index = Number.isInteger(source.index) ? source.index : 0
  const assertionSummary = source.assertions !== null && typeof source.assertions === 'object' && !Array.isArray(source.assertions)
    ? {
        passed: Number.isInteger(source.assertions.passed) ? source.assertions.passed : 0,
        total: Number.isInteger(source.assertions.total) ? source.assertions.total : 0,
      }
    : null
  return {
    index,
    name: source.name || request.name || ('步骤 ' + String(index + 1)),
    method: String(source.method || request.method || 'GET').toUpperCase(),
    url: formatUrl(source.url || request.url || ''),
    status: response.status !== undefined ? response.status : null,
    ms: source.ms === undefined ? null : source.ms,
    attempts: Number.isInteger(source.attempts) && source.attempts > 0
      ? source.attempts
      : (previous && Number.isInteger(previous.attempts) && previous.attempts > 0 ? previous.attempts : 1),
    ok: source.ok === undefined ? null : source.ok,
    expectedHttpFailure: source.expectedHttpFailure === true,
    phase: stepPhase(source, ended),
    error: errorText(source.error),
    assertions: assertionSummary,
    startedAt: (previous && previous.startedAt) || source.startedAt || at || nowIso(),
  }
}

function sortByTime(source) {
  return source
    .map((item, index) => ({ item, index, time: Date.parse(item.at) }))
    .sort((a, b) => {
      if (Number.isNaN(a.time) || Number.isNaN(b.time)) return a.index - b.index
      return a.time === b.time ? a.index - b.index : a.time - b.time
    })
    .map((entry) => entry.item)
}

export function getLiveSnapshot() {
  return snapshot
}

export function setLiveProject(projectId) {
  activeProjectId = typeof projectId === 'string' ? projectId : ''
}

export function getLiveProjectId() {
  return activeProjectId
}

// The panel header shows whether the evidence stream is actually live, so a
// quiet panel is distinguishable from a dropped EventSource.
export function setLiveConnection(state) {
  const next = typeof state === 'string' && state !== '' ? state : 'idle'
  if (connection.state === next) return
  connection = { state: next, at: nowIso() }
  emit()
}

export function getLiveConnection() {
  return connection
}

// Filter the shared store down to one DSH session and one project. Legacy
// events without either id stay visible so an upgrade never blanks the panel.
// The allSessions option lets a developer watch subagent sessions too; the
// default stays scoped so one conversation never inherits another one.
export function visibleLiveItems(source, sessionId, projectId, options = {}) {
  const session = typeof sessionId === 'string' ? sessionId : ''
  const project = typeof projectId === 'string' ? projectId : ''
  const allSessions = options !== null && typeof options === 'object' && options.allSessions === true
  return (Array.isArray(source) ? source : []).filter((item) => {
    if (!allSessions && session !== '' && item.sessionId && item.sessionId !== session) return false
    if (project !== '' && item.projectId && item.projectId !== project) return false
    return true
  })
}

export function otherSessionCount(source, sessionId, projectId) {
  const session = typeof sessionId === 'string' ? sessionId : ''
  const project = typeof projectId === 'string' ? projectId : ''
  return (Array.isArray(source) ? source : []).filter((item) => {
    if (item.sessionId === undefined || item.sessionId === '') return false
    if (session !== '' && item.sessionId === session) return false
    if (project !== '' && item.projectId && item.projectId !== project) return false
    return true
  }).length
}

export function subscribeLive(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function clearLive(sessionId, options = {}) {
  const filter = typeof sessionId === 'string' ? sessionId : ''
  const allSessions = options !== null && typeof options === 'object' && options.allSessions === true
  const project = options !== null && typeof options === 'object' && typeof options.projectId === 'string' ? options.projectId : ''
  const removed = items.filter((item) => {
    if (allSessions) return project === '' || item.projectId === project
    return filter !== '' && item.sessionId === filter
  })
  items = allSessions
    ? (project === '' ? [] : items.filter((item) => item.projectId !== project))
    : (filter === '' ? [] : items.filter((item) => item.sessionId !== filter))
  emit()
  return removed
}

export function restoreLive(removed) {
  const list = Array.isArray(removed) ? removed : []
  let restored = 0
  for (const node of list) {
    if (node === null || typeof node !== 'object') continue
    const exists = node.kind === 'run'
      ? findRun(node.runId) !== null
      : items.some((item) => item.kind === 'request' && item.key === node.key)
    if (exists) continue
    items.push(node)
    restored += 1
  }
  items = sortByTime(items)
  trim()
  emit()
  return restored
}

export function ingestLive(payload) {
  if (payload === null || typeof payload !== 'object') return
  if (Array.isArray(payload.events)) {
    for (const event of payload.events) ingestLive(event)
    return
  }
  if (typeof payload.type === 'string' && payload.type.startsWith('run.')) {
    ingestRunEvent(payload)
    lastEventAt = payload.at || nowIso()
    return
  }
  if (payload.kind !== 'request' || typeof payload.id !== 'string') return
  const key = requestKey(payload)
  const index = items.findIndex((item) => item.kind === 'request' && item.key === key)
  const previous = index >= 0 ? items[index] : null
  const at = payload.at || nowIso()
  const node = {
    kind: 'request',
    key,
    id: payload.id,
    name: liveRequestName(payload, formatUrl(payload.url)),
    method: String(payload.method || 'GET').toUpperCase(),
    url: formatUrl(payload.url),
    projectId: payload.projectId || '',
    projectName: payload.projectName || '',
    sessionId: payload.sessionId || '',
    phase: payload.phase === 'end' ? 'end' : 'start',
    status: payload.status === undefined ? null : payload.status,
    ms: payload.ms === undefined ? null : payload.ms,
    ok: payload.ok === undefined ? null : payload.ok,
    code: payload.code || null,
    error: payload.error || null,
    assertions: payload.assertions !== null && typeof payload.assertions === 'object' ? payload.assertions : null,
    callId: payload.callId || (previous && previous.callId) || '',
    historyId: payload.historyId || (previous && previous.historyId) || '',
    persisted: payload.persisted === true ? true : (payload.persisted === false ? false : (previous ? previous.persisted : null)),
    expectedHttpFailure: payload.expectedHttpFailure === true,
    verdict: payload.verdict || (payload.ok === true ? 'passed' : (payload.ok === false ? 'failed' : null)),
    message: payload.message || (previous && previous.message) || '',
    at,
    startedAt: previous && previous.startedAt ? previous.startedAt : at,
  }
  if (index >= 0) items[index] = node
  else items.push(node)
  lastEventAt = at
  trim()
  emit()
}

function ingestRunEvent(payload) {
  const runId = typeof payload.runId === 'string' ? payload.runId : ''
  if (runId === '') return
  let run = findRun(runId)
  const runPayload = payload.run !== null && typeof payload.run === 'object' ? payload.run : null
  const at = payload.at || nowIso()
  if (payload.type === 'run.start') {
    const source = runPayload && runPayload.source ? runPayload.source : ''
    if (source !== 'agent') return
    // A reconnecting SSE stream replays the small snapshot; the same run must
    // not be duplicated or lose the steps it already collected.
    if (run !== null) return
    run = {
      kind: 'run',
      runId,
      name: (runPayload && (runPayload.flowName || runPayload.suiteName)) || '流程运行',
      targetKind: (runPayload && runPayload.targetKind) || 'flow',
      projectId: payload.projectId || (runPayload && runPayload.projectId) || '',
      projectName: (runPayload && runPayload.projectName) || payload.projectName || '',
      sessionId: (runPayload && runPayload.sessionId) || payload.sessionId || '',
      flowId: payload.flowId || (runPayload && runPayload.flowId) || '',
      phase: 'running',
      status: 'running',
      total: typeof payload.total === 'number' ? payload.total : (runPayload && Array.isArray(runPayload.steps) ? runPayload.steps.length : 0),
      steps: [],
      error: '',
      persisted: null,
      at,
      startedAt: (runPayload && runPayload.startedAt) || at,
    }
    items.push(run)
    trim()
    emit()
    return
  }
  if (run === null) return
  if (payload.type === 'run.step.start' || payload.type === 'run.step') {
    if (payload.step === null || typeof payload.step !== 'object') return
    const step = payload.step
    const index = Number.isInteger(step.index) ? step.index : 0
    const previous = run.steps.find((item) => item.index === index) || null
    const node = stepNode(step, payload.type === 'run.step', at, previous)
    if (previous === null) run.steps.push(node)
    else run.steps[run.steps.indexOf(previous)] = node
    if (typeof step.total === 'number') run.total = step.total
    run.phase = 'running'
    emit()
    return
  }
  if (payload.type === 'run.end') {
    run.phase = 'end'
    run.status = (runPayload && runPayload.status) || payload.status || 'failed'
    run.finishedAt = (runPayload && runPayload.finishedAt) || at
    if (runPayload && runPayload.ms !== undefined) run.ms = runPayload.ms
    run.error = errorText(runPayload && runPayload.error)
    run.persisted = payload.persisted === true ? true : (payload.persisted === false ? false : null)
    if (runPayload && Array.isArray(runPayload.steps)) {
      for (const step of runPayload.steps) {
        if (!Number.isInteger(step.index)) continue
        const index = run.steps.findIndex((item) => item.index === step.index)
        const previous = index >= 0 ? run.steps[index] : null
        const node = stepNode(step, true, at, previous)
        if (index >= 0) run.steps[index] = node
        else run.steps.push(node)
      }
      run.steps.sort((a, b) => a.index - b.index)
      run.total = run.steps.length
    }
    emit()
  }
}
