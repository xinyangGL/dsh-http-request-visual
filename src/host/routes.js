// Raw Node request handler for the plugin's web surface. It is registered as
// a prefix route at /api/dsh-http-visual and deliberately has no CORS support:
// cross-origin browsers get 403, the same policy as the reference plugin.

import { existsSync, readFileSync } from 'node:fs'
import { StoreError, loadStore, publicEnvironment, publicHistory, publicRequest, publicRunSummary, publicStore, storeStats, subscribe, takeNotices } from './store.js'
import { clearLive, liveSnapshot, subscribeLive, undoClearLive } from './live.js'
import { createSseWriter } from './sse.js'
import {
  activateEnvironment,
  applySuggestion,
  bootstrapInfo,
  clearHistory,
  createCollection,
  contextSummary,
  createCase,
  createEnvironment,
  createRequest,
  createSuite,
  deleteCase,
  deleteCollection,
  deleteEnvironment,
  deleteProject,
  deleteRequest,
  deleteSuite,
  ensureProjectByCwd,
  getCase,
  getSuite,
  importCollection,
  listCases,
  listRequests,
  listSuites,
  performSend,
  suggestAssets,
  promoteHistory,
  replayHistory,
  renameProject,
  resolvedProjectForCwd,
  updateCase,
  updateCollection,
  updateEnvironment,
  updateProjectSettings,
  updateRequest,
  updateSuite,
} from './service.js'
import { parseCurl, toCurl } from './curl.js'
import { buildSessionReport, collectEvidence, sessionReportHtml, sessionReportMarkdown } from './session-report.js'
import { buildWorkspaceExport, serializeWorkspaceExport } from './workspace-export.js'
import { buildContractMarkdown } from './contract-doc.js'
import { findProject } from './projects.js'
import {
  cancelRun,
  clearFlowRuns,
  createFlow,
  deleteFlow,
  getFlowRun,
  getRunEvents,
  getRunReport,
  getRunSnapshot,
  listActiveRuns,
  listFlowRuns,
  listFlows,
  listRuns,
  recoverInterruptedRuns,
  runFlow,
  startCaseRun,
  startRun,
  startSuiteRun,
  subscribeRunEvents,
  updateFlow,
} from './flows.js'
import { VERSION, ROUTE_PREFIX } from './version.js'
import { str } from './util.js'

const JSON_LIMIT = 8 * 1024 * 1024
const MAX_SSE = 20
const CLIENT_FILE = new URL('../../client.js', import.meta.url)

function writeJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  res.end(body)
}

function writeText(res, status, body, contentType, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  res.end(body)
}


function safeFileName(value, fallback) {
  const text = String(value || '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return text === '' ? fallback : text.slice(0, 80)
}

function methodNotAllowed(res, allow) {
  writeJson(res, 405, { ok: false, error: 'method not allowed', code: 'method_not_allowed' }, { allow })
}

function allowedHost(req) {
  const raw = String(req.headers.host || '').toLowerCase()
  if (raw === '') return false
  const host = raw.startsWith('[') ? raw.slice(1, raw.indexOf(']')) : raw.split(':')[0]
  const allowed = new Set(['127.0.0.1', 'localhost', '::1'])
  for (const item of String(process.env.DSH_HTTP_VISUAL_ALLOWED_HOSTS || '').split(',')) {
    const value = item.trim().toLowerCase()
    if (value !== '') allowed.add(value)
  }
  return allowed.has(host)
}

function hasWriteHeader(req) {
  return req.headers['x-dsh-http-visual'] === '1'
}

function sameOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined || origin === null || origin === '') return true
  const host = req.headers.host
  if (host === undefined || host === '') return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

async function readJson(req) {
  const declared = Number(req.headers['content-length'] || 0)
  if (Number.isFinite(declared) && declared > JSON_LIMIT) {
    throw new StoreError('payload_too_large', '请求体超过 8MB', 413)
  }
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > JSON_LIMIT) throw new StoreError('payload_too_large', '请求体超过 8MB', 413)
    chunks.push(chunk)
  }
  if (total === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new StoreError('invalid_json', '请求体不是合法 JSON', 400)
  }
}

function suffixOf(rawUrl) {
  const path = String(rawUrl || '/').split('?')[0]
  const suffix = path.slice(ROUTE_PREFIX.length).replace(/\/+$/, '')
  return suffix === '' ? '/' : suffix
}

