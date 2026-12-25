// Shared helpers for the four agent tools.
// Validation, project scoping, result formatting and failure shaping live here
// so every tool uses the same rules; business operations stay in service/flows.

import { StoreError } from '../errors.js'
import { findProject } from '../projects.js'
import { resolveSessionCwd } from '../service.js'
import { ASSERTION_OPS, ASSERTION_TYPE_OPS } from '../assertions.js'

export const BODY_LIMIT = 20000
export const SUMMARY_BODY_LIMIT = 2000
export const BODY_TYPES = ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none']
export const EXTRACT_FROM = ['json', 'header', 'status', 'body']

export function rowList(input) {
  const rows = []
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item === null || typeof item !== 'object') continue
      rows.push({
        key: String(item.key === undefined ? '' : item.key),
        value: String(item.value === undefined ? '' : item.value),
        enabled: item.enabled !== false,
        description: '',
      })
    }
    return rows
  }
  if (input !== null && typeof input === 'object') {
    for (const [key, value] of Object.entries(input)) rows.push({ key, value: String(value), enabled: true, description: '' })
  }
  return rows
}

export function variableList(input) {
  if (Array.isArray(input)) {
    return input.filter((item) => item !== null && typeof item === 'object').map((item) => ({
      key: String(item.key === undefined ? '' : item.key),
      value: String(item.value === undefined ? '' : item.value),
      secret: item.secret === true,
      enabled: item.enabled !== false,
      description: '',
    }))
  }
  if (input !== null && typeof input === 'object') {
    return Object.entries(input).map(([key, value]) => ({ key, value: String(value), secret: false, enabled: true, description: '' }))
  }
  return []
}

export function bodyObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

export function rowsFromObject(value) {
  const object = bodyObject(value)
  if (object === null) return null
  return Object.entries(object).map(([key, item]) => ({
    key,
    value: item === null || item === undefined ? '' : (typeof item === 'string' ? item : JSON.stringify(item)),
    secret: false,
    enabled: true,
    description: '',
  }))
}

export function assertAssertions(input) {
  if (!Array.isArray(input)) return
  for (const item of input) {
    if (item === null || typeof item !== 'object') continue
    const type = typeof item.type === 'string' ? item.type.trim() : ''
    const op = typeof item.op === 'string' ? item.op.trim() : ''
    if (op !== '' && !ASSERTION_OPS.includes(op)) {
      throw new StoreError('invalid_arguments', '不支持的断言操作符: ' + op + '（可用 ' + ASSERTION_OPS.join('、') + '）', 400)
    }
    const allowed = ASSERTION_TYPE_OPS[type]
    if (op !== '' && Array.isArray(allowed) && !allowed.includes(op)) {
      throw new StoreError('invalid_arguments', type + ' 断言不支持操作符: ' + op + '（可用 ' + allowed.join('、') + '）', 400)
    }
  }
}

export function assertExtractors(input) {
  if (input === undefined || input === null) return
  if (!Array.isArray(input)) {
    throw new StoreError('invalid_arguments', 'extract 必须是数组', 400)
  }
  for (const item of input) {
    if (item === null || typeof item !== 'object') continue
    const from = typeof item.from === 'string' ? item.from.trim() : ''
    if (from !== '' && !EXTRACT_FROM.includes(from)) {
      throw new StoreError('invalid_arguments', '不支持的 extract.from: ' + from + '（可用 ' + EXTRACT_FROM.join('、') + '）', 400)
    }
  }
}

