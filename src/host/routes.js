// Raw Node request handler for the plugin's web surface. It is registered as
// a prefix route at /api/dsh-http-visual and deliberately has no CORS support:
// cross-origin browsers get 403, the same policy as the reference plugin.

import { existsSync, readFileSync } from 'node:fs'
import { StoreError, loadStore, publicHistory, publicRequest, publicStore, storeStats, subscribe, takeNotices } from './store.js'
import { clearLive, liveSnapshot, subscribeLive } from './live.js'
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
  renameProject,
  resolvedProjectForCwd,
  updateCase,
  updateCollection,
  updateEnvironment,
  updateRequest,
  updateSuite,
} from './service.js'
import { parseCurl, toCurl } from './curl.js'
import {
  addAnnotation,
  addMute,
  deleteAnnotation,
  getGraph,
  removeMute,
  updateAnnotation,
  updateLayout,
} from './graph.js'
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

function methodNotAllowed(res, allow) {
  writeJson(res, 405, { ok: false, error: 'method not allowed', code: 'method_not_allowed' }, { allow })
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

function decodeId(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function handleEvents(req, res, clients) {
  const projectId = queryOf(req.url).get('projectId') || ''
  const inProject = (event) => projectId === '' || (event && event.projectId === projectId)
  if (clients.size >= MAX_SSE) {
    writeJson(res, 503, { ok: false, error: 'too many event streams', code: 'too_many_streams' })
    return
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  if (typeof res.flushHeaders === 'function') res.flushHeaders()
  const send = (event, data) => {
    res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n')
  }
  const store = loadStore()
  res.write('retry: 2000\n\n')
  send('state', { revision: store.revision, domains: [], projectId: null, at: store.updatedAt })
  send('runs', { runs: listActiveRuns(projectId) })
  send('live', liveSnapshot(projectId))
  const unsubscribe = subscribe((event) => {
    try {
      send('state', event)
    } catch {
      cleanup()
    }
  })
  const unsubscribeRuns = subscribeRunEvents((event) => {
    if (!inProject(event)) return
    try {
      send('run', event)
    } catch {
      cleanup()
    }
  })
  const unsubscribeLive = subscribeLive((event) => {
    if (!inProject(event)) return
    try {
      send('live', event)
    } catch {
      cleanup()
    }
  })
  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n')
    } catch {
      cleanup()
    }
  }, 15000)
  if (typeof heartbeat.unref === 'function') heartbeat.unref()
  let closed = false
  const cleanup = () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    unsubscribe()
    unsubscribeRuns()
    unsubscribeLive()
    clients.delete(cleanup)
    try {
      res.end()
    } catch {
      /* already gone */
    }
  }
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
      const suffix = suffixOf(req.url)
      const query = queryOf(req.url)
      const method = String(req.method || 'GET').toUpperCase()

      if (suffix === '/health' && method === 'GET') {
        const store = loadStore()
        const stats = storeStats()
        writeJson(res, 200, {
          ok: true,
          name: 'dsh-http-request-visual',
          version: options.version || VERSION,
          revision: store.revision,
          uptime: Math.round(process.uptime()),
          store: { path: stats.path, bytes: stats.bytes, projects: stats.projects, history: stats.history },
          clientBuilt: existsSync(CLIENT_FILE),
        })
        return
      }

      if (suffix === '/bootstrap' && method === 'GET') {
        const info = bootstrapInfo(query.get('cwd') || '')
        writeJson(res, 200, { ...info, version: options.version || VERSION, routePrefix: ROUTE_PREFIX })
        return
      }

      if (suffix === '/state' && method === 'GET') {
        const store = loadStore()
        const since = Number(query.get('since'))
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

      if (suffix === '/events' && method === 'GET') {
        handleEvents(req, res, clients)
        return
      }

      let match = null

      if (suffix === '/graph' && method === 'GET') {
        const projectId = query.get('projectId') || query.get('project') || ''
        if (projectId === '') throw new StoreError('project_required', '需要 projectId', 400)
        writeJson(res, 200, { ok: true, ...getGraph(projectId) })
        return
      }

      if (suffix === '/graph/layout') {
        if (method !== 'PATCH') {
          methodNotAllowed(res, 'PATCH')
          return
        }
        const body = await readJson(req)
        const out = await updateLayout({
          projectId: body.projectId || body.project,
          moves: body.moves,
          baseLayoutRev: body.baseLayoutRev,
        })
        writeJson(res, 200, { ok: true, ...out })
        return
      }

      if (suffix === '/graph/annotations') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const out = await addAnnotation({
          projectId: body.projectId || body.project,
          annotation: body.annotation || body,
        })
        writeJson(res, 200, { ok: true, ...out })
        return
      }

      match = /^\/graph\/annotations\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'PATCH') {
          const body = await readJson(req)
          const out = await updateAnnotation(id, {
            projectId: body.projectId || body.project,
            patch: body.patch || body,
          })
          writeJson(res, 200, { ok: true, ...out })
          return
        }
        if (method === 'DELETE') {
          const out = await deleteAnnotation(id, {
            projectId: query.get('projectId') || query.get('project') || '',
          })
          writeJson(res, 200, { ok: true, ...out })
          return
        }
        methodNotAllowed(res, 'PATCH, DELETE')
        return
      }

      if (suffix === '/graph/mutes') {
        if (method !== 'POST') {
          methodNotAllowed(res, 'POST')
          return
        }
        const body = await readJson(req)
        const out = await addMute({
          projectId: body.projectId || body.project,
          key: body.key,
        })
        writeJson(res, 200, { ok: true, ...out })
        return
      }

      match = /^\/graph\/mutes\/(.+)$/.exec(suffix)
      if (match !== null) {
        if (method !== 'DELETE') {
          methodNotAllowed(res, 'DELETE')
          return
        }
        const key = decodeId(match[1])
        const out = await removeMute(key, {
          projectId: query.get('projectId') || query.get('project') || '',
        })
        writeJson(res, 200, { ok: true, ...out })
        return
      }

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
        methodNotAllowed(req.method === 'GET' ? 'GET, POST' : 'GET, POST')
        return
      }

      match = /^\/projects\/([^/]+)$/.exec(suffix)
      if (match !== null) {
        const id = decodeId(match[1])
        if (method === 'PATCH') {
          const body = await readJson(req)
          const updated = await renameProject(id, body.name)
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
          writeJson(res, 200, { ok: true, environments: store.environments, revision: store.revision })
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
        })
        writeJson(res, 200, {
          ok: out.result.ok,
          result: out.result,
          historyId: out.historyId,
          project: out.project,
          revision: out.revision,
          savedRequest: out.savedRequest,
        })
        return
      }

      if (suffix === '/history' && method === 'GET') {
        const store = loadStore()
        const projectId = query.get('projectId') || ''
        const limit = Math.min(Math.max(Number(query.get('limit')) || 200, 1), 1000)
        const list = store.history
          .filter((entry) => projectId === '' || entry.projectId === projectId)
          .slice()
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .slice(0, limit)
          .map(publicHistory)
        writeJson(res, 200, { ok: true, revision: store.revision, history: list })
        return
      }

      if (suffix === '/history' && method === 'DELETE') {
        const projectId = query.get('projectId') || ''
        if (projectId === '' && query.get('all') !== '1') {
          writeJson(res, 400, { ok: false, error: 'projectId or all=1 is required', code: 'scope_required' })
          return
        }
        const removed = await clearHistory(projectId)
        writeJson(res, 200, { ok: true, ...removed })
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
      const status = error instanceof StoreError ? error.status : 500
      const code = error instanceof StoreError ? error.code : 'internal_error'
      const details = error instanceof StoreError ? error.details : null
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
