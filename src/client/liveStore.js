// Module-level activity store shared by the always-on bridge and the right
// sidebar component. It is deliberately framework-free so the host bridge can
// update it before React has mounted the tab body.

const MAX_NODES = 60
const listeners = new Set()
let items = []
let snapshot = { items: [], version: 0 }
let activeProjectId = ''

function emit() {
  snapshot = { items, version: snapshot.version + 1 }
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* a stale listener must not break the feed */
    }
  }
}

function requestKey(payload) {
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

export function getLiveSnapshot() {
  return snapshot
}

export function setLiveProject(projectId) {
  activeProjectId = typeof projectId === 'string' ? projectId : ''
}

export function getLiveProjectId() {
  return activeProjectId
}

// Filter the shared store down to one DSH session and one project. Legacy
// events without either id stay visible so an upgrade never blanks the panel.
// `allSessions` lets a developer watch subagent sessions too; the default stays
// scoped so one conversation never inherits another one's activity.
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

export function subscribeLive(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function clearLive(sessionId, options = {}) {
  const filter = typeof sessionId === 'string' ? sessionId : ''
  const allSessions = options !== null && typeof options === 'object' && options.allSessions === true
  const project = options !== null && typeof options === 'object' && typeof options.projectId === 'string' ? options.projectId : ''
  if (allSessions) {
    items = project === '' ? [] : items.filter((item) => item.projectId !== project)
  } else {
    items = filter === '' ? [] : items.filter((item) => item.sessionId !== filter)
  }
  emit()
}

export function ingestLive(payload) {
  if (payload === null || typeof payload !== 'object') return
  if (Array.isArray(payload.events)) {
    for (const event of payload.events) ingestLive(event)
    return
  }
  if (typeof payload.type === 'string' && payload.type.startsWith('run.')) {
    ingestRunEvent(payload)
    return
  }
  if (payload.kind !== 'request' || typeof payload.id !== 'string') return
  const key = requestKey(payload)
  const index = items.findIndex((item) => item.kind === 'request' && item.key === key)
  const previous = index >= 0 ? items[index] : null
  const node = {
    kind: 'request',
    key,
    id: payload.id,
    name: payload.name || 'HTTP',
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
    at: payload.at || new Date().toISOString(),
    startedAt: previous && previous.startedAt ? previous.startedAt : (payload.at || new Date().toISOString()),
  }
  if (index >= 0) items[index] = node
  else items.push(node)
  trim()
  emit()
}

function ingestRunEvent(payload) {
  const runId = typeof payload.runId === 'string' ? payload.runId : ''
  if (runId === '') return
  let run = findRun(runId)
  const runPayload = payload.run !== null && typeof payload.run === 'object' ? payload.run : null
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
      sessionId: (runPayload && runPayload.sessionId) || payload.sessionId || '',
      flowId: payload.flowId || (runPayload && runPayload.flowId) || '',
      phase: 'running',
      status: 'running',
      total: typeof payload.total === 'number' ? payload.total : 0,
      steps: [],
      at: payload.at || new Date().toISOString(),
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
    const node = {
      index,
      name: step.name || (step.request && step.request.name) || ((step.requestId || '步骤 ' + String(index + 1))),
      method: String(step.method || (step.request && step.request.method) || 'GET').toUpperCase(),
      url: formatUrl(step.url || (step.request && step.request.url) || ''),
      status: step.response && step.response.status !== undefined ? step.response.status : null,
      ms: step.ms === undefined ? null : step.ms,
      ok: step.ok === undefined ? null : step.ok,
      phase: stepPhase(step, payload.type === 'run.step'),
      startedAt: previous && previous.startedAt ? previous.startedAt : (payload.at || new Date().toISOString()),
    }
    if (previous === null) run.steps.push(node)
    else run.steps[run.steps.indexOf(previous)] = node
    run.phase = 'running'
    emit()
    return
  }
  if (payload.type === 'run.end') {
    run.phase = 'end'
    run.status = (runPayload && runPayload.status) || payload.status || 'failed'
    if (runPayload && runPayload.ms !== undefined) run.ms = runPayload.ms
    if (runPayload && Array.isArray(runPayload.steps)) {
      for (const step of runPayload.steps) {
        if (!Number.isInteger(step.index)) continue
        const index = run.steps.findIndex((item) => item.index === step.index)
        const previous = index >= 0 ? run.steps[index] : null
        const node = {
          index: step.index,
          name: step.name || (step.request && step.request.name) || ('步骤 ' + String(step.index + 1)),
          method: String(step.method || (step.request && step.request.method) || 'GET').toUpperCase(),
          url: formatUrl(step.url || (step.request && step.request.url) || ''),
          status: step.response && step.response.status !== undefined ? step.response.status : null,
          ms: step.ms === undefined ? null : step.ms,
          ok: step.ok === undefined ? null : step.ok,
          phase: stepPhase(step, true),
          startedAt: (previous && previous.startedAt) || payload.at || new Date().toISOString(),
        }
        if (index >= 0) run.steps[index] = node
        else run.steps.push(node)
      }
      run.steps.sort((a, b) => a.index - b.index)
    }
    emit()
  }
}
