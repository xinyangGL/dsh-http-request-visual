// cURL import/export.
//
// The parser understands the flags people actually paste from browser devtools
// and Postman: -X, -H, -d/--data*, -F, -u, -b, -A, -e, -G, -I, -k, -L and the
// common noise flags. It never executes anything.

import { normalizeMethod, str, truncateText } from './util.js'

const VALUE_FLAGS = new Set([
  '-X', '--request', '-H', '--header', '-d', '--data', '--data-raw', '--data-binary',
  '--data-ascii', '--data-urlencode', '-F', '--form', '-u', '--user', '-b', '--cookie',
  '-A', '--user-agent', '-e', '--referer', '--max-time', '--connect-timeout', '--url',
  '-o', '--output', '--cacert', '--cert', '--key', '--proxy', '-x', '--resolve',
  '--interface', '--retry', '--limit-rate', '--write-out', '-w', '--cookie-jar', '-c',
  '--header-file', '--form-string', '--request-target', '--connect-to', '--dns-servers',
])

const NO_VALUE_FLAGS = new Set([
  '-k', '--insecure', '-L', '--location', '--compressed', '-I', '--head', '-G', '--get',
  '-s', '--silent', '-S', '--show-error', '-v', '--verbose', '--http1.1', '--http2',
  '--no-buffer', '-i', '--include', '-f', '--fail', '--fail-with-body', '--globoff',
  '-g', '--raw', '--no-keepalive', '--tcp-nodelay', '-N',
])

const SHORT_VALUE = {
  X: '--request', H: '--header', d: '--data', F: '--form', u: '--user', b: '--cookie',
  A: '--user-agent', e: '--referer', o: '--output', x: '--proxy', w: '--write-out', c: '--cookie-jar',
}

function tokenize(input) {
  const text = String(input || '')
    .replace(/\\\r?\n/g, ' ')
    .replace(/\^\r?\n/g, ' ')
  const tokens = []
  let current = ''
  let quote = null
  let escaped = false
  let started = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (escaped) {
      current += ch
      escaped = false
      started = true
      continue
    }
    if (quote === "'") {
      if (ch === "'") quote = null
      else current += ch
      started = true
      continue
    }
    if (quote === '"') {
      if (ch === '"') quote = null
      else if (ch === '\\') escaped = true
      else current += ch
      started = true
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      started = true
      continue
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += ch
    started = true
  }
  if (quote !== null) throw new Error('引号未闭合')
  if (started) tokens.push(current)
  return tokens
}

function parseHeader(value) {
  const index = value.indexOf(':')
  if (index <= 0) return null
  return { key: value.slice(0, index).trim(), value: value.slice(index + 1).trim(), enabled: true }
}

function parseUrlEncoded(value) {
  const rows = []
  for (const part of String(value).split('&')) {
    if (part === '') continue
    const index = part.indexOf('=')
    if (index === -1) rows.push({ key: decodeURIComponent(part.replace(/\+/g, ' ')), value: '', enabled: true })
    else rows.push({
      key: decodeURIComponent(part.slice(0, index).replace(/\+/g, ' ')),
      value: decodeURIComponent(part.slice(index + 1).replace(/\+/g, ' ')),
      enabled: true,
    })
  }
  return rows
}

