// Project identity: a project is the normalized workspace directory of a
// session. The key is stable across case changes and path separators on
// Windows; the display name is only a label.

import { basename, resolve } from 'node:path'
import { realpathSync } from 'node:fs'
import { str, nowIso, newId } from './util.js'

export function normalizeCwd(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let value = raw.trim()
  if (value === '~') value = process.env.USERPROFILE || process.env.HOME || value
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    value = (process.env.USERPROFILE || process.env.HOME || '') + value.slice(1)
  }
  try {
    value = realpathSync.native(value)
  } catch {
    value = resolve(value)
  }
  value = value.replace(/\\/g, '/')
  if (/^[A-Za-z]:/.test(value)) value = value[0].toLowerCase() + value.slice(1)
  value = value.replace(/\/+$/, '')
  return value === '' ? '/' : value
}

export function displayNameForCwd(cwd) {
  const normalized = normalizeCwd(cwd)
  if (normalized === null) return '未归档'
  const base = basename(normalized)
  return base === '' ? normalized : base
}

export function projectKey(project) {
  return typeof project?.key === 'string' ? project.key : null
}

export function findProjectByCwd(store, cwd) {
  const key = normalizeCwd(cwd)
  if (key === null) return null
  return store.projects.find((project) => project.key === key) || null
}

export function findProject(store, ref) {
  if (typeof ref !== 'string' || ref.trim() === '') return null
  const value = ref.trim()
  const byId = store.projects.find((project) => project.id === value)
  if (byId !== undefined) return byId
  const lower = value.toLowerCase()
  const byName = store.projects.filter((project) => project.name.toLowerCase() === lower)
  if (byName.length === 1) return byName[0]
  const key = normalizeCwd(value)
  if (key !== null) {
    const byKey = store.projects.find((project) => project.key === key)
    if (byKey !== undefined) return byKey
  }
  return null
}

export function projectName(store, key, base) {
  const clean = str(base, '').trim() || '未命名项目'
  const taken = new Set()
  for (const project of store.projects) {
    if (project.key === key || project.path === null) continue
    taken.add(project.name.toLowerCase())
  }
  if (!taken.has(clean.toLowerCase())) return clean
  for (let i = 2; i < 1000; i += 1) {
    const candidate = clean + ' (' + i + ')'
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return clean + ' (' + Date.now() + ')'
}

export function createProject(store, options = {}) {
  const cwd = options.cwd === undefined || options.cwd === null ? null : normalizeCwd(options.cwd)
  const key = options.key === undefined ? cwd : options.key
  const project = {
    id: newId('p'),
    key,
    path: options.path === undefined ? (cwd === null ? null : cwd) : options.path,
    name: projectName(store, key, options.name || (cwd === null ? '未归档' : displayNameForCwd(cwd))),
    alias: null,
    kind: options.kind || 'workspace',
    status: options.status || 'active',
    createdAt: nowIso(),
    lastSeenAt: nowIso(),
    rev: 1,
  }
  store.projects.push(project)
  return project
}

export function ensureProject(store, cwd) {
  const existing = findProjectByCwd(store, cwd)
  if (existing !== null) {
    existing.lastSeenAt = nowIso()
    return { project: existing, created: false }
  }
  if (cwd === null || cwd === undefined || String(cwd).trim() === '') {
    const orphan = store.projects.find((project) => project.key === null && project.name === '未归档')
    if (orphan !== undefined) return { project: orphan, created: false }
    return { project: createProject(store, { cwd: null, key: null, name: '未归档' }), created: true }
  }
  return { project: createProject(store, { cwd }), created: true }
}

function cwdFromLive(live) {
  if (typeof live === 'string') return live
  if (live === null || typeof live !== 'object') return null
  for (const key of ['cwd', 'path', 'directory', 'root']) {
    if (typeof live[key] === 'string' && live[key] !== '') return live[key]
  }
  return null
}

export async function resolveSessionCwd(ctx, exec) {
  try {
    const service = typeof ctx?.get === 'function' ? ctx.get('workingDirectory') : null
    if (service && typeof service.ensure === 'function' && exec?.agent) {
      const live = await service.ensure(exec.agent, exec.signal)
      const cwd = cwdFromLive(live)
      if (cwd !== null) return normalizeCwd(cwd)
    }
  } catch {
    /* fall through to the session header */
  }
  const headerCwd = exec?.agent?.session?.header?.cwd
  return typeof headerCwd === 'string' && headerCwd !== '' ? normalizeCwd(headerCwd) : null
}
