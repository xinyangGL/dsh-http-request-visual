// Operations shared by the web routes and the three agent tools. Keeping the
// write paths here guarantees that both surfaces produce identical records and
// use the same single-writer queue.

import {
  StoreError,
  activeEnvironmentId,
  appendHistory,
  findCollection,
  findEnvironment,
  findRequest,
  loadStore,
  mutate,
  newRequest,
  normalizeRequest,
  publicEnvironment,
  publicHistory,
  publicRequest,
  publicStore,
  setActiveEnvironment,
  storeStats,
  takeNotices,
} from './store.js'
import {
  displayNameForCwd,
  ensureProject,
  findProject,
  normalizeCwd,
  resolveSessionCwd,
} from './projects.js'
import { randomUUID } from 'node:crypto'
import { clone, isObject, isSensitiveHeader, nextOrder, normalizeRows, normalizeVariableRows, nowIso, redactHeaderValue, str, uniqueName } from './util.js'
import { executeRequest, historyResponseSample } from './engine.js'
import { importPostman } from './postman.js'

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

export function listRequests(projectId, query = '', limit = 100) {
  const store = loadStore()
  const needle = String(query || '').trim().toLowerCase()
  let list = store.requests
  if (projectId) {
    const project = projectOrThrow(store, projectId)
    list = list.filter((request) => request.projectId === project.id)
  }
  if (needle !== '') {
    list = list.filter((request) => (
      request.name.toLowerCase().includes(needle)
      || request.url.toLowerCase().includes(needle)
      || request.method.toLowerCase().includes(needle)
    ))
  }
  list = list.slice().sort((a, b) => {
    const ca = a.collectionId || ''
    const cb = b.collectionId || ''
    if (ca !== cb) return ca.localeCompare(cb)
    return (a.order || 0) - (b.order || 0)
  })
  return list.slice(0, limit).map(publicRequest)
}

function buildHistory(projectId, request, requestId, result, source, sessionId) {
  return {
    projectId,
    requestId: requestId || null,
    source,
    sessionId: sessionId || '',
    method: request.method,
    url: request.url,
    status: result.response ? result.response.status : null,
    ms: result.timing ? result.timing.ms : 0,
    size: result.response ? result.response.size : 0,
    ok: result.ok === true,
    error: result.error || null,
    request: result.historyRequest || request,
    response: historyResponseSample(result),
    assertions: result.assertions,
  }
}

export async function performSend(options) {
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
  } = options
  let request
  let project
  if (requestId) {
    const store = loadStore()
    const found = findRequest(store, requestId)
    if (found === null) throw new StoreError('request_not_found', '请求不存在: ' + requestId, 404)
    request = clone(found)
    project = projectOrThrow(store, request.projectId)
    if (requestInput && typeof requestInput === 'object') {
      const merged = preserveMasked(request, requestInput)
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
  const store = loadStore()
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
    signal,
  })
  const recorded = await mutate((draft) => {
    const entry = appendHistory(draft, buildHistory(project.id, request, requestId, result, source, sessionId))
    return { historyId: entry.id, revision: draft.revision }
  }, { domains: ['history'], projectId: project.id })
  let savedRequest = null
  let savedRevision = recorded.revision
  if (save) {
    const saveOptions = save === true ? {} : save
    const saved = await createRequest({
      projectRef: project.id,
      input: {
        ...request,
        ...saveOptions,
        name: saveOptions.name || request.name || request.method + ' ' + request.url,
      },
      sessionId,
      onDuplicate: 'rename',
      source: source === 'agent' ? 'agent' : 'panel',
    })
    savedRequest = saved.request
    savedRevision = saved.revision
  }
  return {
    result,
    project,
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
    const request = normalizeRequest({
      ...payload,
      projectId: project.id,
      ownerSessionId: sessionId || '',
    })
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
      request: publicRequest(clone(request)),
      project: clone(project),
      revision: draft.revision,
      source,
    }
  }, { domains: ['requests'], projectId: null })
}

function preserveMasked(existing, incoming) {
  const next = { ...existing, ...incoming }
  if (incoming.auth !== undefined && existing.auth) {
    next.auth = { ...existing.auth, ...incoming.auth }
    if (incoming.auth.token === '***') next.auth.token = existing.auth.token
    if (incoming.auth.password === '***') next.auth.password = existing.auth.password
    if (incoming.auth.value === '***') next.auth.value = existing.auth.value
  }
  if (Array.isArray(incoming.headers) && Array.isArray(existing.headers)) {
    next.headers = incoming.headers.map((row) => {
      if (isObject(row) && isSensitiveHeader(row.key)) {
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
      if (variable.masked === true && (variable.value === '' || variable.value === undefined)) {
        const previous = existing.variables.find((item) => item.key === variable.key)
        return previous === undefined ? variable : { ...variable, value: previous.value }
      }
      return variable
    }))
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
      throw new StoreError('conflict', '请求已被其他会话修改', 409, { current: publicRequest(existing) })
    }
    const merged = preserveMasked(existing, clean)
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
    normalized.rev = existing.rev + 1
    normalized.updatedAt = nowIso()
    const index = draft.requests.findIndex((item) => item.id === id)
    draft.requests[index] = normalized
    return { request: publicRequest(clone(normalized)), revision: draft.revision }
  }, { domains: ['requests'], projectId: null })
}

export async function deleteRequest(id) {
  return mutate((draft) => {
    const index = draft.requests.findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('request_not_found', '请求不存在: ' + id, 404)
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

export async function deleteProject(id) {
  return mutate((draft) => {
    const index = draft.projects.findIndex((item) => item.id === id)
    if (index === -1) throw new StoreError('project_not_found', '项目不存在: ' + id, 404)
    draft.projects.splice(index, 1)
    draft.collections = draft.collections.filter((item) => item.projectId !== id)
    draft.requests = draft.requests.filter((item) => item.projectId !== id)
    draft.environments = draft.environments.filter((item) => item.projectId !== id)
    draft.flows = draft.flows.filter((item) => item.projectId !== id)
    draft.flowRuns = draft.flowRuns.filter((item) => item.projectId !== id)
    draft.history = draft.history.filter((item) => item.projectId !== id)
    delete draft.graphs[id]
    delete draft.settings.activeEnvironmentByProject[id]
    return { deleted: id, revision: draft.revision }
  }, { domains: ['projects', 'projects-deleted'] })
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
    if (Array.isArray(patch.variables)) {
      environment.variables = normalizeVariableRows(patch.variables.map((variable) => {
        if (variable.masked === true && (variable.value === '' || variable.value === undefined)) {
          const previous = environment.variables.find((item) => item.key === variable.key)
          return previous === undefined ? variable : { ...variable, value: previous.value }
        }
        return variable
      }))
    }
    environment.updatedAt = nowIso()
    environment.rev += 1
    return { environment: publicEnvironment(clone(environment)), revision: draft.revision }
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

export async function promoteHistory(id, input = {}) {
  return mutate((draft) => {
    const entry = draft.history.find((item) => item.id === id)
    if (entry === undefined) throw new StoreError('history_not_found', '历史不存在: ' + id, 404)
    const project = draft.projects.find((item) => item.id === entry.projectId)
    if (project === undefined) throw new StoreError('project_not_found', '历史所属项目已删除', 404)
    const source = entry.request || {}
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
    return { request: publicRequest(clone(created)), revision: draft.revision }
  }, { domains: ['requests'] })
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
