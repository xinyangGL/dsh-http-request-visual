// Variable layering and request resolution.
//
// Layers, lowest to highest priority:
//   global environments -> project environments -> selected environment
//   -> request variables -> per-call overrides.
// T{{name}} placeholders are substituted recursively; unresolved keys fail fast
// before any network traffic and are reported to the caller.

import { isObject, normalizeVariableRows, str } from './util.js'

export function variableLayer(environment) {
  const layer = new Map()
  if (!environment || !Array.isArray(environment.variables)) return layer
  for (const variable of environment.variables) {
    if (!isObject(variable) || variable.enabled === false) continue
    const key = str(variable.key, '').trim()
    if (key === '') continue
    layer.set(key, {
      value: variable.value === undefined || variable.value === null ? '' : String(variable.value),
      secret: variable.secret === true,
      source: environment.name || 'environment',
    })
  }
  return layer
}

export function mergeLayers(layers) {
  const merged = new Map()
  for (const layer of layers) {
    for (const [key, value] of layer.entries()) merged.set(key, value)
  }
  return merged
}

export function collectVariables(store, projectId, environmentId) {
  const layers = []
  const environments = store.environments.slice().sort((a, b) => (a.order || 0) - (b.order || 0))
  const globalEnvs = environments.filter((environment) => environment.projectId === null)
  const projectEnvs = environments.filter((environment) => environment.projectId === projectId)
  for (const environment of globalEnvs) layers.push(variableLayer(environment))
  for (const environment of projectEnvs) layers.push(variableLayer(environment))
  let selected = null
  if (environmentId) {
    selected = environments.find((environment) => environment.id === environmentId)
      || environments.find((environment) => environment.name === environmentId)
      || null
  }
  if (selected === null) {
    const activeId = store.settings.activeEnvironmentByProject[projectId]
      || store.settings.legacyActiveEnvironmentId
    if (activeId) {
      selected = environments.find((environment) => environment.id === activeId)
        || environments.find((environment) => environment.name === activeId)
        || null
    }
  }
  if (selected !== null) layers.push(variableLayer(selected))
  return {
    values: mergeLayers(layers),
    selectedId: selected === null ? null : selected.id,
    selectedName: selected === null ? null : selected.name,
    selectedRev: selected === null ? null : (Number.isInteger(selected.rev) ? selected.rev : null),
  }
}

export function overridesToLayer(overrides) {
  const layer = new Map()
  if (overrides === null || overrides === undefined) return layer
  if (Array.isArray(overrides)) {
    for (const row of normalizeVariableRows(overrides)) {
      if (row.enabled === false) continue
      layer.set(row.key, { value: row.value, secret: row.secret === true, source: 'call' })
    }
    return layer
  }
  if (isObject(overrides)) {
    for (const [key, value] of Object.entries(overrides)) {
      if (String(key).trim() === '') continue
      layer.set(String(key), { value: value === null || value === undefined ? '' : String(value), secret: false, source: 'call' })
    }
  }
  return layer
}

export function requestVariableLayer(request) {
  const layer = new Map()
  for (const variable of normalizeVariableRows(request?.variables)) {
    if (variable.enabled === false) continue
    layer.set(variable.key, { value: variable.value, secret: variable.secret === true, source: 'request' })
  }
  return layer
}

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g

export function substituteText(text, values, state, depth = 0) {
  if (typeof text !== 'string' || text === '') return text
  if (depth > 6) return text
  return text.replace(PLACEHOLDER, (match, rawKey) => {
    const key = String(rawKey).trim()
    const found = values.get(key)
    if (found === undefined) {
      state.missing.add(key)
      return match
    }
    if (found.secret) {
      state.usedSecrets.add(found.value)
      state.usedSecretKeys.add(key)
    }
    const resolved = substituteText(String(found.value), values, state, depth + 1)
    return resolved
  })
}

export function resolveRequest(request, values) {
  const state = { missing: new Set(), usedSecrets: new Set(), usedSecretKeys: new Set() }
  const resolve = (value) => substituteText(value, values, state)
  const resolved = {
    method: request.method,
    url: resolve(str(request.url, '')),
    params: (request.params || []).map((row) => ({
      ...row,
      key: resolve(str(row.key, '')),
      value: resolve(str(row.value, '')),
    })),
    headers: (request.headers || []).map((row) => ({
      ...row,
      key: resolve(str(row.key, '')),
      value: resolve(str(row.value, '')),
    })),
    body: {
      type: request.body?.type || 'none',
      raw: resolve(str(request.body?.raw, '')),
      urlencoded: (request.body?.urlencoded || []).map((row) => ({
        ...row,
        key: resolve(str(row.key, '')),
        value: resolve(str(row.value, '')),
      })),
      formdata: (request.body?.formdata || []).map((row) => ({
        ...row,
        key: resolve(str(row.key, '')),
        value: resolve(str(row.value, '')),
      })),
      binaryBase64: str(request.body?.binaryBase64, ''),
    },
    auth: {
      type: request.auth?.type || 'none',
      token: resolve(str(request.auth?.token, '')),
      username: resolve(str(request.auth?.username, '')),
      password: resolve(str(request.auth?.password, '')),
      key: resolve(str(request.auth?.key, '')),
      value: resolve(str(request.auth?.value, '')),
      in: request.auth?.in === 'query' ? 'query' : 'header',
    },
  }
  return {
    request: resolved,
    missing: Array.from(state.missing),
    usedSecrets: Array.from(state.usedSecrets),
    usedSecretKeys: Array.from(state.usedSecretKeys),
  }
}

// Persist only non-secret variable values. Names of secrets are kept so a replay
// can explain which variables it must re-resolve, never the secret values.
export function variableSnapshot(values, secretKeys = []) {
  const hidden = new Set(secretKeys)
  const out = {}
  for (const [key, info] of values) {
    if (hidden.has(key) || info.secret === true) continue
    out[key] = String(info.value)
  }
  return out
}
