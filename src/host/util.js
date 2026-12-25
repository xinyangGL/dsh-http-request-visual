// Small shared helpers. No dependencies outside node: builtins.

import { randomBytes } from 'node:crypto'

export const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

export function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

export function bool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback
}

export function int(value, fallback, min, max) {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
  if (!Number.isFinite(n)) return fallback
  if (min !== undefined && n < min) return min
  if (max !== undefined && n > max) return max
  return Math.trunc(n)
}

export const newId = (prefix) => prefix + '_' + randomBytes(8).toString('hex')

export function nowIso() {
  return new Date().toISOString()
}

export function clone(value) {
  return structuredClone(value)
}

export function normalizeMethod(value) {
  const method = str(value, 'GET').trim().toUpperCase()
  return /^[A-Z]+$/.test(method) ? method : 'GET'
}

// Readable fallback title for a request that was sent inline without a name.
// Keeps the host and path (or the {{variable}} template prefix) but never the
// query string, which is the most likely place to carry a token or secret.
export function defaultRequestName(method, url) {
  const verb = normalizeMethod(method)
  const text = str(url, '').trim()
  if (text === '') return verb
  try {
    const parsed = new URL(text)
    return verb + ' ' + parsed.host + parsed.pathname
  } catch {
    const base = text.split(/[?#]/)[0].replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    return verb + ' ' + (base || text)
  }
}

export function normalizeRows(rows, options = {}) {
  if (!Array.isArray(rows)) return []
  const out = []
  for (const row of rows) {
    if (!isObject(row)) continue
    const key = str(row.key, '')
    const value = row.value === undefined || row.value === null ? '' : String(row.value)
    if (key === '' && value === '' && options.keepEmpty !== true) continue
    const item = { key, value, enabled: row.enabled !== false }
    if (options.description !== false) item.description = str(row.description, '')
    out.push(item)
  }
  return out
}

export function normalizeVariableRows(rows) {
  if (!Array.isArray(rows)) return []
  const out = []
  for (const row of rows) {
    if (!isObject(row)) continue
    const key = str(row.key, '').trim()
    if (key === '') continue
    out.push({
      key,
      value: row.value === undefined || row.value === null ? '' : String(row.value),
      secret: row.secret === true,
      enabled: row.enabled !== false,
      description: str(row.description, ''),
    })
  }
  return out
}

export function byOrder(a, b) {
  const oa = typeof a.order === 'number' ? a.order : 0
  const ob = typeof b.order === 'number' ? b.order : 0
  if (oa !== ob) return oa - ob
  return String(a.name || '').localeCompare(String(b.name || ''))
}

export function nextOrder(list) {
  let max = -1
  for (const item of list) {
    if (typeof item.order === 'number' && item.order > max) max = item.order
  }
  return max + 1
}

export function uniqueName(store, projectId, base, exceptId) {
  const clean = str(base, '').trim()
  const root = clean === '' ? '未命名' : clean
  const taken = new Set()
  for (const request of store.requests) {
    if (request.projectId !== projectId || request.id === exceptId) continue
    taken.add(request.name.toLowerCase())
  }
  if (!taken.has(root.toLowerCase())) return root
  for (let i = 2; i < 1000; i += 1) {
    const candidate = root + ' (' + i + ')'
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return root + ' (' + Date.now() + ')'
}

export const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'x-auth-token',
  'x-access-token',
  'x-auth',
  'x-token',
])

export function isSensitiveHeader(name, extra = []) {
  const lower = String(name || '').trim().toLowerCase()
  if (SENSITIVE_HEADERS.has(lower)) return true
  return Array.isArray(extra) && extra.some((item) => String(item || '').trim().toLowerCase() === lower)
}

const VARIABLE_PLACEHOLDER = /\{\{[^{}]+\}\}/g

export function redactHeaderValue(value) {
  const text = str(value, '')
  if (!text.includes('{{')) return '***'
  let out = ''
  let last = 0
  for (const match of text.matchAll(VARIABLE_PLACEHOLDER)) {
    if (match.index > last) out += '***'
    out += match[0]
    last = match.index + match[0].length
  }
  if (last < text.length) out += '***'
  return out
}

export function redactHeaders(rows, extra = []) {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => {
    if (!isObject(row)) return row
    if (isSensitiveHeader(row.key, extra) && str(row.value) !== '') {
      return { ...row, value: redactHeaderValue(row.value) }
    }
    return { ...row }
  })
}

