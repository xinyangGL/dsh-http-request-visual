// HTTP engine. Uses node:http/https directly (no fetch) so that DNS errors,
// TLS errors, redirects, compressed bodies and byte limits stay observable.

import http from 'node:http'
import https from 'node:https'
import zlib from 'node:zlib'
import { URL } from 'node:url'
import { lookup } from 'node:dns/promises'
import { createHash, randomBytes } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { promisify } from 'node:util'
import { evaluateAssertions } from './assertions.js'
import { VERSION } from './version.js'
import {
  collectVariables,
  mergeLayers,
  overridesToLayer,
  requestVariableLayer,
  resolveRequest,
  variableSnapshot,
} from './variables.js'
import {
  headerRowsToObject,
  isObject,
  isSensitiveHeader,
  isSensitiveName,
  maskSecretsInText,
  normalizeMethod,
  redactHeaderValue,
  redactHeaders,
  redactResponseHeaders,
  redactUrl,
  redactUrlTemplate,
  str,
  truncateText,
} from './util.js'

export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
export const DISPLAY_BODY_LIMIT = 4 * 1024 * 1024
export const DEFAULT_TIMEOUT_MS = 30000
export const MAX_TIMEOUT_MS = 120000
export const MAX_REDIRECTS = 5
const USER_AGENT = 'dsh-http-request-visual/' + VERSION
// Decompression runs off the main thread (libuv pool) and is capped at the same
// byte budget as the wire body: a small compressed payload must not inflate into
// an unbounded buffer that stalls the host process.
const gunzipAsync = promisify(zlib.gunzip)
const inflateAsync = promisify(zlib.inflate)
const brotliDecompressAsync = promisify(zlib.brotliDecompress)
const COMPRESSED_ENCODINGS = new Set(['gzip', 'x-gzip', 'deflate', 'br'])

// Raw response headers are needed by flow extractors (a Set-Cookie or x-auth
// value must not become "***" before the next step uses it). Keep them out of
// the serialized result: a WeakMap disappears with the result object, so tool
// output, live events and persisted runs never see the unredacted list.
const rawHeadersByResult = new WeakMap()

export function rawResponseHeadersOf(result) {
  if (result === null || typeof result !== 'object') return []
  return rawHeadersByResult.get(result) || []
}

const TEXTUAL = /^(text\/|application\/(json|xml|javascript|graphql|x-www-form-urlencoded|sql)|image\/svg|application\/[a-z0-9.+-]+\+(json|xml))/i

export class EngineError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = 'EngineError'
    this.code = code
    Object.assign(this, extra)
  }
}

function isPrivateIpv4(host) {
  const parts = host.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  if (parts[0] === 10) return true
  if (parts[0] === 127) return true
  if (parts[0] === 0) return true
  if (parts[0] === 169 && parts[1] === 254) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true
  // Reserved and special-use blocks are not public targets either. Keeping them
  // on the private side means a public policy cannot be used to probe protocol
  // assignment space, benchmarking ranges or the TEST-NET documentation blocks.
  if (parts[0] === 192 && parts[1] === 0 && parts[2] === 0) return true
  if (parts[0] === 192 && parts[1] === 0 && parts[2] === 2) return true
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true
  if (parts[0] === 198 && parts[1] === 51 && parts[2] === 100) return true
  if (parts[0] === 203 && parts[1] === 0 && parts[2] === 113) return true
  if (parts[0] >= 240) return true
  return false
}

function isLoopbackIpv4(host) {
  const parts = host.split('.').map((part) => Number(part))
  return parts.length === 4 && parts[0] === 127
}

function ipv4FromMapped(host) {
  const value = String(host || '').toLowerCase()
  if (!value.startsWith('::ffff:')) return ''
  const rest = value.slice(7)
  if (/^[0-9.]+$/.test(rest)) return rest
  const groups = rest.split(':')
  if (groups.length !== 2) return ''
  const high = Number.parseInt(groups[0], 16)
  const low = Number.parseInt(groups[1], 16)
  if (!Number.isInteger(high) || !Number.isInteger(low) || high < 0 || high > 65535 || low < 0 || low > 65535) return ''
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

function isPrivateIpv6(host) {
  const value = String(host || '').toLowerCase()
  if (!value.includes(':')) return false
  if (value === '::1' || value === '::') return true
  const mapped = ipv4FromMapped(value)
  if (mapped !== '') return isPrivateIpv4(mapped)
  const first = value.split(':')[0]
  const hextet = first === '' ? 0 : Number.parseInt(first, 16)
  if (!Number.isInteger(hextet)) return false
  if ((hextet & 0xfe00) === 0xfc00) return true
  if ((hextet & 0xffc0) === 0xfe80) return true
  if ((hextet & 0xffc0) === 0xfec0) return true
  return false
}

function isPrivateHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true
  if (isPrivateIpv6(host)) return true
  // IPv4-mapped IPv6 is normalized to ::ffff:xxxx:xxxx by the URL parser.
  // ULA and link-local ranges are handled by isPrivateIpv6.

  if (/^[0-9.]+$/.test(host)) return isPrivateIpv4(host)
  return false
}

function isLoopbackHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (host === '') return false
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  const mapped = ipv4FromMapped(host)
  if (mapped !== '') return isLoopbackIpv4(mapped)
  if (host === '::1') return true
  // IPv4-mapped IPv6 is handled above.
  if (/^[0-9.]+$/.test(host)) return isLoopbackIpv4(host)
  return false
}

function isPrivateAddress(address) {
  const value = String(address || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (isPrivateIpv6(value)) return true
  // IPv4-mapped IPv6 is handled by isPrivateIpv6.
  // ULA and link-local ranges are handled by isPrivateIpv6.
  if (/^[0-9.]+$/.test(value)) return isPrivateIpv4(value)
  return false
}

const PRIVATE_NETWORK_ENV = 'DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK'

function hostAllowsPrivateNetwork() {
  const value = String(process.env[PRIVATE_NETWORK_ENV] || '').trim().toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

export function networkPolicyFor(allowPrivateNetwork) {
  if (allowPrivateNetwork === false) return 'public'
  if (allowPrivateNetwork === true && hostAllowsPrivateNetwork()) return 'any'
  return 'loopback'
}

function pinnedLookup(addresses) {
  if (!Array.isArray(addresses) || addresses.length === 0) return undefined
  const entries = addresses.map((entry) => {
    const address = String(entry.address || '')
    return { address, family: Number(entry.family) || (address.includes(':') ? 6 : 4) }
  }).filter((entry) => entry.address !== '')
  if (entries.length === 0) return undefined
  return (hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }
    if (options !== null && typeof options === 'object' && options.all === true) {
      callback(null, entries.map((entry) => ({ ...entry })))
      return
    }
    callback(null, entries[0].address, entries[0].family)
  }
}

async function networkPolicyBlock(target, policy) {
  const host = target.hostname
  const privateLiteral = isPrivateHostname(host)
  const loopbackLiteral = isLoopbackHostname(host)
  const hint = '默认策略只允许回环地址；确需访问时由宿主设置 ' + PRIVATE_NETWORK_ENV + '=1 并在请求中显式开启 allowPrivateNetwork。'
  if (privateLiteral && policy !== 'any' && (policy === 'public' || !loopbackLiteral)) {
    return { error: new EngineError('private_network_blocked', '目标 ' + host + ' 属于内网地址，' + hint), addresses: [] }
  }
  let addresses = []
  if (!privateLiteral && policy !== 'any') {
    try {
      const found = await lookup(host, { all: true })
      addresses = found.map((entry) => ({ address: String(entry.address || ''), family: Number(entry.family) || 0 }))
      const hasPrivate = addresses.some((entry) => isPrivateAddress(entry.address))
      const onlyLoopback = addresses.length > 0 && addresses.every((entry) => isLoopbackHostname(entry.address))
      if (hasPrivate && !(policy === 'loopback' && onlyLoopback)) {
        return { error: new EngineError('private_network_blocked', '目标 ' + host + ' 解析到内网地址，' + hint), addresses: [] }
      }
    } catch (error) {
      // Fail closed: with no resolved addresses there is nothing to pin, and a
      // later connection-level lookup could succeed against a different
      // resolver answer. Refusing here keeps the policy check authoritative.
      const reason = String(error?.code || error?.message || 'lookup failed')
      return {
        error: new EngineError('dns', '无法解析主机 ' + host + '（DNS 预检失败: ' + reason + '），已拒绝发出请求'),
        addresses: [],
      }
    }
  }
  return { error: null, addresses }
}

export function validateUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new EngineError('invalid_url', 'URL 无效: ' + raw)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new EngineError('invalid_url', '仅支持 http/https，收到 ' + url.protocol)
  }
  return url
}

function withQuery(url, rows) {
  const next = new URL(url.toString())
  for (const row of rows) {
    if (row.enabled === false) continue
    next.searchParams.append(row.key, row.value)
  }
  return next
}

function encodeBase64(value) {
  const buffer = Buffer.from(String(value), 'base64')
  return buffer
}