function queryOf(rawUrl) {
  return new URL(String(rawUrl || '/'), 'http://localhost').searchParams
}

function parseHistoryOk(raw) {
  if (raw === null || raw === '') return null
  const value = String(raw).toLowerCase()
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  throw new StoreError('invalid_ok', 'ok 只能是 true/false/1/0', 400)
}

function parseHistorySince(raw) {
  if (raw === null || raw === '') return 0
  const numeric = Number(raw)
  if (Number.isFinite(numeric) && numeric > 0) return numeric
  const parsed = Date.parse(String(raw))
  if (Number.isNaN(parsed)) throw new StoreError('invalid_since', 'since 需要 ISO 时间或毫秒时间戳', 400)
  return parsed
}

function historySearchText(entry) {
  const request = entry.request !== null && typeof entry.request === 'object' ? entry.request : {}
  const parts = [entry.id, entry.callId, entry.requestId, entry.url, entry.method, request.name, request.method, request.url, String(entry.status), entry.sessionId, entry.source]
  return parts.filter((value) => typeof value === 'string').join(' ').toLowerCase()
}

function historyMatches(entry, filters) {
  if (filters.sessionId !== '' && entry.sessionId !== filters.sessionId) return false
  if (filters.callId !== '' && entry.callId !== filters.callId) return false
  if (filters.requestId !== '' && entry.requestId !== filters.requestId) return false
  if (filters.source !== '' && entry.source !== filters.source) return false
  if (filters.ok !== null && entry.ok !== filters.ok) return false
  if (filters.q !== '' && !historySearchText(entry).includes(filters.q.toLowerCase())) return false
  if (filters.since > 0) {
    const at = Date.parse(entry.createdAt)
    if (!Number.isFinite(at) || at < filters.since) return false
  }
  return true
}