export function parseCurl(input) {
  const warnings = []
  const ignored = []
  let tokens
  try {
    tokens = tokenize(input)
  } catch (error) {
    return { ok: false, code: 'parse_error', message: String(error.message || error), warnings, ignored: [] }
  }
  if (tokens.length === 0) return { ok: false, code: 'empty', message: '没有可解析的内容', warnings, ignored: [] }
  if (tokens[0] === 'curl' || tokens[0] === 'curl.exe') tokens.shift()
  const headers = []
  const dataParts = []
  const formRows = []
  const queryRows = []
  let method = ''
  let url = ''
  let basicUser = ''
  let followRedirects = false
  let verifyTls = true
  let timeoutMs = 0
  let useGet = false
  let headOnly = false
  for (let i = 0; i < tokens.length; i += 1) {
    let token = tokens[i]
    if (token === '') continue
    if (!token.startsWith('-') || token === '-') {
      if (url === '') url = token
      else warnings.push('忽略了多余参数: ' + token)
      continue
    }
    if (token.startsWith('--') && token.includes('=')) {
      const index = token.indexOf('=')
      tokens.splice(i, 1, token.slice(0, index), token.slice(index + 1))
      token = tokens[i]
    }
    if (!token.startsWith('--') && token.length > 2) {
      const letter = token[1]
      if (SHORT_VALUE[letter] !== undefined) {
        const rest = token.slice(2)
        tokens.splice(i, 1, '-' + letter, rest)
        token = tokens[i]
      } else if (NO_VALUE_FLAGS.has('-' + letter)) {
        const rest = token.slice(2).split('')
        tokens.splice(i, 1, '-' + letter, ...rest.map((ch) => '-' + ch))
        token = tokens[i]
      }
    }
    let flag = token
    let value = null
    if (!NO_VALUE_FLAGS.has(flag)) {
      if (tokens[i + 1] !== undefined && !tokens[i + 1].startsWith('-')) {
        value = tokens[i + 1]
        i += 1
      }
    }
    if (flag === '-X' || flag === '--request') {
      method = str(value, method)
      continue
    }
    if (flag === '-H' || flag === '--header') {
      const header = parseHeader(str(value, ''))
      if (header !== null) headers.push(header)
      continue
    }
    if (flag === '-d' || flag === '--data' || flag === '--data-raw' || flag === '--data-binary' || flag === '--data-ascii') {
      dataParts.push(str(value, ''))
      continue
    }
    if (flag === '--data-urlencode') {
      const raw = str(value, '')
      const index = raw.indexOf('=')
      dataParts.push(index === -1
        ? encodeURIComponent(raw)
        : raw.slice(0, index + 1) + encodeURIComponent(raw.slice(index + 1)))
      continue
    }
    if (flag === '-F' || flag === '--form' || flag === '--form-string') {
      const raw = str(value, '')
      const index = raw.indexOf('=')
      if (index > 0) {
        formRows.push({ key: raw.slice(0, index), value: raw.slice(index + 1), enabled: true })
        if (raw.slice(index + 1).startsWith('@')) warnings.push('文件上传字段 ' + raw.slice(0, index) + ' 仅保留了路径文本')
      }
      continue
    }
    if (flag === '-u' || flag === '--user') {
      basicUser = str(value, '')
      continue
    }
    if (flag === '-b' || flag === '--cookie') {
      headers.push({ key: 'Cookie', value: str(value, ''), enabled: true })
      continue
    }
    if (flag === '-A' || flag === '--user-agent') {
      headers.push({ key: 'User-Agent', value: str(value, ''), enabled: true })
      continue
    }
    if (flag === '-e' || flag === '--referer') {
      headers.push({ key: 'Referer', value: str(value, ''), enabled: true })
      continue
    }
    if (flag === '--url') {
      url = str(value, url)
      continue
    }
    if (flag === '-G' || flag === '--get') {
      useGet = true
      continue
    }
    if (flag === '-I' || flag === '--head') {
      headOnly = true
      continue
    }
    if (flag === '-L' || flag === '--location') {
      followRedirects = true
      continue
    }
    if (flag === '-k' || flag === '--insecure') {
      verifyTls = false
      continue
    }
    if (flag === '--max-time') {
      const parsed = Number(value)
      if (Number.isFinite(parsed) && parsed > 0) timeoutMs = Math.round(parsed * 1000)
      continue
    }
    if (VALUE_FLAGS.has(flag)) {
      ignored.push(flag)
      continue
    }
    if (NO_VALUE_FLAGS.has(flag)) continue
    ignored.push(flag)
  }
  if (url === '') return { ok: false, code: 'missing_url', message: '未找到 URL', warnings, ignored }
  if (!/^https?:\/\//i.test(url) && !url.startsWith('{{')) {
    url = 'https://' + url
    warnings.push('URL 缺少协议，已按 https 补全')
  }
  let data = dataParts.join('&')
  if (dataParts.length > 1) warnings.push('多个 --data 已按 & 连接')
  if (useGet && data !== '') {
    for (const row of parseUrlEncoded(data)) queryRows.push(row)
    data = ''
  }
  let body = { type: 'none', raw: '', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' }
  const contentTypeRow = headers.find((header) => header.key.toLowerCase() === 'content-type')
  const contentType = contentTypeRow ? contentTypeRow.value.toLowerCase() : ''
  if (formRows.length > 0) {
    body = { ...body, type: 'formdata', formdata: formRows }
  } else if (data !== '') {
    if (contentType.includes('application/x-www-form-urlencoded')) {
      body = { ...body, type: 'urlencoded', urlencoded: parseUrlEncoded(data) }
    } else if (contentType.includes('json') || looksLikeJson(data)) {
      body = { ...body, type: 'json', raw: data, rawLanguage: 'json' }
    } else if (contentType.includes('xml')) {
      body = { ...body, type: 'xml', raw: data, rawLanguage: 'xml' }
    } else {
      body = { ...body, type: 'text', raw: data, rawLanguage: 'text' }
    }
  }
  if (method === '') method = headOnly ? 'HEAD' : (data !== '' || formRows.length > 0 ? 'POST' : 'GET')
  const auth = basicUser === ''
    ? { type: 'none', token: '', username: '', password: '', key: '', value: '', in: 'header' }
    : { type: 'basic', username: basicUser.split(':')[0] || '', password: basicUser.split(':').slice(1).join(':'), token: '', key: '', value: '', in: 'header' }
  const request = {
    method: normalizeMethod(method),
    url,
    params: queryRows,
    headers,
    body,
    auth,
    assertions: [],
    variables: [],
  }
  return {
    ok: true,
    request,
    warnings,
    ignored,
    options: { followRedirects, verifyTls, timeoutMs: timeoutMs || 30000 },
  }
}

function looksLikeJson(value) {
  const text = String(value).trim()
  if (!(text.startsWith('{') || text.startsWith('['))) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function quote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'"
}

function headerLine(name, value) {
  return '-H ' + quote(name + ': ' + value)
}

export function toCurl(request, options = {}) {
  const method = normalizeMethod(request.method)
  const url = str(request.url, '')
  const redact = options.redact === true
  const sensitive = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'api-key'])
  const parts = ['curl -X ' + method + ' ' + quote(url)]
  const headers = Array.isArray(request.headers) ? request.headers : []
  let hasAuth = false
  for (const row of headers) {
    if (!row || row.enabled === false) continue
    const key = str(row.key, '')
    if (key === '') continue
    if (sensitive.has(key.toLowerCase())) {
      hasAuth = true
      if (redact) continue
    }
    parts.push(headerLine(key, row.value === undefined ? '' : row.value))
  }
  const auth = request.auth || { type: 'none' }
  if (!hasAuth && auth.type === 'bearer' && auth.token) parts.push(headerLine('Authorization', 'Bearer ' + auth.token))
  if (!hasAuth && auth.type === 'apiKey' && auth.key && auth.in !== 'query') parts.push(headerLine(auth.key, auth.value || ''))
  const body = request.body || { type: 'none' }
  if (body.type === 'urlencoded') {
    for (const row of body.urlencoded || []) {
      if (row.enabled === false) continue
      parts.push('--data-urlencode ' + quote(str(row.key) + '=' + str(row.value)))
    }
  } else if (body.type === 'formdata') {
    for (const row of body.formdata || []) {
      if (row.enabled === false) continue
      parts.push('-F ' + quote(str(row.key) + '=' + str(row.value)))
    }
  } else if (body.type !== 'none' && body.type !== 'binary') {
    parts.push('--data-raw ' + quote(body.raw || ''))
  } else if (body.type === 'binary') {
    parts.push('# binary body omitted; re-attach it before running')
  }
  if (options.verifyTls === false) parts.push('-k')
  if (options.followRedirects === false) parts.push('--max-redirs 0')
  if (options.timeoutMs) parts.push('--max-time ' + Math.ceil(Number(options.timeoutMs) / 1000))
  if (options.compressed !== false) parts.push('--compressed')
  return parts.join(' \\\n  ')
}

export function curlSummary(request) {
  return normalizeMethod(request.method) + ' ' + truncateText(str(request.url), 120).text
}