function multipartBody(rows, boundary) {
  const chunks = []
  for (const row of rows) {
    if (row.enabled === false) continue
    chunks.push(Buffer.from('--' + boundary + '\r\n'))
    chunks.push(Buffer.from('Content-Disposition: form-data; name="' + String(row.key).replace(/"/g, '%22') + '"\r\n\r\n'))
    chunks.push(Buffer.from(String(row.value)))
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from('--' + boundary + '--\r\n'))
  return Buffer.concat(chunks)
}

function prepareBody(body, headers) {
  const type = body.type || 'none'
  if (type === 'none') return { buffer: null, contentType: null }
  if (type === 'binary') {
    const buffer = encodeBase64(body.binaryBase64)
    return { buffer, contentType: 'application/octet-stream' }
  }
  if (type === 'urlencoded') {
    const params = new URLSearchParams()
    for (const row of body.urlencoded || []) {
      if (row.enabled === false) continue
      params.append(row.key, row.value)
    }
    return { buffer: Buffer.from(params.toString()), contentType: 'application/x-www-form-urlencoded' }
  }
  if (type === 'formdata') {
    const boundary = '----dsh-http-visual-' + randomBytes(10).toString('hex')
    return {
      buffer: multipartBody(body.formdata || [], boundary),
      contentType: 'multipart/form-data; boundary=' + boundary,
    }
  }
  const raw = String(body.raw || '')
  const buffer = Buffer.from(raw, 'utf8')
  if (type === 'json') return { buffer, contentType: 'application/json' }
  if (type === 'xml') return { buffer, contentType: 'application/xml' }
  return { buffer, contentType: 'text/plain; charset=utf-8' }
}

function findHeader(headers, name) {
  const lower = String(name).toLowerCase()
  return Object.keys(headers).find((key) => key.toLowerCase() === lower)
}

function setHeader(headers, name, value) {
  const existing = findHeader(headers, name)
  if (existing !== undefined) return
  headers[name] = value
}

function removeHeader(headers, name) {
  const existing = findHeader(headers, name)
  if (existing !== undefined) delete headers[existing]
}

function cookieHeaderFrom(headers) {
  const key = findHeader(headers, 'cookie')
  return key === undefined ? '' : String(headers[key] || '')
}

function joinCookieHeaders(manual, jarCookie) {
  const seen = new Set()
  const parts = []
  for (const source of [manual, jarCookie]) {
    for (const piece of String(source || '').split(';')) {
      const text = piece.trim()
      if (text === '') continue
      const eq = text.indexOf('=')
      const name = (eq === -1 ? text : text.slice(0, eq)).trim()
      if (name === '' || seen.has(name)) continue
      seen.add(name)
      parts.push(text)
    }
  }
  return parts.join('; ')
}

function applyCookieHeader(headers, manual, jar, url) {
  const jarCookie = jar === null || typeof jar.headerFor !== 'function' ? '' : jar.headerFor(url)
  const combined = joinCookieHeaders(manual, jarCookie)
  removeHeader(headers, 'cookie')
  if (combined !== '') headers.Cookie = combined
}

function authHeaders(auth, url, headers) {
  if (!auth || auth.type === 'none') return
  if (auth.type === 'bearer' && auth.token) {
    setHeader(headers, 'Authorization', 'Bearer ' + auth.token)
    return
  }
  if (auth.type === 'basic') {
    const token = Buffer.from(String(auth.username || '') + ':' + String(auth.password || '')).toString('base64')
    setHeader(headers, 'Authorization', 'Basic ' + token)
    return
  }
  if (auth.type === 'apiKey' && auth.key) {
    if (auth.in === 'query') {
      url.searchParams.set(auth.key, auth.value || '')
    } else {
      setHeader(headers, auth.key, auth.value || '')
    }
  }
}

function requestOnce(url, method, headers, body, options) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }
    const requestOptions = {
      method,
      headers,
      rejectUnauthorized: options.verifyTls !== false,
      servername: url.hostname,
    }
    // Pin the address that passed the policy check so a second DNS answer
    // cannot move the connection into a private range (DNS rebinding).
    if (typeof options.lookup === 'function') requestOptions.lookup = options.lookup
    const req = transport.request(url, requestOptions, (res) => {
      const chunks = []
      let total = 0
      let truncated = false
      res.on('data', (chunk) => {
        total += chunk.length
        if (total <= MAX_RESPONSE_BYTES) {
          chunks.push(chunk)
        } else {
          truncated = true
          res.destroy()
        }
      })
      res.on('end', () => {
        finish(resolve, {
          status: res.statusCode || 0,
          statusText: res.statusMessage || '',
          headers: res.rawHeaders,
          body: Buffer.concat(chunks),
          size: total,
          truncated,
        })
      })
      res.on('error', (error) => {
        finish(reject, Object.assign(error, { code: error.code || 'connect' }))
      })
    })
    req.on('error', (error) => finish(reject, error))
    if (body !== null && body.length > 0) req.write(body)
    req.end()
    options.registerAbort(() => {
      req.destroy(Object.assign(new Error('aborted'), { code: 'aborted' }))
    })
  })
}

function headersFromRaw(rawHeaders) {
  const rows = []
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    rows.push({ key: rawHeaders[i], value: rawHeaders[i + 1], enabled: true })
  }
  return rows
}