function decodeId(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

let eventSeq = 0
const eventLog = []
const EVENT_LOG_MAX = 500

function recordEvent(type, data) {
  eventSeq += 1
  const id = String(eventSeq)
  eventLog.push({ id, type, data })
  if (eventLog.length > EVENT_LOG_MAX) eventLog.splice(0, eventLog.length - EVENT_LOG_MAX)
  return id
}

function handleEvents(req, res, clients) {
  const projectId = queryOf(req.url).get('projectId') || ''
  const inProject = (event) => projectId === '' || (event && event.projectId === projectId)
  if (clients.size >= MAX_SSE) {
    writeJson(res, 503, { ok: false, error: 'too many event streams', code: 'too_many_streams' })
    return
  }
  const store = loadStore()
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  if (typeof res.flushHeaders === 'function') res.flushHeaders()

  let closed = false
  let writer = null
  let heartbeat = null
  let unsubscribe = () => {}
  let unsubscribeRuns = () => {}
  let unsubscribeLive = () => {}
  function cleanup() {
    if (closed) return
    closed = true
    if (heartbeat !== null) clearInterval(heartbeat)
    unsubscribe()
    unsubscribeRuns()
    unsubscribeLive()
    clients.delete(cleanup)
    if (writer !== null) writer.close()
    try {
      res.end()
    } catch {
      /* already gone */
    }
  }

  writer = createSseWriter(res, { maxQueueBytes: 64 * 1024, onOverflow: cleanup })
  writer.raw('retry: 2000\n\n')
  const lastEventId = Number(req.headers['last-event-id'])
  if (Number.isFinite(lastEventId) && lastEventId > 0) {
    const oldest = eventLog.length > 0 ? Number(eventLog[0].id) : eventSeq + 1
    writer.send('resync', {
      reason: lastEventId < oldest - 1 ? 'gap' : 'reconnect',
      lastEventId,
      oldestEventId: oldest,
      seq: eventSeq,
    })
  }
  writer.send('state', { revision: store.revision, domains: [], projectId: null, at: store.updatedAt })
  writer.send('runs', { runs: listActiveRuns(projectId) })
  writer.send('live', liveSnapshot(projectId))
  unsubscribe = subscribe((event) => {
    if (!writer.send('state', event, recordEvent('state', event))) cleanup()
  })
  unsubscribeRuns = subscribeRunEvents((event) => {
    if (!inProject(event)) return
    if (!writer.send('run', event, recordEvent('run', event))) cleanup()
  })
  unsubscribeLive = subscribeLive((event) => {
    if (!inProject(event)) return
    if (!writer.send('live', event, recordEvent('live', event))) cleanup()
  })
  heartbeat = setInterval(() => {
    if (!writer.comment('ping')) cleanup()
  }, 15000)
  if (typeof heartbeat.unref === 'function') heartbeat.unref()
  clients.add(cleanup)
  req.on('close', cleanup)
  res.on('error', cleanup)
}

export function createHandler(options = {}) {
  const clients = new Set()
  let recovered = false
  return async function handler(req, res) {
    if (!recovered) {
      recovered = true
      try {
        await recoverInterruptedRuns()
      } catch {
        /* recovery is best effort */
      }
    }
    try {
      if (!sameOrigin(req)) {
        writeJson(res, 403, { ok: false, error: 'forbidden: cross-origin', code: 'cross_origin' })
        return
      }
      // DNS rebinding makes Origin/Host checks insufficient on their own. The
      // Host header must name loopback (or an explicitly allowed host), and
      // state-changing requests must carry the plugin's own header.
      if (!allowedHost(req)) {
        writeJson(res, 403, { ok: false, error: 'forbidden: host not allowed', code: 'host_not_allowed' })
        return
      }
      const suffix = suffixOf(req.url)
      const query = queryOf(req.url)
      const method = String(req.method || 'GET').toUpperCase()
      if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && !hasWriteHeader(req)) {
        writeJson(res, 403, { ok: false, error: 'missing x-dsh-http-visual: 1', code: 'write_header_required' })
        return
      }

      if (suffix === '/health' && method === 'GET') {
        const store = loadStore()
        const stats = storeStats()
        writeJson(res, 200, {
          ok: true,
          name: 'dsh-http-request-visual',
          version: options.version || VERSION,
          revision: store.revision,
          uptime: Math.round(process.uptime()),
          store: { bytes: stats.bytes, projects: stats.projects, history: stats.history },
          sse: clients.size,
          clientBuilt: existsSync(CLIENT_FILE),
        })
        return
      }

      if (suffix === '/bootstrap' && method === 'GET') {
        const cwd = query.get('cwd') || ''
        let ensured = null
        if (query.get('ensure') === '1' && cwd !== '') {
          const current = resolvedProjectForCwd(cwd).project
          if (current !== null) {
            ensured = { project: current, created: false }
          } else {
            const result = await ensureProjectByCwd(cwd)
            ensured = { project: result.project, created: result.created === true }
          }
        }
        const info = bootstrapInfo(cwd)
        writeJson(res, 200, { ...info, ensured, version: options.version || VERSION, routePrefix: ROUTE_PREFIX })
        return
      }

      if (suffix === '/state' && method === 'GET') {
        const store = loadStore()
        const sinceRaw = query.get('since')
        const since = sinceRaw === null || sinceRaw === '' ? NaN : Number(sinceRaw)
        if (Number.isInteger(since) && since === store.revision) {
          res.writeHead(304, { 'cache-control': 'no-store' })
          res.end()
          return
        }
        writeJson(res, 200, { ok: true, revision: store.revision, state: publicStore(store) })
        return
      }

      if (suffix === '/live' && (method === 'GET' || method === 'DELETE')) {
        const projectId = query.get('projectId') || ''
        const sessionId = query.get('sessionId') || ''
        if (method === 'DELETE') {
          const result = clearLive({ projectId, sessionId })
          writeJson(res, 200, { ok: true, ...result, ...liveSnapshot(projectId) })
          return
        }
        writeJson(res, 200, { ok: true, ...liveSnapshot(projectId) })
        return
      }

      if (suffix === '/live/undo' && method === 'POST') {
        const result = undoClearLive({ projectId: query.get('projectId') || '', sessionId: query.get('sessionId') || '' })
        writeJson(res, 200, { ok: true, ...result, ...liveSnapshot(query.get('projectId') || '') })
        return
      }

      if (suffix === '/events' && method === 'GET') {
        handleEvents(req, res, clients)
        return
      }

      let match = null

      if (suffix === '/projects') {
        if (method === 'GET') {
          const store = loadStore()
          writeJson(res, 200, { ok: true, revision: store.revision, projects: store.projects })
          return
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const path = str(body.cwd, str(body.path, ''))
          if (path === '') {
            writeJson(res, 400, { ok: false, error: 'cwd or path is required', code: 'cwd_required' })
            return
          }
          const ensured = await ensureProjectByCwd(path)
          let project = ensured.project
          if (str(body.name, '') !== '') {
            const renamed = await renameProject(project.id, body.name)
            project = renamed.project
          }
          writeJson(res, 200, { ok: true, project, created: ensured.created })
          return
        }
        methodNotAllowed(res, 'GET, POST')
        return
      }

      match = /^\/projects\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'PATCH') {
          const body = await readJson(req)
          let updated = body.name === undefined || body.name === null ? null : await renameProject(id, body.name)
          if (body.settings !== undefined || body.captureBodyBytes !== undefined || body.sensitiveHeaders !== undefined || body.retention !== undefined) {
            const settings = await updateProjectSettings(id, body.settings && typeof body.settings === 'object' ? body.settings : {
              captureBodyBytes: body.captureBodyBytes,
              sensitiveHeaders: body.sensitiveHeaders,
              retention: body.retention,
            })
            updated = { project: settings.project, revision: settings.revision }
          }
          if (updated === null) updated = await updateProjectSettings(id, {})
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          if (query.get('confirm') !== '1') {
            writeJson(res, 400, { ok: false, error: 'confirm=1 is required', code: 'confirm_required' })
            return
          }
          const deleted = await deleteProject(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'PATCH, DELETE')
        return
      }

      if (suffix === '/collections') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const created = await createCollection(body.projectId || body.project, { ...body, cwd: body.cwd })
        writeJson(res, 200, { ok: true, ...created })
        return
      }

      match = /^\/collections\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await updateCollection(id, body)
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          const deleted = await deleteCollection(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'PATCH, DELETE')
        return
      }

      if (suffix === '/requests') {
        if (method === 'GET') {
          const projectId = query.get('projectId') || ''
          const requests = listRequests(projectId, query.get('query') || '', Number(query.get('limit')) || 200)
          writeJson(res, 200, { ok: true, requests })
          return
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const created = await createRequest({
            projectRef: body.projectId || body.project,
            cwd: body.cwd,
            input: body,
            sessionId: body.sessionId || '',
            onDuplicate: body.onDuplicate === 'rename' ? 'rename' : 'error',
          })
          writeJson(res, 200, { ok: true, ...created })
          return
        }
        methodNotAllowed(res, 'GET, POST')
        return
      }

      match = /^\/requests\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'GET') {
          const snapshot = loadStore()
          const request = snapshot.requests.find((item) => item.id === id)
          if (!request) throw new StoreError('request_not_found', '请求不存在', 404)
          writeJson(res, 200, { ok: true, request: publicRequest(request, snapshot) })
          return
        }
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await updateRequest(id, body)
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          const deleted = await deleteRequest(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'GET, PATCH, DELETE')
        return
      }

      match = /^\/requests\/([^/]+)\/duplicate$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const store = loadStore()
        const existing = store.requests.find((item) => item.id === id)
        if (existing === undefined) throw new StoreError('request_not_found', '请求不存在: ' + id, 404)
        const created = await createRequest({
          projectRef: existing.projectId,
          input: {
            ...existing,
            id: undefined,
            name: str(body.name, existing.name + ' 副本'),
            onDuplicate: 'rename',
          },
          onDuplicate: 'rename',
        })
        writeJson(res, 200, { ok: true, ...created })
        return
      }

      if (suffix === '/environments') {
        if (method === 'GET') {
          const store = loadStore()
          writeJson(res, 200, { ok: true, environments: store.environments.map(publicEnvironment), revision: store.revision })
          return
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const created = await createEnvironment(body.projectId || body.project, body, body.cwd)
          writeJson(res, 200, { ok: true, ...created })
          return
        }
        methodNotAllowed(res, 'GET, POST')
        return
      }

      match = /^\/environments\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await updateEnvironment(id, body)
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          const deleted = await deleteEnvironment(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'PATCH, DELETE')
        return
      }

      if (suffix === '/environments/active') {
        if (method !== 'DELETE') {
          methodNotAllowed(res, 'DELETE')
          return
        }
        const projectId = url.searchParams.get('projectId') || ''
        if (projectId === '') throw new StoreError('project_required', 'projectId 不能为空', 400)
        const cleared = await activateEnvironment(projectId, '')
        writeJson(res, 200, { ok: true, ...cleared })
        return
      }

      match = /^\/environments\/([^/]+)\/activate$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const store = loadStore()
        const environment = store.environments.find((item) => item.id === id)
        if (environment === undefined) throw new StoreError('environment_not_found', '环境不存在: ' + id, 404)
        const projectId = body.projectId || environment.projectId || ''
        const activated = await activateEnvironment(projectId, id)
        writeJson(res, 200, { ok: true, ...activated })
        return
      }

      if (suffix === '/send') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const out = await performSend({
          requestId: body.requestId,
          request: body.request,
          projectRef: body.projectId || body.project,
          cwd: body.cwd,
          environment: body.environment || body.environmentId,
          variables: body.variables,
          timeoutMs: body.timeoutMs,
          followRedirects: body.followRedirects,
          verifyTls: body.verifyTls,
          allowPrivateNetwork: body.allowPrivateNetwork,
          source: 'panel',
          sessionId: body.sessionId || '',
          save: body.save,
          dryRun: body.dryRun === true,
          idempotencyKey: body.idempotencyKey,
        })
        writeJson(res, 200, {
          ok: out.result.ok,
          result: out.result,
          callId: out.callId,
          historyId: out.historyId,
          project: out.project,
          revision: out.revision,
          savedRequest: out.savedRequest,
          dryRun: out.dryRun === true,
          idempotent: out.idempotent === true,
          reused: out.result && out.result.reused === true,
        })
        return
      }

      if (suffix === '/history' && method === 'GET') {
        const store = loadStore()
        const ref = query.get('projectId') || query.get('project') || ''
        const resolved = ref === '' ? null : findProject(store, ref)
        const projectId = resolved === null ? ref : resolved.id
        const limit = Math.min(Math.max(Number(query.get('limit')) || 200, 1), 1000)
        const filters = {
          sessionId: query.get('sessionId') || '',
          callId: query.get('callId') || '',
          requestId: query.get('requestId') || '',
          source: query.get('source') || '',
          q: (query.get('q') || '').slice(0, 200),
          ok: parseHistoryOk(query.get('ok')),
          since: parseHistorySince(query.get('since')),
        }
        const matched = store.history
          .filter((entry) => projectId === '' || entry.projectId === projectId)
          .filter((entry) => historyMatches(entry, filters))
        const total = matched.length
        const list = matched
          .slice()
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .slice(0, limit)
          .map((entry) => publicHistory(entry, store))
        writeJson(res, 200, { ok: true, revision: store.revision, total, hasMore: total > limit, history: list })
        return
      }

      if (suffix === '/evidence' && method === 'GET') {
        const store = loadStore()
        const ref = query.get('projectId') || query.get('project') || ''
        const resolved = ref === '' ? null : findProject(store, ref)
        const projectId = resolved === null ? ref : resolved.id
        const sessionId = query.get('sessionId') || ''
        const limit = Math.min(Math.max(Number(query.get('limit')) || 200, 1), 500)
        const history = store.history
          .filter((entry) => projectId === '' || entry.projectId === projectId)
          .filter((entry) => sessionId === '' || entry.sessionId === sessionId)
          .slice()
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .slice(0, limit)
          .map((entry) => publicHistory(entry, store))
        const runs = (Array.isArray(store.flowRuns) ? store.flowRuns : [])
          .filter((run) => projectId === '' || run.projectId === projectId)
          .filter((run) => sessionId === '' || run.sessionId === sessionId)
          .slice()
          .sort((a, b) => String(b.startedAt || b.createdAt || '').localeCompare(String(a.startedAt || a.createdAt || '')))
          .slice(0, limit)
          .map(publicRunSummary)
        res.setHeader('cache-control', 'no-store')
        writeJson(res, 200, {
          ok: true,
          version: 1,
          exportedAt: new Date().toISOString(),
          project: resolved === null ? null : { id: resolved.id, name: resolved.name },
          sessionId,
          counts: { history: history.length, runs: runs.length },
          history,
          runs,
        })
        return
      }

      if (suffix === '/evidence/report' && method === 'GET') {
        const store = loadStore()
        const ref = query.get('projectId') || query.get('project') || ''
        const resolved = ref === '' ? null : findProject(store, ref)
        if (ref !== '' && resolved === null) {
          throw new StoreError('project_not_found', '项目不存在: ' + ref, 404)
        }
        const projectId = resolved === null ? ref : resolved.id
        const sessionId = query.get('sessionId') || ''
        if (projectId === '' && sessionId === '') {
          throw new StoreError('project_required', '证据报告需要 projectId 或 sessionId；请指定项目，或按会话导出', 400)
        }
        const limit = Math.min(Math.max(Number(query.get('limit')) || 200, 1), 500)
        const format = query.get('format') === 'html' ? 'html' : 'md'
        const report = buildSessionReport(store, { projectId, sessionId, limit })
        const name = 'api-console-evidence-' + safeFileName(projectId || 'all', 'all') + '-' + safeFileName(sessionId || 'all', 'all') + '.' + format
        const body = format === 'html' ? sessionReportHtml(report) : sessionReportMarkdown(report)
        writeText(res, 200, body, format === 'html' ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8', {
          'content-disposition': 'attachment; filename="' + name + '"',
        })
        return
      }

      if (suffix === '/workspace/export' && method === 'GET') {
        const store = loadStore()
        const ref = query.get('projectId') || query.get('project') || ''
        const resolved = ref === '' ? null : findProject(store, ref)
        if (resolved === null) {
          throw new StoreError('project_required', 'export 需要 projectId 或 project', 400)
        }
        const payload = buildWorkspaceExport(store, { projectId: resolved.id })
        const body = serializeWorkspaceExport(payload)
        const name = 'workspace-' + safeFileName(resolved.name || resolved.id, 'project') + '.json'
        writeText(res, 200, body, 'application/json; charset=utf-8', {
          'content-disposition': 'attachment; filename="' + name + '"',
        })
        return
      }

      if (suffix === '/contract/export' && method === 'GET') {
        const store = loadStore()
        const ref = query.get('projectId') || query.get('project') || ''
        if (ref === '') throw new StoreError('project_required', '导出接口文档需要 projectId 或 project', 400)
        const project = findProject(store, ref)
        if (project === null) throw new StoreError('project_not_found', '项目不存在: ' + ref, 404)
        const doc = buildContractMarkdown(store, { projectId: project.id })
        writeText(res, 200, doc.markdown, 'text/markdown; charset=utf-8', {
          'content-disposition': 'attachment; filename="' + doc.filename + '"',
        })
        return
      }

      if (suffix === '/history' && method === 'DELETE') {
        const store = loadStore()
        const ref = query.get('projectId') || query.get('project') || ''
        const resolved = ref === '' ? null : findProject(store, ref)
        const projectId = resolved === null ? ref : resolved.id
        if (projectId === '' && query.get('all') !== '1') {
          writeJson(res, 400, { ok: false, error: 'projectId or all=1 is required', code: 'scope_required' })
          return
        }
        const removed = await clearHistory(projectId)
        writeJson(res, 200, { ok: true, ...removed })
        return
      }

      match = /^\/history\/([^/]+)\/replay$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const out = await replayHistory(id, { ...body, source: 'panel' })
        writeJson(res, 200, {
          ok: out.result.ok,
          result: out.result,
          callId: out.callId,
          historyId: out.historyId,
          project: out.project,
          revision: out.revision,
          replay: out.replay,
        })
        return
      }

      match = /^\/history\/([^/]+)\/promote$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const promoted = await promoteHistory(id, body)
        writeJson(res, 200, { ok: true, ...promoted })
        return
      }

      if (suffix === '/curl') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const parsed = parseCurl(str(body.command, str(body.text, '')))
        writeJson(res, parsed.ok ? 200 : 400, parsed)
        return
      }

      if (suffix === '/curl/export') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const curl = toCurl(body.request || {}, {
          redact: body.redact === true,
          verifyTls: body.verifyTls,
          followRedirects: body.followRedirects,
          timeoutMs: body.timeoutMs,
        })
        writeJson(res, 200, { ok: true, curl })
        return
      }

      if (suffix === '/import/postman') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const imported = await importCollection({
          collection: body.collection,
          projectId: body.projectId || body.project,
          cwd: body.cwd,
          importVariables: body.importVariables,
        })
        writeJson(res, 200, { ok: true, ...imported })
        return
      }

      if (suffix === '/cases') {
        if (method === 'GET') {
          const projectId = query.get('projectId') || ''
          const store = loadStore()
          writeJson(res, 200, {
            ok: true,
            revision: store.revision,
            cases: listCases(projectId, query.get('query') || '', Number(query.get('limit')) || 100),
          })
          return
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const created = await createCase({
            projectRef: body.projectId || body.project,
            cwd: body.cwd,
            input: body,
            sessionId: body.sessionId || '',
          })
          writeJson(res, 200, { ok: true, ...created })
          return
        }
        methodNotAllowed(res, 'GET, POST')
        return
      }

      match = /^\/cases\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'GET') {
          writeJson(res, 200, { ok: true, case: getCase(id) })
          return
        }
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await updateCase(id, body)
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          const deleted = await deleteCase(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'GET, PATCH, DELETE')
        return
      }

      match = /^\/cases\/([^/]+)\/run$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const started = await startCaseRun({
          caseId: id,
          variables: body.variables,
          environment: body.environment || body.environmentId,
          source: body.source === 'agent' ? 'agent' : 'panel',
          sessionId: body.sessionId || '',
        })
        writeJson(res, 202, {
          ok: true,
          runId: started.runId,
          run: started.run,
          revision: started.revision,
          eventsUrl: ROUTE_PREFIX + '/runs/' + encodeURIComponent(started.runId) + '/events',
        })
        return
      }

      if (suffix === '/suites') {
        if (method === 'GET') {
          const projectId = query.get('projectId') || ''
          const store = loadStore()
          writeJson(res, 200, {
            ok: true,
            revision: store.revision,
            suites: listSuites(projectId, query.get('query') || '', Number(query.get('limit')) || 100),
          })
          return
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const created = await createSuite({
            projectRef: body.projectId || body.project,
            cwd: body.cwd,
            input: body,
            sessionId: body.sessionId || '',
          })
          writeJson(res, 200, { ok: true, ...created })
          return
        }
        methodNotAllowed(res, 'GET, POST')
        return
      }

      match = /^\/suites\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'GET') {
          writeJson(res, 200, { ok: true, suite: getSuite(id) })
          return
        }
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await updateSuite(id, body)
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          const deleted = await deleteSuite(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'GET, PATCH, DELETE')
        return
      }

      match = /^\/suites\/([^/]+)\/run$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const started = await startSuiteRun({
          suiteId: id,
          select: body.select,
          caseId: body.caseId || body.case,
          tag: body.tag,
          variables: body.variables,
          environment: body.environment || body.environmentId,
          stopOnFailure: body.stopOnFailure,
          source: body.source === 'agent' ? 'agent' : 'panel',
          sessionId: body.sessionId || '',
        })
        writeJson(res, 202, {
          ok: true,
          runId: started.runId,
          run: started.run,
          revision: started.revision,
          eventsUrl: ROUTE_PREFIX + '/runs/' + encodeURIComponent(started.runId) + '/events',
        })
        return
      }


      if (suffix === '/context') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const projectId = query.get('projectId') || ''
        if (projectId === '') {
          writeJson(res, 400, { ok: false, error: '需要 projectId', code: 'project_required' })
          return
        }
        writeJson(res, 200, { ok: true, ...contextSummary(projectId) })
        return
      }

      if (suffix === '/suggestions') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const projectId = query.get('projectId') || ''
        if (projectId === '') {
          writeJson(res, 400, { ok: false, error: '需要 projectId', code: 'project_required' })
          return
        }
        writeJson(res, 200, { ok: true, ...suggestAssets(projectId) })
        return
      }

      if (suffix === '/suggestions/apply') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        writeJson(res, 200, { ok: true, ...(await applySuggestion(body)) })
        return
      }

      if (suffix === '/runs') {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const store = loadStore()
        writeJson(res, 200, {
          ok: true,
          revision: store.revision,
          runs: listRuns({
            projectId: query.get('projectId') || '',
            targetKind: query.get('targetKind') || '',
            status: query.get('status') || '',
            suiteId: query.get('suiteId') || '',
            flowId: query.get('flowId') || '',
            limit: Number(query.get('limit')) || 20,
          }),
        })
        return
      }

      match = /^\/runs\/([^/]+)\/report$/.exec(suffix)
      if (match !== null) {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const id = decodeId(match[1])
        const report = getRunReport(id, query.get('format') || 'json')
        writeJson(res, 200, { ok: true, report })
        return
      }

      if (suffix === '/flows') {
        if (method === 'GET') {
          const projectId = query.get('projectId') || ''
          const store = loadStore()
          writeJson(res, 200, { ok: true, revision: store.revision, flows: listFlows(projectId) })
          return
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const created = await createFlow({
            projectRef: body.projectId || body.project,
            cwd: body.cwd,
            input: body,
            sessionId: body.sessionId || '',
          })
          writeJson(res, 200, { ok: true, ...created })
          return
        }
        methodNotAllowed(res, 'GET, POST')
        return
      }

      match = /^\/flows\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await updateFlow(id, body)
          writeJson(res, 200, { ok: true, ...updated })
          return
        }
        if (method === 'DELETE') {
          const deleted = await deleteFlow(id)
          writeJson(res, 200, { ok: true, ...deleted })
          return
        }
        methodNotAllowed(res, 'PATCH, DELETE')
        return
      }

      match = /^\/flows\/([^/]+)\/run$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const body = await readJson(req)
        const out = await runFlow({
          flowId: id,
          variables: body.variables,
          environment: body.environment || body.environmentId,
          stopOnFailure: body.stopOnFailure,
          source: body.source === 'agent' ? 'agent' : 'panel',
          sessionId: body.sessionId || '',
        })
        writeJson(res, 200, {
          ok: out.run.status === 'passed',
          run: out.run,
          flow: out.flow,
          project: out.project,
          revision: out.revision,
        })
        return
      }

      match = /^\/flows\/([^/]+)\/runs$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'POST') {
          const body = await readJson(req)
          const started = await startRun({
            flowId: id,
            variables: body.variables,
            environment: body.environment || body.environmentId,
            stopOnFailure: body.stopOnFailure,
            source: body.source === 'agent' ? 'agent' : 'panel',
            sessionId: body.sessionId || '',
          })
          writeJson(res, 202, {
            ok: true,
            runId: started.runId,
            run: started.run,
            flow: started.flow,
            project: started.project,
            revision: started.revision,
            eventsUrl: ROUTE_PREFIX + '/runs/' + encodeURIComponent(started.runId) + '/events',
          })
          return
        }
        if (method === 'GET') {
          const store = loadStore()
          writeJson(res, 200, {
            ok: true,
            revision: store.revision,
            runs: listFlowRuns(id, Number(query.get('limit')) || 20),
          })
          return
        }
        if (method === 'DELETE') {
          const cleared = await clearFlowRuns(id)
          writeJson(res, 200, { ok: true, ...cleared })
          return
        }
        methodNotAllowed(res, 'GET, POST, DELETE')
        return
      }

      match = /^\/runs\/active$/.exec(suffix)
      if (match !== null) {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const store = loadStore()
        writeJson(res, 200, {
          ok: true,
          revision: store.revision,
          runs: listActiveRuns(query.get('projectId') || ''),
        })
        return
      }

      match = /^\/runs\/([^/]+)\/events$/.exec(suffix)
      if (match !== null) {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const id = decodeId(match[1])
        const data = getRunEvents(id, Number(query.get('after')) || 0)
        if (data === null) {
          writeJson(res, 404, { ok: false, error: '运行记录不存在: ' + id, code: 'run_not_found' })
          return
        }
        writeJson(res, 200, { ok: true, ...data })
        return
      }

      match = /^\/runs\/([^/]+)\/cancel$/.exec(suffix)
      if (match !== null) {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const id = decodeId(match[1])
        const out = cancelRun(id)
        writeJson(res, 202, { ok: true, ...out })
        return
      }

      match = /^\/runs\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        if (method !== 'GET') {
          methodNotAllowed(res, 'GET')
          return
        }
        const id = decodeId(match[1])
        const live = getRunSnapshot(id)
        writeJson(res, 200, { ok: true, run: live || getFlowRun(id), live: live !== null })
        return
      }

      writeJson(res, 404, { ok: false, error: 'not found', code: 'not_found', path: suffix })
    } catch (error) {
      const known = error instanceof StoreError
      const status = known ? error.status : 500
      const code = known ? error.code : 'internal_error'
      const details = known ? error.details : null
      if (!res.headersSent) {
        writeJson(res, status, {
          ok: false,
          error: String(error && error.message ? error.message : error),
          code,
          details: details || null,
        })
      } else {
        try {
          res.end()
        } catch {
          /* ignore */
        }
      }
    }
  }
}
