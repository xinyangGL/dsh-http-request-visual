// Postman Collection v2.0/v2.1 importer.
//
// Everything is best effort: unsupported constructs (scripts, tests, auth
// helpers, file bodies) are reported as warnings instead of failing the import.

import { newId, normalizeMethod, str } from './util.js'

function parseUrl(url) {
  if (typeof url === 'string') return { raw: url, query: [] }
  if (url === null || typeof url !== 'object') return { raw: '', query: [] }
  const query = []
  if (Array.isArray(url.query)) {
    for (const row of url.query) {
      if (row === null || typeof row !== 'object') continue
      if (row.disabled === true) continue
      query.push({ key: str(row.key, ''), value: str(row.value, ''), enabled: true })
    }
  }
  let raw = str(url.raw, '')
  if (raw === '' && Array.isArray(url.host)) {
    raw = url.host.join('.') + (Array.isArray(url.path) ? '/' + url.path.join('/') : '')
    if (!/^[a-z]+:\/\//i.test(raw)) raw = 'https://' + raw
  }
  return { raw, query }
}

function parseHeaders(headers) {
  if (!Array.isArray(headers)) return { rows: [], warnings: [] }
  const rows = []
  const warnings = []
  for (const header of headers) {
    if (header === null || typeof header !== 'object') continue
    rows.push({
      key: str(header.key, ''),
      value: str(header.value, ''),
      enabled: header.disabled !== true,
    })
  }
  return { rows, warnings }
}

function parseBody(body, headers, warnings) {
  if (body === null || typeof body !== 'object') {
    return { type: 'none', raw: '', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' }
  }
  const mode = str(body.mode, 'none')
  const contentType = (headers.find((row) => row.key.toLowerCase() === 'content-type') || {}).value || ''
  if (mode === 'raw') {
    const raw = str(body.raw, '')
    const language = str(body.options?.raw?.language, '')
    let type = 'text'
    if (language === 'json' || contentType.includes('json') || looksJson(raw)) type = 'json'
    else if (language === 'xml' || contentType.includes('xml')) type = 'xml'
    return { type, raw, rawLanguage: language || type, urlencoded: [], formdata: [], binaryBase64: '' }
  }
  if (mode === 'urlencoded') {
    const rows = Array.isArray(body.urlencoded) ? body.urlencoded : []
    return {
      type: 'urlencoded',
      raw: '',
      rawLanguage: 'text',
      urlencoded: rows.map((row) => ({
        key: str(row.key, ''), value: str(row.value, ''), enabled: row.disabled !== true,
      })),
      formdata: [],
      binaryBase64: '',
    }
  }
  if (mode === 'formdata') {
    const rows = Array.isArray(body.formdata) ? body.formdata : []
    const formRows = []
    for (const row of rows) {
      if (str(row.type, 'text') === 'file') {
        warnings.push('文件字段 ' + str(row.key) + ' 未导入（无法读取本地文件）')
        continue
      }
      formRows.push({ key: str(row.key, ''), value: str(row.value, ''), enabled: row.disabled !== true })
    }
    return { type: 'formdata', raw: '', rawLanguage: 'text', urlencoded: [], formdata: formRows, binaryBase64: '' }
  }
  if (mode === 'graphql') {
    const graphql = body.graphql || {}
    return {
      type: 'json',
      raw: JSON.stringify({ query: str(graphql.query, ''), variables: parseJsonOr(graphql.variables, {}) }, null, 2),
      rawLanguage: 'json',
      urlencoded: [],
      formdata: [],
      binaryBase64: '',
    }
  }
  if (mode === 'file') {
    warnings.push('二进制文件体未导入')
  }
  return { type: 'none', raw: '', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' }
}

function parseJsonOr(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value === 'object') return value
  try {
    return JSON.parse(String(value))
  } catch {
    return fallback
  }
}

function looksJson(value) {
  const text = String(value).trim()
  if (!(text.startsWith('{') || text.startsWith('['))) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

function parseAuth(auth, warnings) {
  if (auth === null || typeof auth !== 'object') {
    return { type: 'none', token: '', username: '', password: '', key: '', value: '', in: 'header' }
  }
  const type = str(auth.type, 'none')
  if (type === 'bearer') {
    const token = (auth.bearer || []).find((row) => row.key === 'token')
    return { type: 'bearer', token: str(token?.value, ''), username: '', password: '', key: '', value: '', in: 'header' }
  }
  if (type === 'basic') {
    const username = (auth.basic || []).find((row) => row.key === 'username')
    const password = (auth.basic || []).find((row) => row.key === 'password')
    return {
      type: 'basic', token: '', username: str(username?.value, ''), password: str(password?.value, ''),
      key: '', value: '', in: 'header',
    }
  }
  if (type === 'apikey') {
    const keyRow = (auth.apikey || []).find((row) => row.key === 'key')
    const valueRow = (auth.apikey || []).find((row) => row.key === 'value')
    const inRow = (auth.apikey || []).find((row) => row.key === 'in')
    return {
      type: 'apiKey', token: '', username: '', password: '',
      key: str(keyRow?.value, 'X-API-Key'), value: str(valueRow?.value, ''),
      in: str(inRow?.value, 'header') === 'query' ? 'query' : 'header',
    }
  }
  if (type !== 'none') warnings.push('未支持的认证类型: ' + type)
  return { type: 'none', token: '', username: '', password: '', key: '', value: '', in: 'header' }
}

function walk(items, output, warnings, folderPath) {
  if (!Array.isArray(items)) return
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue
    if (Array.isArray(item.item)) {
      walk(item.item, output, warnings, folderPath.concat([str(item.name, '文件夹')]))
      continue
    }
    if (item.request === undefined || item.request === null) continue
    const request = item.request
    if (Array.isArray(request)) {
      warnings.push('字符串式 request 未导入: ' + str(item.name))
      continue
    }
    const parsedUrl = parseUrl(request.url)
    const headers = parseHeaders(request.header)
    const body = parseBody(request.body, headers.rows, warnings)
    if (Array.isArray(request.event) && request.event.some((event) => event.listen === 'test')) {
      warnings.push('请求 ' + str(item.name) + ' 的测试脚本未导入')
    }
    output.push({
      name: str(item.name, 'Import ' + output.length),
      method: normalizeMethod(request.method),
      url: parsedUrl.raw,
      params: parsedUrl.query,
      headers: headers.rows,
      body,
      auth: parseAuth(request.auth, warnings),
      assertions: [],
      variables: [],
      description: str(request.description, ''),
      folder: folderPath.join('/'),
      order: output.length,
    })
  }
}

export function importPostman(input) {
  let collection = input
  if (typeof input === 'string') {
    try {
      collection = JSON.parse(input)
    } catch (error) {
      return { ok: false, code: 'invalid_json', message: String(error.message || error) }
    }
  }
  if (collection === null || typeof collection !== 'object') {
    return { ok: false, code: 'invalid_collection', message: '不是有效的 Postman 集合' }
  }
  const info = collection.info || {}
  const schema = str(info.schema, '')
  if (schema !== '' && !schema.includes('v2')) {
    return { ok: false, code: 'unsupported_schema', message: '仅支持 Postman Collection v2.0 / v2.1' }
  }
  const warnings = []
  const requests = []
  walk(collection.item, requests, warnings, [])
  let variables = []
  if (Array.isArray(collection.variable)) {
    variables = collection.variable
      .filter((row) => row !== null && typeof row === 'object')
      .map((row) => ({ key: str(row.key, ''), value: str(row.value, ''), secret: row.type === 'secret', enabled: true }))
      .filter((row) => row.key !== '')
  }
  return {
    ok: true,
    collectionName: str(info.name, 'Postman 导入 ' + newId('i').slice(-6)),
    description: str(info.description, ''),
    requests,
    variables,
    warnings,
    sourceSchema: schema,
  }
}