function decodeBody(buffer, contentType) {
  const decoded = { text: '', base64: '', binary: false }
  if (buffer.length === 0) return decoded
  const textual = TEXTUAL.test(contentType || '') || contentType === ''
  if (textual) {
    decoded.text = buffer.toString('utf8')
    return decoded
  }
  const head = buffer.subarray(0, 1024)
  if (!head.includes(0)) {
    const text = buffer.toString('utf8')
    const replacement = (text.match(/\uFFFD/g) || []).length
    if (replacement <= Math.max(2, text.length / 100)) {
      decoded.text = text
      return decoded
    }
  }
  decoded.binary = true
  decoded.base64 = buffer.toString('base64')
  return decoded
}

async function inflateBody(buffer, encoding) {
  const value = String(encoding || '').toLowerCase().trim()
  if (value === '' || value === 'identity') return buffer
  if (buffer.length === 0) return buffer
  if (!COMPRESSED_ENCODINGS.has(value)) return buffer
  const options = { maxOutputLength: MAX_RESPONSE_BYTES }
  try {
    if (value === 'gzip' || value === 'x-gzip') return await gunzipAsync(buffer, options)
    if (value === 'deflate') return await inflateAsync(buffer, options)
    return await brotliDecompressAsync(buffer, options)
  } catch (error) {
    const raw = String(error?.code || '')
    const tooLarge = raw === 'ERR_BUFFER_TOO_LARGE' || raw === 'ERR_OUT_OF_RANGE'
      || /maxOutputLength|larger than/i.test(String(error?.message || ''))
    if (tooLarge) {
      throw new EngineError('response_too_large', '解压后的响应超过 ' + Math.round(MAX_RESPONSE_BYTES / (1024 * 1024)) + 'MB 上限，已停止解压（疑似压缩炸弹）')
    }
    throw new EngineError('decompress_failed', '响应声明 Content-Encoding: ' + value + '，但解压失败: ' + String(error?.message || error))
  }
}