// A response can carry credentials in a header that is not named like one:
// a Location header on an unfollowed redirect. Mask the URL value rather than
// the whole header so the redirect target stays diagnosable.
export function redactResponseHeaders(rows, extra = []) {
  return redactHeaders(rows, extra).map((row) => {
    if (!isObject(row) || String(row.key || '').trim().toLowerCase() !== 'location') return row
    const value = str(row.value, '')
    if (value === '' || value === '***') return row
    return { ...row, value: redactUrl(value, extra) }
  })
}

const SENSITIVE_PARAM_NAMES = new Set([
  'token',
  'access_token',
  'access-token',
  'refresh_token',
  'refresh-token',
  'id_token',
  'id-token',
  'secret',
  'client_secret',
  'client-secret',
  'api_key',
  'api-key',
  'apikey',
  'key',
  'password',
  'passwd',
  'pwd',
  'auth',
  'authorization',
  'x-auth',
  'x-token',
  'x-auth-token',
  'x-access-token',
  'x-api-key',
  'signature',
  'sig',
  'code',
])

const SENSITIVE_NAME_SUFFIXES = [
  'token',
  'secret',
  'password',
  'passwd',
  'apikey',
  'privatekey',
  'signingkey',
  'secretkey',
  'signature',
  'credential',
]

// Pagination tokens are identifiers, not credentials. Without this exception a
// generic "...Token" suffix would mask pageToken/nextPageToken and make a
// saved page cursor unreplayable.
const PAGINATION_NAME_SUFFIXES = [
  'pagetoken',
  'pagingtoken',
  'paginationtoken',
  'continuationtoken',
  'synctoken',
]

export function isSensitiveName(name, extra = []) {
  const lower = String(name || '').trim().toLowerCase()
  if (lower === '') return false
  if (SENSITIVE_PARAM_NAMES.has(lower)) return true
  if (Array.isArray(extra) && extra.some((item) => String(item || '').trim().toLowerCase() === lower)) return true
  // Query/header names vary by provider (accessToken, client_secret,
  // session_token, X-Amz-Signature, X-Amz-Credential). Match a sensitive
  // suffix on the compacted name instead of enumerating every spelling.
  const compact = lower.replace(/[^a-z0-9]/g, '')
  if (PAGINATION_NAME_SUFFIXES.some((suffix) => compact === suffix || compact.endsWith(suffix))) return false
  return SENSITIVE_NAME_SUFFIXES.some((suffix) => compact.length > suffix.length && compact.endsWith(suffix))
}

// Provider prefixes alone are not enough: a path such as /sk-learn or a word
// such as task-management must stay readable. Require the suffix to look like a
// generated credential (a digit, an uppercase rune, or 16+ characters).
export function looksSecretValue(value, minBody = 1) {
  const text = str(value, '')
  const match = /^(?:tok|sk|pk|rk|ghp|gho|ghs|github_pat|xox[baprs])[-_]([A-Za-z0-9._-]+)$/i.exec(text)
  if (match === null) return false
  const body = match[1]
  if (body.length < minBody) return false
  return /[0-9A-Z]/.test(body) || body.length >= 16
}

// URL path segments can carry credentials too (Slack webhooks, /bot<token>/).
// Mask only high-confidence credential shapes so normal resource ids, commit
// hashes and kebab-case slugs stay usable in saved requests and evidence.
function looksSecretPathSegment(segment) {
  if (segment === '' || segment.includes('{{')) return false
  let probe = segment
  try {
    probe = decodeURIComponent(segment)
  } catch {
    probe = segment
  }
  if (probe === '' || probe.includes('{{')) return false
  if (looksSecretValue(probe, 4)) return true
  if (/^eyJ[A-Za-z0-9_-]{5,}\./.test(probe)) return true
  if (/^AKIA[0-9A-Z]{16}$/.test(probe)) return true
  return false
}