export function bodyFromArgs(args) {
  const requested = typeof args.bodyType === 'string' ? args.bodyType : ''
  if (requested !== '' && !BODY_TYPES.includes(requested)) {
    throw new StoreError('invalid_arguments', '不支持的 bodyType: ' + requested + '（可用 ' + BODY_TYPES.join('、') + '）', 400)
  }
  // Agents commonly pass either a raw string or the documented {type, raw}
  // object, and occasionally a plain JSON object. All three are normalized here
  // so a valid-looking call is never silently sent with an empty body.
  const wrapper = bodyObject(args.body)
  // A wrapper is a typed body object. Requiring only `raw` meant that
  // {type:'urlencoded', form:{...}} fell through to JSON.stringify and was sent
  // as a JSON object instead of a form. Accept every wrapper-specific field,
  // but only when the type is known; {type:'message', body:'hi'} is ordinary
  // JSON, not a malformed wrapper.
  const wrapperFields = ['raw', 'form', 'urlencoded', 'formdata', 'binaryBase64', 'body']
  const hasWrapperField = wrapper !== null && typeof wrapper.type === 'string'
    && wrapperFields.some((key) => Object.prototype.hasOwnProperty.call(wrapper, key))
  const knownWrapper = hasWrapperField && BODY_TYPES.includes(wrapper.type)
  const unknownWrapper = hasWrapperField && !BODY_TYPES.includes(wrapper.type)
    && ['raw', 'form', 'urlencoded', 'formdata', 'binaryBase64']
      .some((key) => Object.prototype.hasOwnProperty.call(wrapper, key))
  if (unknownWrapper) {
    throw new StoreError('invalid_arguments', 'body.type 不支持: ' + wrapper.type, 400)
  }
  const wrapped = knownWrapper
  const wrappedType = wrapped ? wrapper.type : ''
  const type = requested || wrappedType || (args.body !== undefined && args.body !== null && args.body !== '' ? 'json' : 'none')
  const body = {
    type,
    raw: '',
    rawLanguage: type === 'xml' ? 'xml' : 'json',
    urlencoded: [],
    formdata: [],
    binaryBase64: '',
  }
  if (type === 'urlencoded' || type === 'formdata') {
    const source = args.form !== undefined
      ? args.form
      : (wrapped
        ? (wrapper.form ?? wrapper.urlencoded ?? wrapper.formdata ?? wrapper.raw ?? wrapper.body)
        : args.body)
    let rows
    if (typeof source === 'string' && type === 'urlencoded') {
      rows = Array.from(new URLSearchParams(source).entries()).map(([key, value]) => ({ key, value, enabled: true, description: '' }))
    } else if (typeof source === 'string' && type === 'formdata') {
      throw new StoreError('invalid_arguments', 'formdata 需要 form 数组/对象；原始字符串无法可靠拆成 multipart 字段', 400)
    } else {
      rows = source !== null && typeof source === 'object' && !Array.isArray(source) ? rowsFromObject(source) : rowList(source)
    }
    if (type === 'urlencoded') body.urlencoded = rows
    else body.formdata = rows
    return body
  }
  if (type === 'binary') {
    const source = typeof args.body === 'string'
      ? args.body
      : (wrapped ? (wrapper.binaryBase64 ?? wrapper.raw ?? wrapper.body ?? '') : '')
    const raw = typeof source === 'string' ? source : ''
    const compact = raw.replace(/\s+/g, '')
    if (compact !== '' && (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact))) {
      throw new StoreError('invalid_arguments', 'binary 正文必须是合法的 base64 字符串', 400)
    }
    body.binaryBase64 = compact
    return body
  }
  if (type === 'none') return body
  if (wrapped && (wrapper.raw !== undefined || wrapper.body !== undefined)) {
    const source = wrapper.raw !== undefined ? wrapper.raw : wrapper.body
    body.raw = typeof source === 'string' ? source : JSON.stringify(source)
    return body
  }
  if (typeof args.body === 'string') body.raw = args.body
  else if (args.body !== undefined && args.body !== null) body.raw = JSON.stringify(args.body)
  return body
}

// http_visual_assets receives the saved-request shape directly. Agents often
// pass headers/params as objects and variables as a map; normalize them here
// instead of letting normalizeRequest drop the object form silently.