function errorCode(error) {
  if (error instanceof EngineError) return error.code
  const code = String(error?.code || '')
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NONAME') return 'dns'
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EPIPE' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'connect'
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return 'timeout'
  if (code === 'ABORT_ERR' || code === 'aborted') return 'aborted'
  if (code.startsWith('ERR_TLS') || code.startsWith('CERT_') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT') return 'tls'
  return 'connect'
}

function describeNetworkError(error, url) {
  const code = errorCode(error)
  const host = url.host
  if (code === 'dns') return '无法解析主机 ' + host
  if (code === 'connect') return '无法连接 ' + host + (error?.code ? ' (' + error.code + ')' : '')
  if (code === 'tls') return 'TLS 校验失败: ' + (error?.message || '')
  if (code === 'timeout') return '请求超时'
  if (code === 'aborted') return '请求已取消'
  return String(error?.message || error)
}

function sanitizeTemplate(request, usedSecrets, extraSensitive = []) {
  const template = JSON.parse(JSON.stringify(request))
  // The long-form contract is documentation only. Never duplicate it into
  // every history row or run-step snapshot.
  delete template.contract
  let masked = usedSecrets.length > 0
  const mask = (value) => maskSecretsInText(String(value || ''), usedSecrets)
  const maskSensitive = (value) => {
    const text = mask(value)
    if (text === '') return text
    const redacted = redactHeaderValue(text)
    if (redacted !== text) masked = true
    return redacted
  }
  // Literal credentials must not be written to history. Variable placeholders
  // survive, so a Bearer template can still be promoted and replayed.
  const beforeUrl = template.url
  const redactedUrl = redactUrlTemplate(mask(beforeUrl))
  if (redactedUrl !== beforeUrl) masked = true
  template.url = redactedUrl
  template.headers = (template.headers || []).map((row) => ({
    ...row,
    value: isSensitiveHeader(row.key, extraSensitive) ? maskSensitive(row.value) : mask(row.value),
  }))
  template.params = (template.params || []).map((row) => ({
    ...row,
    value: isSensitiveName(row.key) ? maskSensitive(row.value) : mask(row.value),
  }))
  if (template.body) {
    template.body.raw = mask(template.body.raw)
    template.body.urlencoded = (template.body.urlencoded || []).map((row) => ({ ...row, value: mask(row.value) }))
    template.body.formdata = (template.body.formdata || []).map((row) => ({ ...row, value: mask(row.value) }))
  }
  if (template.auth) {
    template.auth.token = maskSensitive(template.auth.token)
    template.auth.password = maskSensitive(template.auth.password)
    template.auth.value = maskSensitive(template.auth.value)
  }
  template.variables = (template.variables || []).map((row) => {
    if (!isObject(row) || row.secret !== true) return row
    if (str(row.value, '') !== '') masked = true
    return { ...row, value: '' }
  })
  return { template, masked }
}

function encodedSecretVariants(usedSecrets) {
  const out = []
  for (const secret of Array.isArray(usedSecrets) ? usedSecrets : []) {
    const value = str(secret, '')
    if (value === '') continue
    const candidates = [
      encodeURIComponent(value),
      new URLSearchParams([['v', value]]).toString().slice(2),
    ]
    for (const candidate of candidates) {
      if (candidate === '' || candidate === value || out.includes(candidate)) continue
      out.push(candidate)
    }
  }
  return out
}

function maskBodyPreview(buffer, usedSecrets) {
  if (buffer === null || buffer === undefined) return ''
  const secrets = Array.isArray(usedSecrets) ? usedSecrets : []
  // URL-encoded forms serialize the resolved value before it reaches the wire:
  // a secret containing /, +, = or & appears as %2F, %2B, %3D or %26. Mask the
  // exact value and its encoding variants so dry-run/success/failure previews
  // never carry the original credential.
  return truncateText(maskSecretsInText(buffer.toString('utf8'), [...secrets, ...encodedSecretVariants(secrets)]), 2000).text
}

const VALIDATION_CODES = new Set([
  'missing_variables',
  'invalid_url',
  'invalid_arguments',
  'private_network_blocked',
  'dns',
  'unsupported_protocol',
])

function buildResultError(code, message, extra = {}) {
  const sent = extra.sent === true
  // Validation failures happen before any bytes leave the process; calling
  // them "transport" makes callers think the network is at fault.
  const failureKind = extra.failureKind || (sent ? 'decode' : (VALIDATION_CODES.has(code) ? 'validation' : 'transport'))
  return {
    ok: false,
    sent,
    code,
    message,
    request: extra.request || null,
    response: null,
    assertions: { passed: 0, total: 0, results: [] },
    timing: { ms: 0 },
    warnings: extra.warnings || [],
    error: { code, message, ...(extra.details ? { details: extra.details } : {}) },
    details: extra.details || null,
    // A failure is the actionable part of the result: callers should not need
    // to dig through the full response object to learn what went wrong.
    failure: extra.failure || {
      kind: failureKind,
      code,
      message,
      status: extra.status ?? null,
      statusText: extra.statusText || '',
      url: extra.request?.url || '',
      bodyPreview: '',
      bodyBase64: '',
      assertionFailures: [],
    },
    trace: extra.trace || null,
    historyRequest: extra.historyRequest || null,
  }
}

export async function executeRequest(options) {
  const {
    request,
    store,
    projectId,
    environmentId,
    overrides,
    timeoutMs,
    followRedirects,
    verifyTls,
    allowPrivateNetwork,
    cookieJar = null,
    signal,
    dryRun = false,
  } = options
  const warnings = []
  const project = Array.isArray(store.projects) ? store.projects.find((item) => item.id === projectId) : undefined
  const extraSensitive = project && project.settings && Array.isArray(project.settings.sensitiveHeaders)
    ? project.settings.sensitiveHeaders
    : []
  const collected = collectVariables(store, projectId, environmentId)
  const layers = [collected.values]
  layers.push(requestVariableLayer(request))
  layers.push(overridesToLayer(overrides))
  const values = mergeLayers(layers)
  const resolvedInfo = resolveRequest(request, values)
  const missing = resolvedInfo.missing
  const sanitized = sanitizeTemplate(request, resolvedInfo.usedSecrets, extraSensitive)
  const historyTemplate = sanitized.template
  const trace = {
    environmentId: collected.selectedId || '',
    environmentName: collected.selectedName || '',
    environmentRev: collected.selectedRev ?? null,
    variables: variableSnapshot(values, resolvedInfo.usedSecretKeys),
    secretKeys: resolvedInfo.usedSecretKeys,
    masked: sanitized.masked,
  }
  if (missing.length > 0) {
    const message = '缺少变量: ' + missing.join(', ')
    return buildResultError('missing_variables', message, {
      warnings,
      historyRequest: historyTemplate,
      details: { missing },
      trace,
    })
  }
  let url
  try {
    url = validateUrl(resolvedInfo.request.url)
  } catch (error) {
    return buildResultError(error.code || 'invalid_url', error.message, {
      warnings,
      historyRequest: historyTemplate,
      trace,
    })
  }
  if (url.username || url.password) {
    warnings.push('URL 中带有凭据，建议改用认证配置。')
  }
  const auth = resolvedInfo.request.auth
  const headers = headerRowsToObject(resolvedInfo.request.headers)
  const prepared = prepareBody(resolvedInfo.request.body, headers)
  if (prepared.contentType !== null) setHeader(headers, 'Content-Type', prepared.contentType)
  if (prepared.buffer !== null && prepared.buffer.length > 0) setHeader(headers, 'Content-Length', String(prepared.buffer.length))
  setHeader(headers, 'User-Agent', USER_AGENT)
  setHeader(headers, 'Accept', '*/*')
  setHeader(headers, 'Accept-Encoding', 'gzip, deflate, br')
  authHeaders(auth, url, headers)
  let manualCookies = cookieHeaderFrom(headers)
  let finalUrl = withQuery(url, resolvedInfo.request.params)
  if (auth.type === 'apiKey' && auth.in === 'query' && auth.key) {
    finalUrl.searchParams.set(auth.key, auth.value || '')
  }
  const privateLiteral = isPrivateHostname(finalUrl.hostname)
  const loopbackLiteral = isLoopbackHostname(finalUrl.hostname)
  // Default policy: allow loopback (local test targets), block RFC1918,
  // link-local/metadata and unique-local addresses. Widening to any private
  // network needs a host-level opt-in, so agent-controlled tool arguments can
  // never open it on their own.
  const networkPolicy = networkPolicyFor(allowPrivateNetwork)
  const initialPolicy = await networkPolicyBlock(finalUrl, networkPolicy)
  if (initialPolicy.error !== null) {
    return buildResultError(initialPolicy.error.code, initialPolicy.error.message, {
      warnings,
      historyRequest: historyTemplate,
      trace,
    })
  }
  let pinnedAddresses = initialPolicy.addresses
  if (privateLiteral && networkPolicy === 'any' && !loopbackLiteral) {
    warnings.push('目标是内网地址（' + finalUrl.hostname + '），仅在你确认这是测试目标时继续。')
  }
  if (finalUrl.protocol === 'http:' && !privateLiteral) {
    warnings.push('请求使用明文 HTTP。')
  }
  if (dryRun === true) {
    // Dry run stops after variable resolution, URL validation and body
    // encoding: no socket, no live frame, no history row. The caller sees the
    // exact method/URL/headers/body it would send.
    return {
      ok: true,
      sent: false,
      dryRun: true,
      code: null,
      message: 'dry run',
      request: {
        method: normalizeMethod(resolvedInfo.request.method),
        url: redactUrl(finalUrl.toString(), extraSensitive),
        headers: redactHeaders(Object.entries(headers).map(([key, value]) => ({ key, value, enabled: true })), extraSensitive),
        bodyPreview: maskBodyPreview(prepared.buffer, resolvedInfo.usedSecrets),
        bodyBytes: prepared.buffer === null ? 0 : prepared.buffer.length,
        bodyType: resolvedInfo.request.body.type,
      },
      response: null,
      assertions: { passed: 0, total: 0, results: [] },
      timing: { ms: 0, timeout: null },
      warnings,
      error: null,
      details: null,
      failure: null,
      trace,
      historyRequest: historyTemplate,
    }
  }
  const timeout = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 1000), MAX_TIMEOUT_MS)
  const follow = followRedirects !== false
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeout)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const redirects = []
  let method = normalizeMethod(resolvedInfo.request.method)
  let body = prepared.buffer
  const start = performance.now()
  let response = null
  try {
    let current = finalUrl
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (cookieJar !== null) applyCookieHeader(headers, manualCookies, cookieJar, current)
      response = await requestOnce(current, method, headers, body, {
        verifyTls,
        lookup: pinnedLookup(pinnedAddresses),
        registerAbort: (fn) => {
          if (controller.signal.aborted) fn()
          else controller.signal.addEventListener('abort', fn, { once: true })
        },
      })
      if (cookieJar !== null && typeof cookieJar.store === 'function') cookieJar.store(response.headers, current)
      if (!follow) break
      if (response.status >= 300 && response.status < 400) {
        const locationRow = headersFromRaw(response.headers).find((row) => row.key.toLowerCase() === 'location')
        if (!locationRow || locationRow.value === '') break
        if (hop === MAX_REDIRECTS) {
          throw new EngineError('http_error', '重定向次数超过 ' + MAX_REDIRECTS + ' 次')
        }
        const nextUrl = new URL(locationRow.value, current)
        if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
          throw new EngineError('invalid_url', '重定向到不支持协议: ' + nextUrl.protocol)
        }
        const redirectPolicy = await networkPolicyBlock(nextUrl, networkPolicy)
        if (redirectPolicy.error !== null) throw redirectPolicy.error
        pinnedAddresses = redirectPolicy.addresses
        redirects.push({
          status: response.status,
          from: redactUrl(current.toString(), extraSensitive),
          to: redactUrl(nextUrl.toString(), extraSensitive),
        })
        if (nextUrl.host !== current.host) warnings.push('重定向跨主机: ' + current.host + ' -> ' + nextUrl.host)
        // 303 turns any non-HEAD method into GET. 301/302 only rewrite POST
        // (Fetch and curl keep PUT/PATCH/DELETE and their bodies).
        if (response.status === 303 ? method !== 'HEAD' : ((response.status === 301 || response.status === 302) && method === 'POST')) {
          method = 'GET'
          body = null
          delete headers['Content-Type']
          delete headers['content-type']
          delete headers['Content-Length']
          delete headers['content-length']
        }
        // Credentials belong to the origin that received them. Node reuses the
        // header object across hops, so a cross-origin redirect would otherwise
        // forward Authorization/Cookie to the new host.
        if (nextUrl.origin !== current.origin) {
          manualCookies = ''
          let stripped = false
          for (const key of Object.keys(headers)) {
            const lower = key.toLowerCase()
            if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization' || lower === 'host') {
              delete headers[key]
              stripped = true
            }
          }
          if (stripped) warnings.push('重定向跨源，已移除认证、Cookie 与 Host 请求头。')
        }
        current = nextUrl
        continue
      }
      break
    }
  } catch (error) {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
    const code = timedOut ? 'timeout' : errorCode(error)
    const message = timedOut ? '请求超过 ' + timeout + 'ms 未完成' : (error?.message || describeNetworkError(error, finalUrl))
    const result = buildResultError(code, message, { warnings, historyRequest: historyTemplate, trace })
    result.timing.ms = Math.round(performance.now() - start)
    result.request = {
      method,
      url: redactUrl(finalUrl.toString(), extraSensitive),
      headers: redactHeaders(Object.entries(headers).map(([key, value]) => ({ key, value, enabled: true })), extraSensitive),
      bodyPreview: maskBodyPreview(body, resolvedInfo.usedSecrets),
      bodyBytes: body === null ? 0 : body.length,
    }
    return result
  }
  clearTimeout(timer)
  if (signal) signal.removeEventListener('abort', onAbort)
  const ms = Math.round(performance.now() - start)
  const rawResponseHeaders = headersFromRaw(response.headers)
  const contentEncoding = rawResponseHeaders.find((row) => row.key.toLowerCase() === 'content-encoding')?.value
  let decodedBuffer
  try {
    decodedBuffer = await inflateBody(response.body, contentEncoding)
  } catch (error) {
    // A body that cannot be decoded is a real failure, not a text preview of
    // compressed garbage: report it with the HTTP context that produced it.
    const code = error instanceof EngineError ? error.code : 'decompress_failed'
    const message = error instanceof EngineError ? error.message : String(error?.message || error)
    warnings.push(message)
    const decodedFailure = buildResultError(code, message, { warnings, historyRequest: historyTemplate, trace, sent: true, failureKind: 'decode' })
    decodedFailure.timing.ms = ms
    decodedFailure.request = {
      method,
      url: redactUrl(finalUrl.toString(), extraSensitive),
      headers: redactHeaders(Object.entries(headers).map(([key, value]) => ({ key, value, enabled: true })), extraSensitive),
      bodyPreview: maskBodyPreview(body, resolvedInfo.usedSecrets),
      bodyBytes: body === null ? 0 : body.length,
    }
    decodedFailure.response = {
      status: response.status,
      statusText: response.statusText,
      headers: redactResponseHeaders(rawResponseHeaders, extraSensitive),
      bodyText: '',
      bodyBase64: '',
      binary: false,
      contentType: rawResponseHeaders.find((row) => row.key.toLowerCase() === 'content-type')?.value || '',
      size: response.size,
      ms,
      truncated: true,
      redirects,
    }
    decodedFailure.failure = {
      code,
      message,
      status: response.status,
      statusText: response.statusText,
      url: redactUrl(finalUrl.toString(), extraSensitive),
      bodyPreview: '',
      bodyBase64: '',
      assertionFailures: [],
    }
    rawHeadersByResult.set(decodedFailure, rawResponseHeaders)
    return decodedFailure
  }
  const contentType = rawResponseHeaders.find((row) => row.key.toLowerCase() === 'content-type')?.value || ''
  const decoded = decodeBody(decodedBuffer, contentType)
  if (response.truncated) warnings.push('响应超过 8MB，已截断。')
  const responseBodyText = truncateText(decoded.text, DISPLAY_BODY_LIMIT)
  const responseBodyBase64 = decoded.binary
    ? truncateText(decoded.base64, Math.floor(DISPLAY_BODY_LIMIT * 4 / 3)).text
    : ''
  const bodyForAssert = decoded.text
  const assertions = evaluateAssertions(request.assertions, {
    status: response.status,
    headers: rawResponseHeaders,
    bodyText: bodyForAssert,
    ms,
  })
  const httpOk = response.status >= 200 && response.status < 400
  const hasAssertions = assertions.total > 0
  const assertionsOk = !hasAssertions || assertions.passed === assertions.total
  // A non-2xx/3xx response is only an expected failure when the caller also
  // asserted that status. Body/header assertions alone must not turn a 500 into
  // a green run: that would report a broken endpoint as healthy.
  const hasPassingStatus = assertions.results.some((item) => item.type === 'status' && item.passed === true)
  const verdict = httpOk
    ? (assertionsOk ? 'passed' : 'failed')
    : (assertionsOk && hasPassingStatus ? 'passed' : 'failed')
  const ok = verdict === 'passed'
  const expectedHttpFailure = !httpOk && assertionsOk && hasPassingStatus
  const outcomeCode = ok ? null : (hasAssertions && !assertionsOk ? 'assertion_failed' : 'http_error')
  const outcomeMessage = ok
    ? (expectedHttpFailure ? '预期 HTTP 失败（断言通过 ' + assertions.passed + '/' + assertions.total + '）' : '')
    : (hasAssertions && !assertionsOk
      ? '断言未通过 (' + assertions.passed + '/' + assertions.total + ')'
      : 'HTTP ' + response.status + ' ' + response.statusText + (hasAssertions
        ? '（没有通过的状态断言，不能视为预期失败）'
        : ''))
  const failedAssertions = assertions.results
    .filter((item) => item.passed !== true)
    .map((item) => ({
      index: item.index,
      type: item.type,
      op: item.op,
      expected: item.expected,
      actual: item.actual,
      error: item.error || '',
    }))
  const details = ok
    ? null
    : (hasAssertions && !assertionsOk
      ? { failedAssertions }
      : { status: response.status, statusText: response.statusText, message: outcomeMessage })
  const failure = ok
    ? null
    : {
      kind: hasAssertions && !assertionsOk ? 'assertion' : 'http_status',
      code: outcomeCode,
      message: outcomeMessage,
      status: response.status,
      statusText: response.statusText,
      url: redactUrl(finalUrl.toString(), extraSensitive),
      bodyPreview: truncateText(responseBodyText.text, 2000).text,
      bodyBase64: truncateText(responseBodyBase64, 2000).text,
      assertionFailures: failedAssertions,
    }
  const result = {
    ok,
    sent: true,
    verdict,
    httpOk,
    expectedHttpFailure,
    code: outcomeCode,
    message: outcomeMessage,
    request: {
      method,
      url: redactUrl(finalUrl.toString(), extraSensitive),
      headers: redactHeaders(Object.entries(headers).map(([key, value]) => ({ key, value, enabled: true })), extraSensitive),
      bodyPreview: maskBodyPreview(body, resolvedInfo.usedSecrets),
      bodyBytes: body === null ? 0 : body.length,
      bodyType: resolvedInfo.request.body.type,
    },
    response: {
      status: response.status,
      statusText: response.statusText,
      headers: redactResponseHeaders(rawResponseHeaders, extraSensitive),
      bodyText: responseBodyText.text,
      bodyBase64: responseBodyBase64,
      binary: decoded.binary,
      contentType,
      size: response.size,
      ms,
      truncated: response.truncated || responseBodyText.truncated,
      redirects,
    },
    assertions,
    timing: { ms, timeout },
    warnings,
    error: ok ? null : { code: outcomeCode, message: outcomeMessage, ...(details ? { details } : {}) },
    details,
    failure,
    trace,
    historyRequest: historyTemplate,
  }
  rawHeadersByResult.set(result, rawResponseHeaders)
  return result
}