function isSlackWebhookPath(segments) {
  return segments.length >= 5
    && segments[1] === 'services'
    && /^T[A-Z0-9]{4,}$/.test(segments[2])
    && /^B[A-Z0-9]{4,}$/.test(segments[3])
    && segments[4].length >= 6
}

function redactUserinfo(userinfo) {
  return userinfo.split(':').map((part) => (part.includes('{{') ? part : '***')).join(':')
}

function redactUrlPath(value) {
  const text = str(value, '')
  if (text === '') return text
  const scheme = text.indexOf('://')
  const authorityStart = scheme >= 0 ? scheme + 3 : 0
  const pathStart = text.indexOf('/', authorityStart)
  const authorityEnd = pathStart < 0 ? text.length : pathStart
  const at = text.lastIndexOf('@', authorityEnd - 1)
  const hasUserinfo = at >= authorityStart && at < authorityEnd
  const authority = hasUserinfo
    ? redactUserinfo(text.slice(authorityStart, at)) + '@' + text.slice(at + 1, authorityEnd)
    : text.slice(authorityStart, authorityEnd)
  const head = text.slice(0, authorityStart) + authority
  if (pathStart < 0) return hasUserinfo ? head : text
  let path = text.slice(pathStart)
  const before = path
  path = path.replace(/(^|\/)bot\d+:([^/]+)/g, (match, prefix, token) => (token.includes('{{') ? match : prefix + 'bot***'))
  const segments = path.split('/')
  const slack = isSlackWebhookPath(segments)
  let changed = path !== before || hasUserinfo
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]
    if (segment === '' || segment.includes('{{')) continue
    const slackPart = slack && index >= 2 && index <= 4
    if (!slackPart && !looksSecretPathSegment(segment)) continue
    segments[index] = '***'
    changed = true
  }
  return changed ? head + segments.join('/') : text
}

function redactUrlFragment(hash, extraSensitive = [], template = false) {
  if (hash === '' || hash === '#') return hash
  const body = hash.slice(1)
  if (!body.includes('=')) {
    return looksSecretValue(body, 1) || looksSecretPathSegment(body) ? '#***' : hash
  }
  const parts = body.split('&').map((part) => {
    if (part === '') return part
    const eq = part.indexOf('=')
    if (eq < 0) return part
    const rawName = part.slice(0, eq)
    const rawValue = part.slice(eq + 1)
    if (rawValue === '') return part
    let name = rawName
    try {
      name = decodeURIComponent(rawName.replace(/\+/g, ' '))
    } catch {
      name = rawName
    }
    if (!isSensitiveName(name, extraSensitive) && !looksSecretPathSegment(rawValue)) return part
    if (template && rawValue.includes('{{')) return part
    return rawName + '=***'
  })
  return '#' + parts.join('&')
}

export function redactUrl(value, extraSensitive = []) {
  const text = str(value, '')
  if (text === '') return text
  const hashIndex = text.indexOf('#')
  const beforeHash = hashIndex >= 0 ? text.slice(0, hashIndex) : text
  const hash = hashIndex >= 0 ? redactUrlFragment(text.slice(hashIndex), extraSensitive, false) : ''
  const queryIndex = beforeHash.indexOf('?')
  const rawBase = queryIndex < 0 ? beforeHash : beforeHash.slice(0, queryIndex)
  const base = redactUrlPath(rawBase)
  const query = queryIndex < 0 ? '' : beforeHash.slice(queryIndex + 1)
  let changed = base !== rawBase
  const parts = query.split('&').map((part) => {
    if (part === '') return part
    const eq = part.indexOf('=')
    const rawName = eq < 0 ? part : part.slice(0, eq)
    let name = rawName
    try {
      name = decodeURIComponent(rawName.replace(/\+/g, ' '))
    } catch {
      name = rawName
    }
    if (!isSensitiveName(name, extraSensitive)) return part
    changed = true
    return eq < 0 ? rawName : rawName + '=***'
  })
  if (!changed && hash === (hashIndex >= 0 ? text.slice(hashIndex) : '')) return text
  return base + (queryIndex >= 0 ? '?' + parts.join('&') : '') + hash
}