export function assetRequestInput(input) {
  const next = { ...input }
  if (next.params !== undefined) next.params = rowList(next.params)
  if (next.headers !== undefined) next.headers = rowList(next.headers)
  if (next.variables !== undefined) next.variables = variableList(next.variables)
  if (next.assertions !== undefined) {
    assertAssertions(next.assertions)
    next.assertions = Array.isArray(next.assertions) ? next.assertions : []
  }
  if (next.body !== undefined || next.bodyType !== undefined || next.form !== undefined) {
    next.body = bodyFromArgs(next)
  }
  return next
}

export function buildRequest(args, fallbackName) {
  assertAssertions(args.assertions)
  const body = bodyFromArgs(args)
  return {
    name: String(args.name || fallbackName || '').trim(),
    method: typeof args.method === 'string' && args.method !== '' ? args.method : (body.type === 'none' ? 'GET' : 'POST'),
    url: typeof args.url === 'string' ? args.url : '',
    params: rowList(args.params),
    headers: rowList(args.headers),
    body,
    auth: args.auth !== undefined && args.auth !== null && typeof args.auth === 'object' ? args.auth : { type: 'none' },
    variables: variableList(args.variables),
    assertions: Array.isArray(args.assertions) ? args.assertions : [],
    collectionId: args.collectionId || args.collection || null,
    description: typeof args.description === 'string' ? args.description : '',
    purpose: typeof args.purpose === 'string' ? args.purpose : '',
    expectation: typeof args.expectation === 'string' ? args.expectation : '',
    contract: typeof args.contract === 'string' ? args.contract : '',
    visibility: args.visibility === 'shared' ? 'shared' : 'private',
    key: typeof args.key === 'string' ? args.key : '',
    tags: Array.isArray(args.tags) ? args.tags : [],
    status: typeof args.status === 'string' ? args.status : 'active',
    notes: Array.isArray(args.notes) ? args.notes : [],
  }
}

export function buildPatch(args) {
  assertAssertions(args.assertions)
  const patch = {}
  if (typeof args.method === 'string' && args.method !== '') patch.method = args.method
  if (typeof args.url === 'string' && args.url !== '') patch.url = args.url
  if (args.headers !== undefined) patch.headers = rowList(args.headers)
  if (args.params !== undefined) patch.params = rowList(args.params)
  if (args.body !== undefined || args.bodyType !== undefined || args.form !== undefined) patch.body = bodyFromArgs(args)
  if (args.auth !== undefined) patch.auth = args.auth
  if (args.variables !== undefined) patch.variables = variableList(args.variables)
  if (args.assertions !== undefined) patch.assertions = args.assertions
  if (args.name !== undefined) patch.name = args.name
  if (args.key !== undefined) patch.key = args.key
  if (args.tags !== undefined) patch.tags = args.tags
  if (args.status !== undefined) patch.status = args.status
  if (args.notes !== undefined) patch.notes = args.notes
  if (args.purpose !== undefined) patch.purpose = args.purpose
  if (args.expectation !== undefined) patch.expectation = args.expectation
  if (args.description !== undefined) patch.description = args.description
  if (args.contract !== undefined) patch.contract = args.contract
  if (args.visibility !== undefined) patch.visibility = args.visibility
  return patch
}

export function sessionIdOf(exec) {
  try {
    return String(exec.agent.session.header.id || '')
  } catch {
    return ''
  }
}

export async function sessionCwd(ctx, exec) {
  try {
    const value = await Promise.resolve(resolveSessionCwd(ctx, exec))
    return typeof value === 'string' ? value : ''
  } catch {
    return ''
  }
}

// Tools that read or replay an existing asset must resolve one project first.
// list/session may opt into the explicit project=all view; get/replay may not,
// otherwise an agent in one workspace could read or re-send another project's
// evidence.