export function historyResponseSample(result, captureBytes = 4096, extraSensitive = []) {
  if (!result.response) return null
  const limit = Number.isFinite(Number(captureBytes)) ? Math.max(0, Math.min(Math.trunc(Number(captureBytes)), 65536)) : 4096
  const bodyText = String(result.response.bodyText || '')
  const bodyBase64 = String(result.response.bodyBase64 || '')
  const hashed = result.response.binary === true
    ? Buffer.from(bodyBase64, 'base64')
    : Buffer.from(bodyText, 'utf8')
  return {
    status: result.response.status,
    statusText: result.response.statusText,
    headers: redactResponseHeaders(result.response.headers, extraSensitive),
    bodyText: truncateText(bodyText, limit).text,
    bodyBase64: truncateText(bodyBase64, limit).text,
    binary: result.response.binary,
    contentType: result.response.contentType,
    size: result.response.size,
    ms: result.response.ms,
    bodySha256: createHash('sha256').update(hashed).digest('hex'),
    bodyBytes: hashed.length,
    bodyTruncated: bodyText.length > limit || bodyBase64.length > limit || result.response.truncated === true,
    captureBytes: limit,
    truncated: bodyText.length > limit || bodyBase64.length > limit || result.response.truncated === true,
    redirects: Array.isArray(result.response.redirects)
      ? result.response.redirects.map((item) => (isObject(item)
          ? { ...item, from: redactUrl(item.from, extraSensitive), to: redactUrl(item.to, extraSensitive) }
          : item))
      : result.response.redirects,
  }
}

export function summarizeResult(result) {
  const lines = []
  if (result.response) {
    lines.push(result.request.method + ' ' + result.request.url)
    lines.push('HTTP ' + result.response.status + ' ' + result.response.statusText + ' · ' + result.timing.ms + 'ms · ' + result.response.size + 'B')
  } else {
    lines.push(result.request ? result.request.method + ' ' + result.request.url : '请求未发送')
    lines.push('错误: ' + result.code + ' ' + result.message)
  }
  if (result.assertions.total > 0) {
    lines.push('断言: ' + result.assertions.passed + '/' + result.assertions.total + ' 通过')
  }
  if (result.warnings.length > 0) lines.push('提示: ' + result.warnings.join(' / '))
  return lines.join('\n')
}