// Same idea as redactUrl, but preserves {{variable}} placeholders so a history
// template can still be edited and promoted when the credential is a variable.
// Literal credential text is replaced with ***; the caller uses the returned
// string unchanged to detect whether anything was actually masked.
export function redactUrlTemplate(value, extraSensitive = []) {
  const text = str(value, '')
  if (text === '') return text
  const hashIndex = text.indexOf('#')
  const beforeHash = hashIndex >= 0 ? text.slice(0, hashIndex) : text
  const originalHash = hashIndex >= 0 ? text.slice(hashIndex) : ''
  const hash = hashIndex >= 0 ? redactUrlFragment(originalHash, extraSensitive, true) : ''
  const queryIndex = beforeHash.indexOf('?')
  const rawBase = queryIndex < 0 ? beforeHash : beforeHash.slice(0, queryIndex)
  const base = redactUrlPath(rawBase)
  const query = queryIndex < 0 ? '' : beforeHash.slice(queryIndex + 1)
  let changed = base !== rawBase || hash !== originalHash
  const parts = query.split('&').map((part) => {
    if (part === '') return part
    const eq = part.indexOf('=')
    if (eq < 0) return part
    const rawName = part.slice(0, eq)
    const rawValue = part.slice(eq + 1)
    if (rawValue === '') return part
    let name = rawName
    try {
      name = decodeURIComponent(rawName.replace(/\+/g, ' '))
    } catch {
      name = rawName
    }
    if (!isSensitiveName(name, extraSensitive)) return part
    const redacted = redactHeaderValue(rawValue)
    if (redacted !== rawValue) changed = true
    return rawName + '=' + redacted
  })
  if (!changed) return text
  return base + (queryIndex >= 0 ? '?' + parts.join('&') : '') + hash
}

export function redactVariables(input) {
  if (!isObject(input)) return {}
  const out = {}
  for (const [key, value] of Object.entries(input)) {
    out[key] = isSensitiveName(key) && value !== '' && value !== null && value !== undefined
      ? '***'
      : value
  }
  return out
}

export function maskSecretsInText(text, secrets) {
  if (typeof text !== 'string' || text === '') return text
  let out = text
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret === '') continue
    if (secret.length < 4) {
      // Very short secrets cannot be safely substring-replaced (a one-letter
      // token would rewrite unrelated text), but they must not persist verbatim
      // when they stand alone as a field or query value.
      const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      out = out.replace(new RegExp('(^|[^A-Za-z0-9])' + escaped + '(?=$|[^A-Za-z0-9])', 'g'), (_match, prefix) => prefix + '***')
      continue
    }
    out = out.split(secret).join('***')
  }
  return out
}

export function truncateText(text, limit) {
  const value = typeof text === 'string' ? text : String(text)
  if (value.length <= limit) return { text: value, truncated: false }
  return { text: value.slice(0, limit), truncated: true }
}

export function headerRowsToObject(rows) {
  const out = {}
  for (const row of rows || []) {
    if (!isObject(row) || row.enabled === false) continue
    const key = str(row.key, '').trim()
    if (key === '') continue
    const value = row.value === undefined || row.value === null ? '' : String(row.value)
    const lower = key.toLowerCase()
    const existing = Object.keys(out).find((k) => k.toLowerCase() === lower)
    if (existing === undefined) out[key] = value
    else out[existing] = out[existing] === '' ? value : out[existing] + ', ' + value
  }
  return out
}

export function rowsToObject(rows) {
  const out = {}
  for (const row of rows || []) {
    if (!isObject(row) || row.enabled === false) continue
    out[str(row.key, '')] = row.value === undefined || row.value === null ? '' : String(row.value)
  }
  return out
}

export function bytesLabel(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}