export function resolveToolProject(store, projectRef, cwd, options = {}) {
  const action = String(options.action || '该操作')
  const allowAll = options.allowAll === true
  const ref = typeof projectRef === 'string' ? projectRef.trim() : ''
  if (ref !== '' && ref !== 'all') {
    const project = findProject(store, ref)
    if (project === null) throw new StoreError('project_not_found', '项目不存在: ' + ref, 404)
    return project
  }
  if (ref === 'all') {
    if (allowAll) return null
    throw new StoreError('project_required', action + ' 需要明确项目，不能用 project=all 跨项目读取或执行；请传 project=<id|名称|工作区>', 400, { action })
  }
  if (cwd === '') throw new StoreError('project_required', '无法定位当前会话的工作区；请传 project=<id|名称|工作区>，或先用 http_visual_assets action=overview 登记当前工作区', 400, { action })
  const project = findProject(store, cwd)
  if (project === null) throw new StoreError('project_not_found', '当前工作区还没有登记项目：' + cwd + '；请先用 http_visual_assets action=overview 登记，或传 project', 404, { action })
  return project
}

export function pickFields(value, fields, options = {}) {
  if (!Array.isArray(fields) || fields.length === 0) return value
  const out = {}
  const missing = Array.isArray(options.missing) ? options.missing : null
  for (const field of fields.slice(0, 50)) {
    const path = String(field || '').split('.').filter((part) => part !== '')
    if (path.length === 0) continue
    let source = value
    let target = out
    let found = true
    for (let index = 0; index < path.length; index += 1) {
      if (source === null || typeof source !== 'object') { found = false; break }
      const key = path[index]
      if (!(key in source)) { found = false; break }
      if (index === path.length - 1) {
        target[key] = source[key]
      } else {
        if (target[key] === null || typeof target[key] !== 'object') target[key] = {}
        target = target[key]
        source = source[key]
      }
    }
    if (!found && missing !== null) missing.push(String(field))
  }
  return out
}








export function outputObject(extra) {
  const properties = {
    ok: { type: 'boolean' },
    summary: { type: 'string' },
    ...(extra !== null && typeof extra === 'object' ? extra : {}),
  }
  return { type: 'object', additionalProperties: true, required: ['ok', 'summary'], properties }
}

export function renderSummary(_args, value) {
  const text = value !== null && typeof value === 'object' && typeof value.summary === 'string'
    ? value.summary
    : String(value)
  return [{ type: 'text', text }]
}

export function failureSuggestion(code) {
  const value = String(code || '')
  if (value === 'project_required' || value === 'project_not_found') {
    return '先用 http_visual_assets action=overview 登记当前工作区，或显式传 project=<id|名称|工作区> 后重试'
  }
  if (value.endsWith('_not_found')) return '先调用对应的 list 动作（如 http_visual_assets 或 http_visual_run）确认可用 id/名称，再重试'
  if (value === 'run_in_progress' || value === 'store_busy' || value === 'conflict') return '稍后重试；已有操作在进行时不要并发重复执行'
  if (value === 'missing_variables') return '补齐缺失变量，或先设置环境/项目变量后重试'
  if (value === 'unsupported_action') return '按工具 description 中声明的 action/kind/target 组合调用'
  if (value === 'invalid_arguments' || value.endsWith('_required') || value === 'invalid_url') return '按错误信息修正参数后重试'
  if (value === 'assertion_failed' || value === 'http_error') return '检查失败断言或响应状态；需要保留证据时读 historyId'
  return null
}

export function failure(error) {
  const code = error instanceof StoreError ? error.code : 'internal_error'
  const details = error instanceof StoreError ? error.details : null
  const message = String(error && error.message ? error.message : error)
  // The suggestion never reuses the name "next": http_visual_history uses
  // "next" for its paging cursor and http_visual_send uses it for the
  // read/promote hint object, so a string here would break both contracts.
  const suggestion = failureSuggestion(code)
  const summary = '失败 [' + code + ']: ' + message
    + (details ? '\n' + JSON.stringify(details, null, 2) : '')
    + (suggestion ? '\n下一步: ' + suggestion : '')
  return { ok: false, code, error: message, details: details || null, suggestion, summary }
}
