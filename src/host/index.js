// dsh-http-request-visual — host half.
//
// The agent tools and the panel share the same operation layer (service.js),
// so a request sent by an agent and one sent from the UI produce identical
// history records, assertions and store commits.

import path from 'node:path'
import { loadStore, publicCase, publicFlow, publicHistory, publicRequest, publicRunSummary, publicSuite, StoreError } from './store.js'
import {
  contextSummary,
  createCase,
  createRequest,
  createSuite,
  deleteCase,
  deleteRequest,
  deleteSuite,
  ensureProjectByCwd,
  getCase,
  getSuite,
  listCases,
  listRequests,
  listSuites,
  performSend,
  promoteHistory,
  replayHistory,
  resolveSessionCwd,
  saveRequest,
  updateCase,
  updateRequest,
  updateSuite,
} from './service.js'
import { createHandler } from './routes.js'
import {
  createFlow,
  getRunReport,
  listFlows,
  listRuns,
  resolveFlow,
  runCase,
  runFlow,
  runSuite,
  updateFlow,
} from './flows.js'
import { CLIENT_ID, ROUTE_PREFIX, VERSION } from './version.js'
import { findProject } from './projects.js'
import { ASSERTION_OPS, ASSERTION_TYPE_OPS } from './assertions.js'

export const name = CLIENT_ID
export const inject = ['tools']

const BODY_LIMIT = 20000
// The summary is a human-readable preview; the full body is returned once in
// result.response. Keeping both at 20k duplicated the payload and headers.
const SUMMARY_BODY_LIMIT = 2000

function rowList(input) {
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

function variableList(input) {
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

const BODY_TYPES = ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none']

function bodyObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function rowsFromObject(value) {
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

function assertAssertions(input) {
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

function bodyFromArgs(args) {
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
        ? (wrapper.form ?? wrapper.urlencoded ?? wrapper.formdata ?? wrapper.body)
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

function buildRequest(args, fallbackName) {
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
    visibility: args.visibility === 'shared' ? 'shared' : 'private',
    key: typeof args.key === 'string' ? args.key : '',
    tags: Array.isArray(args.tags) ? args.tags : [],
    status: typeof args.status === 'string' ? args.status : 'active',
    notes: Array.isArray(args.notes) ? args.notes : [],
  }
}

function buildPatch(args) {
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
  if (args.visibility !== undefined) patch.visibility = args.visibility
  return patch
}

function sessionIdOf(exec) {
  try {
    return String(exec.agent.session.header.id || '')
  } catch {
    return ''
  }
}

async function sessionCwd(ctx, exec) {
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
function resolveToolProject(store, projectRef, cwd, options = {}) {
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
  if (cwd === '') throw new StoreError('project_required', '无法定位当前会话的工作区；请传 project=<id|名称|工作区>，或先用 http_visual_context 登记当前工作区', 400, { action })
  const project = findProject(store, cwd)
  if (project === null) throw new StoreError('project_not_found', '当前工作区还没有登记项目：' + cwd + '；请先用 http_visual_context 登记，或传 project', 404, { action })
  return project
}

function headersToList(headers) {
  if (Array.isArray(headers)) return headers.map((row) => [String(row.key), String(row.value)])
  if (headers !== null && typeof headers === 'object') return Object.entries(headers).map(([key, value]) => [key, String(value)])
  return []
}

function formatSend(value) {
  const lines = []
  const result = value.result || {}
  const request = result.request || value.request || null
  if (value.idempotent === true) lines.push('幂等复用: ' + String(value.historyId || ''))
  if (value.dryRun === true || result.dryRun === true) {
    lines.push('Dry run（未发送）')
    if (request !== null) {
      lines.push(String(request.method || '') + ' ' + String(request.url || ''))
      if (Number.isFinite(request.bodyBytes)) lines.push('正文: ' + request.bodyBytes + ' bytes')
    }
    return lines.join('\n')
  }
  if (request !== null) {
    lines.push(String(request.method || '') + ' ' + String(request.url || ''))
  }
  const response = result.response
  if (response) {
    lines.push('HTTP ' + response.status + ' ' + (response.statusText || '') + ' · ' + result.timing.ms + 'ms · ' + response.size + 'B')
    if (Array.isArray(response.redirects) && response.redirects.length > 0) {
      lines.push('重定向: ' + response.redirects.map((item) => item.status + ' ' + item.url).join(' -> '))
    }
  }
  const failed = result.ok !== true
  if (failed) {
    // The actionable failure first: status, error, then the response body. The
    // full body stays in result.response; this is the part a caller reads.
    const failure = result.failure || {}
    lines.push('失败: [' + String(result.code || value.code || 'error') + '] ' + String(result.message || value.error || failure.message || ''))
    if (failure.status !== null && failure.status !== undefined) {
      lines.push('状态: ' + failure.status + (failure.statusText ? ' ' + failure.statusText : ''))
    }
    const preview = typeof failure.bodyPreview === 'string' ? failure.bodyPreview : ''
    if (preview !== '') {
      lines.push('响应正文: ' + (preview.length > SUMMARY_BODY_LIMIT ? preview.slice(0, SUMMARY_BODY_LIMIT) + '…（完整正文见 result.response）' : preview))
    } else if (typeof failure.bodyBase64 === 'string' && failure.bodyBase64 !== '') {
      lines.push('响应正文（base64）: ' + failure.bodyBase64.slice(0, SUMMARY_BODY_LIMIT))
    } else if (response && String(response.bodyText || '') !== '') {
      const body = String(response.bodyText)
      lines.push('响应正文: ' + (body.length > SUMMARY_BODY_LIMIT ? body.slice(0, SUMMARY_BODY_LIMIT) + '…（完整正文见 result.response）' : body))
    }
    const missing = result.details && Array.isArray(result.details.missing)
      ? result.details.missing
      : (Array.isArray(result.error && result.error.missing) ? result.error.missing : [])
    if (missing.length > 0) lines.push('缺失变量: ' + missing.join(', '))
  }
  if (result.assertions && result.assertions.total > 0) {
    lines.push('断言: ' + result.assertions.passed + '/' + result.assertions.total + ' 通过')
    for (const item of result.assertions.results || []) {
      if (item.passed === true) continue
      lines.push('  ✗ ' + String(item.type) + (item.path ? ' ' + item.path : '') + ' ' + String(item.op) + ' ' + String(item.expected) + ' (实际: ' + String(item.actual) + ')')
    }
  }
  if (Array.isArray(result.warnings) && result.warnings.length > 0) lines.push('提示: ' + result.warnings.join(' / '))
  if (value.historyId) lines.push('历史: ' + value.historyId)
  if (value.project) lines.push('项目: ' + value.project.name + ' (' + value.project.id + ')')
  if (value.savedRequest) lines.push('已保存: ' + value.savedRequest.id + ' ' + value.savedRequest.name)
  if (Array.isArray(value.warnings) && value.warnings.length > 0) lines.push('警告: ' + value.warnings.join(' / '))
  return lines.join('\n')
}

function pickFields(value, fields, options = {}) {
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

function compactSendResult(result, options = {}) {
  const next = { ...result }
  const select = ['summary', 'body', 'headers', 'all'].includes(options.select) ? options.select : 'all'
  const maxBodyChars = Number.isFinite(Number(options.maxBodyChars))
    ? Math.max(0, Math.min(Math.trunc(Number(options.maxBodyChars)), 100000))
    : BODY_LIMIT
  if (next.response !== null && typeof next.response === 'object') {
    let response = { ...next.response }
    if (select === 'summary') {
      response = {
        status: response.status,
        statusText: response.statusText,
        contentType: response.contentType,
        size: response.size,
        ms: response.ms,
        truncated: response.truncated,
        redirects: response.redirects,
        bodyOmitted: true,
      }
      if (requestLike(next.request)) next.request = requestMeta(next.request)
    } else if (select === 'body') {
      response.headers = []
      if (requestLike(next.request)) next.request = { ...next.request, headers: [] }
    } else if (select === 'headers') {
      response.bodyText = ''
      response.bodyBase64 = ''
      response.bodyOmitted = true
    }
    if (select === 'all' || select === 'body') {
      if (response.binary === true) {
        const body = String(response.bodyBase64 || '')
        if (body.length > maxBodyChars) {
          response.bodyBase64 = body.slice(0, maxBodyChars)
          response.bodyClipped = true
        }
      } else {
        const body = String(response.bodyText || '')
        if (body.length > maxBodyChars) {
          response.bodyText = body.slice(0, maxBodyChars)
          response.bodyClipped = true
        }
      }
    }
    next.response = response
  }
  if (Array.isArray(options.fields) && options.fields.length > 0) {
    return pickFields(next, options.fields)
  }
  return next
}

function requestLike(value) {
  return value !== null && typeof value === 'object'
}

function requestMeta(request) {
  return {
    method: request.method,
    url: request.url,
    bodyBytes: Number.isFinite(request.bodyBytes) ? request.bodyBytes : 0,
    bodyType: request.bodyType || '',
  }
}

function projectFlowRun(run, verbosity) {
  if (verbosity === 'full' || run === null || typeof run !== 'object') return run
  const steps = (Array.isArray(run.steps) ? run.steps : []).map((step) => {
    if (verbosity === 'summary') {
      const { request, response, ...rest } = step
      return rest
    }
    return {
      ...step,
      request: step.request && typeof step.request === 'object'
        ? { method: step.request.method, url: step.request.url, headers: step.request.headers }
        : null,
      response: step.response && typeof step.response === 'object'
        ? { status: step.response.status, statusText: step.response.statusText, size: step.response.size, truncated: step.response.truncated, redirects: step.response.redirects }
        : null,
    }
  })
  return { ...run, steps }
}

function outputObject(extra) {
  const properties = {
    ok: { type: 'boolean' },
    summary: { type: 'string' },
    ...(extra !== null && typeof extra === 'object' ? extra : {}),
  }
  return { type: 'object', additionalProperties: true, required: ['ok', 'summary'], properties }
}

function renderSummary(_args, value) {
  const text = value !== null && typeof value === 'object' && typeof value.summary === 'string'
    ? value.summary
    : String(value)
  return [{ type: 'text', text }]
}

function failure(error) {
  const code = error instanceof StoreError ? error.code : 'internal_error'
  const details = error instanceof StoreError ? error.details : null
  const message = String(error && error.message ? error.message : error)
  const summary = '失败 [' + code + ']: ' + message + (details ? '\n' + JSON.stringify(details, null, 2) : '')
  return { ok: false, code, error: message, details: details || null, summary }
}

function makeSendTool(ctx) {
  return {
    name: 'http_visual_send',
    description:
      '通过「接口台」发送一次 HTTP 请求，并把结果写入项目历史（与 GUI 面板共用同一条发送链路）。支持 requestId 复用已保存请求，或用 method/url/headers/body 内联请求；传 historyId 可复跑一条历史证据并沿用相同输出预算。支持 {{变量}}、环境、Bearer/Basic/API Key、重定向与超时控制，可附带断言。默认不保存请求，save=true 时同时存为可复用接口。正文超过 20000 字符会截断，二进制响应以 base64 返回。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        requestId: { type: 'string', description: '已保存请求的 id（r_...）；给出后只需覆盖想改的字段' },
        historyId: { type: 'string', description: '复跑一条历史证据（h_...）；沿用该记录的请求模板、环境与变量，并同样受 select/maxBodyChars/fields 预算控制。不能与 requestId 或 dryRun 同时使用' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前 DSH 会话工作区' },
        environment: { type: 'string', description: '环境 id 或名称；省略时使用该项目当前激活环境' },
        method: { type: 'string', description: 'HTTP 方法，默认 GET（有正文时 POST）' },
        url: { type: 'string', description: '完整 URL，可含 {{变量}}' },
        headers: { type: 'object', description: '请求头键值对，如 {"Content-Type":"application/json"}' },
        params: { type: 'object', description: '查询参数键值对' },
        body: { description: '请求正文：字符串；或 {type:"json"|"text"|"xml"|"urlencoded"|"formdata"|"binary",raw:"..."}；或普通 JSON 对象（自动序列化）；urlencoded/formdata 也可直接传对象' },
        bodyType: { type: 'string', enum: ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none'], description: '正文类型，默认 json' },
        form: { description: 'urlencoded/formdata 字段：数组 [{key,value}] 或普通对象' },
        auth: { type: 'object', additionalProperties: true, description: '认证对象 {type:"bearer"|"basic"|"apiKey", token/username/password/key/value, in:"header"|"query"}' },
        variables: { type: 'object', description: '调用级变量覆盖 {name:value}，优先级最高' },
        assertions: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '断言 [{type:"status"|"json"|"body"|"header"|"time", op, expected, path, header}]' },
        timeoutMs: { type: 'integer', description: '超时毫秒，默认 30000，上限 120000' },
        followRedirects: { type: 'boolean', description: '是否跟随重定向，默认 true' },
        verifyTls: { type: 'boolean', description: '是否校验 TLS 证书，默认 true' },
        allowPrivateNetwork: { type: 'boolean', description: '是否允许访问内网：默认仅放行回环（127/8、localhost、::1）；RFC1918/link-local/元数据地址还需要宿主设置 DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1 后在此显式 true 才放行；false 连回环也拒绝' },
        save: { type: 'boolean', description: '发送后是否保存为可复用请求，默认 false' },
        saveName: { type: 'string', description: '保存时使用的名称' },
        select: { type: 'string', enum: ['summary', 'body', 'headers', 'all'], description: '返回投影，默认 all；summary 只给状态/耗时/大小，body 给正文，headers 给响应头' },
        fields: { type: 'array', items: { type: 'string' }, description: '只返回指定点路径字段，例如 ["result.response.status","historyId"]；ok 与 summary 始终保留' },
        maxBodyChars: { type: 'integer', description: '响应正文最多保留多少字符，默认 20000，上限 100000；0 表示不返回正文' },
        dryRun: { type: 'boolean', description: '只解析变量并展示将要发送的 method/URL/headers/body，不发网络、不写历史' },
        idempotencyKey: { type: 'string', description: '同一项目内复用同一个键：相同请求直接返回原证据，不重复发送；不同请求返回 409 idempotency_conflict' },
        confirm: { type: 'boolean', description: 'historyId 复跑时，若原环境已变更且用过密钥，需显式 true 才按当前环境继续' },
        next: { type: 'boolean', description: '是否在结果里附上下一步建议，默认 true' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        code: {},
        assertions: { type: 'object' },
        callId: { type: 'string' },
        historyId: { type: 'string' },
        verdict: {},
        httpOk: { type: 'boolean' },
        expectedHttpFailure: { type: 'boolean' },
        details: {},
        failure: {},
        dryRun: { type: 'boolean' },
        idempotent: { type: 'boolean' },
        replay: {},
        fieldsMissing: { type: 'array', items: { type: 'string' } },
        next: {},
        project: { type: 'object' },
        revision: { type: 'integer' },
        savedRequest: {},
        warnings: { type: 'array', items: { type: 'string' } },
        result: { type: 'object' },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const cwd = await sessionCwd(ctx, exec)
        const options = {
          requestId: typeof args.requestId === 'string' && args.requestId !== '' ? args.requestId : undefined,
          projectRef: typeof args.project === 'string' && args.project !== '' ? args.project : undefined,
          cwd: cwd !== '' ? cwd : undefined,
          environment: typeof args.environment === 'string' && args.environment !== '' ? args.environment : undefined,
          variables: args.variables,
          timeoutMs: args.timeoutMs,
          followRedirects: args.followRedirects,
          verifyTls: args.verifyTls,
          allowPrivateNetwork: args.allowPrivateNetwork,
          source: 'agent',
          sessionId: sessionIdOf(exec),
          save: args.save === true ? { name: args.saveName } : false,
          dryRun: args.dryRun === true,
          idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : '',
          tool: 'http_visual_send',
        }
        const historyId = typeof args.historyId === 'string' ? args.historyId.trim() : ''
        if (historyId !== '' && options.requestId !== undefined) {
          return failure(new StoreError('invalid_arguments', 'historyId 与 requestId 不能同时使用；复跑用 historyId，新请求用 requestId', 400))
        }
        if (historyId !== '' && options.dryRun === true) {
          return failure(new StoreError('invalid_arguments', 'historyId 与 dryRun 不能同时使用；需要预演请给 requestId 或内联请求', 400))
        }
        if (historyId !== '') {
          const replayStore = loadStore()
          const replayProject = resolveToolProject(replayStore, args.project, cwd, { action: 'historyId 复跑' })
          const replayEntry = replayStore.history.find((entry) => entry.id === historyId)
          if (replayEntry === undefined) return failure(new StoreError('history_not_found', '历史记录不存在: ' + historyId, 404))
          if (replayEntry.projectId !== replayProject.id) {
            return failure(new StoreError('history_project_mismatch', '历史证据不属于当前项目: ' + historyId + '；请切换到它所属的项目再复跑', 404, { historyId }))
          }
        }
        if (historyId === '') {
          if (options.requestId !== undefined) {
            const patch = buildPatch(args)
            if (Object.keys(patch).length > 0) options.request = patch
          } else {
            if (typeof args.url !== 'string' || args.url === '') {
              return failure(new StoreError('url_required', '未给出 requestId 时必须提供 url', 400))
            }
            options.request = buildRequest(args, args.saveName)
          }
        }
        let out
        if (historyId !== '') {
          out = await replayHistory(historyId, {
            source: 'agent',
            sessionId: sessionIdOf(exec),
            environment: options.environment,
            variables: args.variables,
            confirm: args.confirm === true,
            timeoutMs: args.timeoutMs,
            followRedirects: args.followRedirects,
            verifyTls: args.verifyTls,
            allowPrivateNetwork: args.allowPrivateNetwork,
            tool: 'http_visual_send',
          })
        } else {
          out = await performSend(options)
        }
        const result = compactSendResult(out.result, {
          select: args.select,
          maxBodyChars: args.maxBodyChars,
        })
        let value = {
          ok: result.ok === true,
          code: result.code || null,
          assertions: result.assertions,
          callId: out.callId,
          historyId: out.historyId,
          verdict: result.verdict || null,
          httpOk: result.httpOk === true,
          expectedHttpFailure: result.expectedHttpFailure === true,
          details: result.details || null,
          failure: result.failure || null,
          dryRun: out.dryRun === true,
          idempotent: out.idempotent === true,
          replay: out.replay || null,
          next: out.historyId && args.next !== false
            ? { historyId: out.historyId, read: 'http_visual_history action=get', promote: 'http_visual_assets kind=request action=promote' }
            : null,
          project: out.project,
          revision: out.revision,
          savedRequest: out.savedRequest,
          warnings: result.warnings || [],
          result,
        }
        value.summary = formatSend(value)
        if (Array.isArray(args.fields) && args.fields.length > 0) {
          const missing = []
          const picked = pickFields(value, args.fields, { missing })
          picked.ok = value.ok
          picked.summary = value.summary
          if (missing.length > 0) picked.fieldsMissing = missing
          value = picked
        }
        return value
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function makeSaveTool(ctx) {
  return {
    name: 'http_visual_save',
    description:
      '把 HTTP 请求保存到「接口台」项目，形成可复用、可命名的接口。支持 key（稳定标识，项目内唯一）、tags、status、notes 等记忆字段，以及 purpose 用途与 expectation 预期。mode=create 要求 name+url 且重名/重 key 返回 409；mode=update 按 key 或 name 更新；mode=upsert 默认按 key 或 name 复用。敏感头与 secret 变量在存储和返回中都会打码。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: '接口名称，项目内唯一' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区' },
        collectionId: { type: 'string', description: '所属集合 id，可省略' },
        method: { type: 'string', description: 'HTTP 方法' },
        url: { type: 'string', description: '完整 URL，可含 {{变量}}' },
        headers: { type: 'object', description: '请求头键值对' },
        params: { type: 'object', description: '查询参数键值对' },
        body: { description: '请求正文：字符串、{type,raw} 包装对象或普通 JSON 对象' },
        bodyType: { type: 'string', enum: ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none'], description: '正文类型' },
        form: { description: '表单字段：数组 [{key,value}] 或普通对象' },
        auth: { type: 'object', additionalProperties: true, description: '认证对象' },
        variables: { type: 'object', description: '请求级变量（secret 变量会打码）' },
        assertions: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '默认断言' },
        purpose: { type: 'string', description: '这个接口用来做什么（给未来的 agent 看）' },
        expectation: { type: 'string', description: '正常响应的预期，例如 200 且 data.id 存在' },
        description: { type: 'string', description: '补充说明' },
        visibility: { type: 'string', enum: ['private', 'shared'], description: '默认 private' },
        key: { type: 'string', description: '稳定标识，项目内唯一，例如 login-token' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签，最多 8 个，如 auth、smoke' },
        status: { type: 'string', enum: ['active', 'draft', 'deprecated'], description: '接口状态，默认 active' },
        notes: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '记忆备注 [{kind:"gotcha"|"convention"|"fixture"|"deprecation",text}]' },
        mode: { type: 'string', enum: ['create', 'update', 'upsert'], description: '默认 upsert：按 key 或 name 复用；create 冲突返回 409；update 不存在返回 404' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        request: { type: 'object' },
        project: { type: 'object' },
        revision: { type: 'integer' },
        created: { type: 'boolean' },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const mode = args.mode === 'create' || args.mode === 'update' ? args.mode : 'upsert'
        if (mode !== 'update' && (typeof args.name !== 'string' || args.name.trim() === '')) {
          return failure(new StoreError('name_required', 'name 不能为空', 400))
        }
        if (mode === 'create' && (typeof args.url !== 'string' || args.url === '')) {
          return failure(new StoreError('url_required', 'url 不能为空', 400))
        }
        if (mode === 'update' && (typeof args.key !== 'string' || args.key === '') && (typeof args.name !== 'string' || args.name === '')) {
          return failure(new StoreError('key_required', 'update 需要 key 或 name', 400))
        }
        const cwd = await sessionCwd(ctx, exec)
        const input = mode === 'update' ? buildPatch(args) : buildRequest(args, args.name)
        if (typeof args.name === 'string' && args.name.trim() !== '') input.name = args.name.trim()
        const out = await saveRequest({
          projectRef: typeof args.project === 'string' && args.project !== '' ? args.project : (cwd !== '' ? cwd : undefined),
          input,
          sessionId: sessionIdOf(exec),
          mode,
        })
        const value = {
          ok: true,
          request: out.request,
          project: out.project,
          revision: out.revision,
        }
        value.created = out.created
        value.summary = (out.created ? '已创建 ' : '已更新 ') + out.request.id + ' 「' + out.request.name + '」' + (out.request.key ? ' key=' + out.request.key : '') + '\n项目: ' + out.project.name + ' (' + out.project.id + ')\n' + out.request.method + ' ' + out.request.url
        return value
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function makeListTool(ctx) {
  return {
    name: 'http_visual_list',
    description:
      '列出「接口台」里已保存的 HTTP 接口（可按项目、关键词过滤），返回 id、名称、方法、URL、用途与预期。用于在发送前发现已有接口，避免重复保存；敏感信息已打码。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时优先当前会话工作区，找不到则列出全部' },
        query: { type: 'string', description: '按名称、URL、方法、purpose、expectation 或 tag 过滤' },
        tag: { type: 'string', description: '只返回带该 tag 的接口' },
        status: { type: 'string', enum: ['active', 'draft', 'deprecated'], description: '按状态过滤' },
        stale: { type: 'boolean', description: '只看从未成功或超过 30 天未验证的接口' },
        detail: { type: 'string', enum: ['brief', 'full'], description: '默认 brief，只返回决策所需字段；full 返回完整请求' },
        limit: { type: 'integer', description: '最多返回条数，默认 50，上限 200' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        projectId: {},
        total: { type: 'integer' },
        truncated: { type: 'boolean' },
        requests: { type: 'array', items: { type: 'object' } },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        let projectId = ''
        let projectName = ''
        if (typeof args.project === 'string' && args.project !== '') {
          const project = findProject(store, args.project)
          if (project === null) return failure(new StoreError('project_not_found', '项目不存在: ' + args.project, 404))
          projectId = project.id
          projectName = project.name
        } else if (cwd !== '') {
          const project = findProject(store, cwd)
          if (project !== null) {
            projectId = project.id
            projectName = project.name
          }
        }
        const limit = Math.max(1, Math.min(Number(args.limit) || 50, 200))
        const staleBefore = Date.now() - 30 * 24 * 60 * 60 * 1000
        const raw = listRequests(projectId, typeof args.query === 'string' ? args.query : '', 200)
        const filtered = raw
          .filter((request) => typeof args.tag !== 'string' || args.tag === '' || (request.tags || []).includes(args.tag))
          .filter((request) => typeof args.status !== 'string' || args.status === '' || request.status === args.status)
          .filter((request) => args.stale !== true || request.lastVerifiedAt === '' || Date.parse(request.lastVerifiedAt) < staleBefore)
        const requests = filtered.slice(0, limit)
        const lines = []
        lines.push(projectId !== '' ? '项目 ' + projectName + ' 的接口（' + requests.length + '）' : '全部接口（' + requests.length + '）')
        for (const request of requests) {
          lines.push('- ' + request.id + ' [' + request.method + '] ' + request.name + ' — ' + request.url + (request.key ? ' · key=' + request.key : ''))
          if (request.purpose) lines.push('  用途: ' + request.purpose)
          if (request.expectation) lines.push('  预期: ' + request.expectation)
          if ((request.tags || []).length > 0) lines.push('  tag: ' + request.tags.join(', '))
          if (request.stats && request.stats.runs > 0) lines.push('  近况: ' + request.stats.runs + ' 次 · 失败 ' + request.stats.failed + ' · 最近 ' + String(request.stats.lastStatus || '') + ' ' + String(request.stats.lastMs || 0) + 'ms')
          if (request.status !== 'active') lines.push('  状态: ' + request.status)
        }
        if (requests.length === 0) lines.push('（暂无；可用 http_visual_save 保存第一个接口）')
        const view = args.detail === 'full'
          ? requests
          : requests.map((request) => ({
              id: request.id,
              name: request.name,
              method: request.method,
              url: request.url,
              key: request.key,
              purpose: request.purpose,
              expectation: request.expectation,
              tags: request.tags,
              status: request.status,
              lastVerifiedAt: request.lastVerifiedAt,
              stats: request.stats,
            }))
        return {
          ok: true,
          projectId: projectId || null,
          total: filtered.length,
          truncated: filtered.length > requests.length,
          requests: view,
          summary: lines.join('\n'),
        }
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function formatFlowRun(value) {
  const run = value.run || {}
  const lines = []
  const flow = value.flow || {}
  const statusText = run.status === 'passed' ? '通过' : '失败'
  lines.push('流程「' + String(flow.name || run.flowName || '') + '」: ' + String(run.steps ? run.steps.length : 0) + ' 步 · ' + statusText + ' · ' + String(run.ms || 0) + 'ms' + (run.environmentName ? ' · 环境 ' + run.environmentName : ''))
  const variables = run.variables || {}
  const keys = Object.keys(variables)
  if (keys.length > 0) lines.push('变量: ' + keys.map((key) => key + '=' + String(variables[key])).join(', '))
  for (const step of run.steps || []) {
    const prefix = String((step.index === undefined ? 0 : step.index) + 1) + '. '
    if (step.skipped === true) {
      lines.push(prefix + '跳过 ' + String(step.name || step.requestId || ''))
      continue
    }
    const mark = step.ok === true ? '✓' : '✗'
    const parts = [mark, String(step.method || ''), String(step.name || '')]
    if (step.status !== null && step.status !== undefined) parts.push('→ ' + String(step.status))
    parts.push(String(step.ms || 0) + 'ms')
    const extracted = Object.keys(step.extract || {}).filter((key) => step.extract[key] && step.extract[key].ok === true)
    if (extracted.length > 0) parts.push('提取 ' + extracted.join(','))
    lines.push(prefix + parts.join(' '))
    if (step.url) lines.push('   ' + String(step.url))
    if (step.error) lines.push('   失败: [' + String(step.error.code || 'error') + '] ' + String(step.error.message || ''))
    const failedAssertions = ((step.assertions && step.assertions.results) || []).filter((item) => item.passed !== true)
    for (const item of failedAssertions) {
      lines.push('   断言失败: ' + String(item.type) + (item.path ? ' ' + item.path : '') + ' ' + String(item.op) + ' ' + String(item.expected) + ' (实际: ' + String(item.actual) + ')')
    }
    for (const key of Object.keys(step.extract || {})) {
      const item = step.extract[key]
      if (item && item.ok !== true) lines.push('   提取失败: ' + key + ' — ' + String(item.error || ''))
    }
  }
  if (value.project) lines.push('项目: ' + value.project.name + ' (' + value.project.id + ')')
  if (run.id) lines.push('运行记录: ' + run.id)
  return lines.join('\n')
}

async function flowStepsFromArgs(args, store, projectId, context = {}) {
  const steps = []
  const requests = Array.isArray(store.requests) ? store.requests : []
  for (const raw of Array.isArray(args.steps) ? args.steps : []) {
    if (raw === null || typeof raw !== 'object') continue
    const position = steps.length + 1
    let requestId = typeof raw.requestId === 'string' && raw.requestId !== '' ? raw.requestId : null
    if (requestId === null && typeof raw.request === 'string' && raw.request !== '') {
      const needle = raw.request.trim().toLowerCase()
      const found = requests.find((request) => request.projectId === projectId && request.id === raw.request)
        || requests.find((request) => request.projectId === projectId && request.name.toLowerCase() === needle)
      if (found === undefined) throw new StoreError('request_not_found', '步骤 ' + position + ' 引用的请求不存在: ' + raw.request, 404)
      requestId = found.id
    }
    if (requestId === null && raw.request !== null && typeof raw.request === 'object') {
      const inline = raw.request
      if (typeof inline.id === 'string' && inline.id !== '') {
        const found = requests.find((request) => request.projectId === projectId && request.id === inline.id)
        if (found === undefined) throw new StoreError('request_not_found', '步骤 ' + position + ' 引用的请求不存在: ' + inline.id, 404)
        requestId = found.id
      } else {
        if (typeof inline.url !== 'string' || inline.url.trim() === '') {
          throw new StoreError('request_url_required', '步骤 ' + position + ' 的内联 request 需要 url', 400)
        }
        const method = String(inline.method || 'GET').toUpperCase()
        const url = inline.url.trim()
        const key = typeof inline.key === 'string' ? inline.key.trim() : ''
        const name = typeof inline.name === 'string' ? inline.name.trim() : ''
        const existing = (key === '' ? undefined : requests.find((request) => request.projectId === projectId && request.key === key))
          || (name === '' ? undefined : requests.find((request) => request.projectId === projectId && request.name.toLowerCase() === name.toLowerCase()))
          || requests.find((request) => request.projectId === projectId && request.url === url && request.method === method)
        if (existing !== undefined) {
          requestId = existing.id
        } else {
          const created = await createRequest({
            projectRef: projectId,
            input: {
              ...inline,
              name: name === '' ? '步骤 ' + position + ' 请求' : name,
              method,
              url,
            },
            sessionId: typeof context.sessionId === 'string' ? context.sessionId : '',
            source: 'agent',
            onDuplicate: 'rename',
          })
          requestId = created.request.id
          requests.push(created.request)
        }
      }
    }
    if (requestId === null) throw new StoreError('request_required', '步骤 ' + position + ' 需要 requestId 或 request 对象', 400)
    assertAssertions(raw.assertions)
    steps.push({
      requestId,
      name: typeof raw.name === 'string' ? raw.name : '',
      enabled: raw.enabled !== false,
      delayMs: raw.delayMs,
      variables: raw.variables,
      assertions: raw.assertions,
      extract: raw.extract,
      timeoutMs: raw.timeoutMs,
      followRedirects: raw.followRedirects,
      verifyTls: raw.verifyTls,
      retries: raw.retries,
      retryDelayMs: raw.retryDelayMs,
    })
  }
  return steps
}

function makeFlowTool(ctx) {
  return {
    name: 'http_visual_flow',
    description:
      '编排并运行「接口台」的可视化流程（场景）：按顺序调用多个已保存接口，把上一步响应里的值提取为变量供后续步骤 {{变量}} 使用，可附加断言、步骤变量、步骤间隔与失败停止，并返回每步入参/出参/断言/提取结果。action=run 运行；save 创建或更新流程；list 列出流程及最近一次运行。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['run', 'save', 'list'], description: '默认 run' },
        flow: { type: 'string', description: '流程 id 或名称（run/save 更新时必填）' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区' },
        name: { type: 'string', description: 'save 时的流程名称' },
        description: { type: 'string', description: 'save 时的流程说明' },
        steps: {
          type: 'array',
          items: { type: 'object', additionalProperties: true },
          description: 'save 时的步骤 [{requestId | request:"请求 id 或名称" | request:{name,method,url,...与 http_visual_save 相同的请求字段}, name, variables, assertions, extract:[{variable,from:"json"|"header"|"status"|"body",path,header,regex,required,defaultValue}], timeoutMs, followRedirects, verifyTls, retries, retryDelayMs, delayMs, enabled}]；内联 request 会按 key/名称/method+url 复用已有请求，否则自动保存。flow 步骤默认遵循项目的宿主网络策略，不会放宽内网访问。'
        },
        variables: { type: 'object', description: 'run 时的初始变量 {name:value}' },
        environment: { type: 'string', description: '环境 id 或名称；省略时用项目当前激活环境' },
        stopOnFailure: { type: 'boolean', description: '失败后是否停止后续步骤' },
        verbosity: { type: 'string', enum: ['summary', 'steps', 'full'], description: '运行结果的详细程度，默认 summary：只返回步骤状态/耗时/断言/提取，不返回请求与响应正文；steps 保留请求与响应头等元数据；full 返回完整步骤（含正文，可能很大）' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        verbosity: { type: 'string' },
        run: { type: 'object' },
        flow: { type: 'object' },
        projectId: {},
        flows: { type: 'array', items: { type: 'object' } },
        project: { type: 'object' },
        revision: { type: 'integer' },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const action = args.action === 'save' || args.action === 'list' ? args.action : 'run'
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const explicitProject = typeof args.project === 'string' && args.project.trim() !== '' ? args.project.trim() : ''
        let project = explicitProject !== ''
          ? findProject(store, explicitProject)
          : (cwd !== '' ? findProject(store, cwd) : null)
        if (action === 'save' && project === null && explicitProject !== '') {
          // A workspace path that has no project yet is created here, matching
          // http_visual_save, so steps are resolved against the intended project
          // instead of silently falling back to the session workspace.
          const ensured = await ensureProjectByCwd(explicitProject)
          project = ensured.project
        }
        if (action !== 'save' && project === null && explicitProject !== '') {
          return failure(new StoreError('project_not_found', '项目不存在: ' + explicitProject, 404))
        }
        const projectId = project === null ? '' : project.id
        if (action === 'list') {
          const flows = listFlows(projectId)
          const lines = []
          lines.push(project === null ? '全部流程（' + flows.length + '）' : '项目 ' + project.name + ' 的流程（' + flows.length + '）')
          for (const flow of flows) {
            lines.push('- ' + flow.id + ' 「' + flow.name + '」 ' + flow.steps.length + ' 步' + (flow.stopOnFailure ? ' · 失败停止' : ''))
            if (flow.description) lines.push('  说明: ' + flow.description)
            if (flow.lastRun) lines.push('  最近运行: ' + (flow.lastRun.status === 'passed' ? '通过' : '失败') + ' · ' + flow.lastRun.ms + 'ms · ' + flow.lastRun.startedAt)
          }
          if (flows.length === 0) lines.push('（暂无流程；用 action=save 创建）')
          return { ok: true, projectId: projectId || null, flows, summary: lines.join('\n') }
        }
        if (action === 'save') {
          const steps = await flowStepsFromArgs(args, store, projectId, { sessionId: sessionIdOf(exec) })
          if (steps.length === 0) return failure(new StoreError('steps_required', 'save 需要至少一个步骤', 400))
          const existing = resolveFlow(store, typeof args.flow === 'string' ? args.flow : '', projectId)
          const payload = {
            name: typeof args.name === 'string' && args.name !== '' ? args.name : (existing ? existing.name : undefined),
            description: args.description,
            steps,
            stopOnFailure: args.stopOnFailure,
          }
          const out = existing === null
            ? await createFlow({
                projectRef: project === null ? (cwd !== '' ? cwd : undefined) : project.id,
                input: payload,
                sessionId: sessionIdOf(exec),
              })
            : await updateFlow(existing.id, payload)
          const flow = out.flow
          return {
            ok: true,
            flow,
            project: out.project || project,
            revision: out.revision,
            summary: (existing === null ? '已创建流程 ' : '已更新流程 ') + flow.id + ' 「' + flow.name + '」 ' + flow.steps.length + ' 步\n' + flow.steps.map((step, index) => (index + 1) + '. ' + (step.requestId || '未绑定') + (step.extract.length ? ' · 提取 ' + step.extract.map((item) => item.variable).join(',') : '')).join('\n'),
          }
        }
        const flow = resolveFlow(store, typeof args.flow === 'string' ? args.flow : '', projectId)
        if (flow === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + String(args.flow || '') + '；先 action=list 查看可用流程，或 action=save 创建', 404))
        const out = await runFlow({
          flowId: flow.id,
          variables: args.variables,
          environment: typeof args.environment === 'string' && args.environment !== '' ? args.environment : undefined,
          stopOnFailure: args.stopOnFailure,
          source: 'agent',
          sessionId: sessionIdOf(exec),
        })
        const verbosity = args.verbosity === 'full' || args.verbosity === 'steps' ? args.verbosity : 'summary'
        const value = {
          ok: out.run.status === 'passed',
          verbosity,
          run: projectFlowRun(out.run, verbosity),
          flow: out.flow,
          project: out.project,
          revision: out.revision,
        }
        value.summary = formatFlowRun(value)
        return value
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function isWorkspacePath(value) {
  return path.isAbsolute(value) || value === '~' || value.startsWith('~/') || value.startsWith('~\\') || value.startsWith('./') || value.startsWith('../')
}

function makeContextTool(ctx) {
  return {
    name: 'http_visual_context',
    description:
      '读取「接口台」项目的记忆摘要：资产计数、命名约定与 tag、环境、最近变更、最近失败、待验证接口和推荐动作。agent 在开始一个项目任务前应先调用它，避免重复造接口、漏掉既有约定。返回 ≤2KB。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区，首次访问会自动登记该项目' },
        query: { type: 'string', description: '可选：只补充与该关键词相关的资产' },
        tags: { type: 'array', items: { type: 'string' }, description: '可选：只补充带这些 tag 的资产' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        project: { type: 'object' },
        counts: { type: 'object' },
        tags: { type: 'array', items: { type: 'object' } },
        environments: { type: 'array', items: { type: 'object' } },
        activeEnvironment: {},
        recentChanges: { type: 'array', items: { type: 'object' } },
        recentFailures: { type: 'array', items: { type: 'object' } },
        stale: { type: 'array', items: { type: 'object' } },
        recommended: { type: 'array', items: { type: 'string' } },
        text: { type: 'string' },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const explicit = typeof args.project === 'string' && args.project.trim() !== '' ? args.project.trim() : ''
        let project = explicit !== '' ? findProject(store, explicit) : (cwd !== '' ? findProject(store, cwd) : null)
        if (project === null) {
          const workspace = explicit !== '' ? (isWorkspacePath(explicit) ? explicit : '') : cwd
          if (workspace === '') {
            return failure(new StoreError('project_not_found', '项目不存在: ' + explicit + '；可改传工作区路径自动登记', 404))
          }
          project = (await ensureProjectByCwd(workspace)).project
        }
        const summary = contextSummary(project.id)
        let text = summary.text
        const needle = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        const wanted = Array.isArray(args.tags) ? args.tags.filter((tag) => typeof tag === 'string' && tag !== '') : []
        if (needle !== '' || wanted.length > 0) {
          const matchedRequests = listRequests(project.id, needle, 50).filter((request) => wanted.every((tag) => (request.tags || []).includes(tag)))
          const matchedCases = listCases(project.id, needle, 50).filter((item) => wanted.every((tag) => (item.tags || []).includes(tag)))
          const matchedSuites = listSuites(project.id, needle, 50).filter((item) => wanted.every((tag) => (item.tags || []).includes(tag)))
          const lines = ['匹配资产: ' + (matchedRequests.length + matchedCases.length + matchedSuites.length)]
          for (const item of matchedRequests.slice(0, 5)) lines.push('- 接口 ' + item.id + ' ' + item.name + (item.key ? ' key=' + item.key : '') + ((item.tags || []).length ? ' [' + item.tags.join(',') + ']' : ''))
          for (const item of matchedCases.slice(0, 5)) lines.push('- 用例 ' + item.id + ' ' + item.name + (item.key ? ' key=' + item.key : ''))
          for (const item of matchedSuites.slice(0, 5)) lines.push('- 套件 ' + item.id + ' ' + item.name + (item.key ? ' key=' + item.key : ''))
          text = (text + '\n' + lines.join('\n')).slice(0, 2000)
        }
        return {
          ok: true,
          project: summary.project,
          counts: summary.counts,
          tags: summary.tags,
          environments: summary.environments,
          recentChanges: summary.recentChanges,
          recentFailures: summary.recentFailures,
          stale: summary.stale,
          recommended: summary.recommended,
          text,
          summary: text,
        }
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function runCounts(run) {
  const summary = publicRunSummary(run)
  return {
    total: summary.stepCount,
    passed: summary.passedSteps,
    failed: summary.failedSteps,
    skipped: summary.skippedSteps,
    notRun: summary.notRunSteps,
    cancelled: summary.cancelledSteps,
  }
}

function failedStepOf(run) {
  for (const step of run.steps || []) {
    if (step.ok === false && step.notRun !== true && step.cancelled !== true && step.skipped !== true) return step
  }
  return null
}

function formatTestRun(run, verbosity) {
  const counts = runCounts(run)
  const lines = []
  lines.push('运行 ' + String(run.id) + ': ' + String(run.status) + ' · ' + String(run.ms || 0) + 'ms · ' + counts.passed + '/' + counts.total + ' 通过' + (counts.failed ? ' · ' + counts.failed + ' 失败' : '') + (counts.notRun ? ' · ' + counts.notRun + ' 未执行' : ''))
  if (run.suiteName) lines.push('套件: ' + run.suiteName)
  if (run.flowName && !run.suiteName) lines.push('用例: ' + run.flowName)
  const failed = failedStepOf(run)
  if (failed) {
    lines.push('首个失败: #' + String((failed.index || 0) + 1) + ' ' + String(failed.name || '') + (failed.status ? ' → ' + String(failed.status) : ''))
    if (failed.error) lines.push('  错误: [' + String(failed.error.code || 'error') + '] ' + String(failed.error.message || ''))
    for (const item of (failed.assertions && failed.assertions.results) || []) {
      if (item.passed === true) continue
      lines.push('  断言: ' + String(item.type) + (item.path ? ' ' + item.path : '') + ' ' + String(item.op) + ' 期望 ' + String(item.expected) + ' 实际 ' + String(item.actual))
    }
  }
  if (verbosity !== 'summary') {
    for (const step of run.steps || []) {
      if (verbosity === 'failures' && step.ok !== false) continue
      const parts = ['#' + String((step.index || 0) + 1), String(step.method || ''), String(step.name || '')]
      if (step.status !== null && step.status !== undefined) parts.push('→ ' + String(step.status))
      parts.push(String(step.ms || 0) + 'ms')
      if (step.notRun) parts.push('未执行')
      if (step.cancelled) parts.push('已取消')
      lines.push(parts.join(' '))
      if (step.error) lines.push('  ' + String(step.error.code || 'error') + ': ' + String(step.error.message || ''))
    }
  }
  return lines.join('\n')
}

function compactRun(run, verbosity) {
  const value = {
    id: run.id,
    status: run.status,
    targetKind: run.targetKind || 'flow',
    flowId: run.flowId,
    flowName: run.flowName,
    suiteId: run.suiteId,
    suiteName: run.suiteName,
    projectId: run.projectId,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    ms: run.ms,
    counts: runCounts(run),
    error: run.error || null,
  }
  if (verbosity === 'summary') {
    const failed = failedStepOf(run)
    value.failedStep = failed ? {
      index: failed.index,
      name: failed.name,
      status: failed.status,
      ms: failed.ms,
      error: failed.error || null,
      assertions: failed.assertions ? {
        passed: failed.assertions.passed,
        total: failed.assertions.total,
        results: (failed.assertions.results || []).filter((item) => item.passed !== true),
      } : null,
    } : null
    return value
  }
  const steps = (run.steps || []).filter((step) => verbosity === 'full' || step.ok === false)
  value.steps = steps.map((step) => ({
    index: step.index,
    stepId: step.stepId,
    caseId: step.caseId || null,
    name: step.name,
    method: step.method,
    url: step.url,
    status: step.status,
    ok: step.ok,
    ms: step.ms,
    size: step.size,
    phase: step.phase,
    notRun: step.notRun === true,
    cancelled: step.cancelled === true,
    error: step.error || null,
    assertions: step.assertions || null,
    extract: step.extract || null,
    response: step.response ? {
      status: step.response.status,
      ms: step.response.ms,
      size: step.response.size,
      contentType: step.response.contentType,
      bodyText: typeof step.response.bodyText === 'string' ? step.response.bodyText.slice(0, 512) : '',
    } : null,
  }))
  return value
}

function historySummary(entry) {
  const request = entry.request && typeof entry.request === 'object' ? entry.request : {}
  const name = typeof request.name === 'string' && request.name !== '' ? request.name : ''
  return [
    entry.id,
    entry.method,
    name !== '' ? name : entry.url,
    entry.status === null || entry.status === undefined ? '无响应' : 'HTTP ' + entry.status,
    entry.ms === null || entry.ms === undefined ? '' : entry.ms + 'ms',
    entry.verdict || (entry.ok === true ? 'passed' : 'failed'),
    entry.masked === true ? 'masked' : '',
  ].filter((part) => part !== '').join(' · ')
}

function clipHistoryEntry(entry, maxBodyChars) {
  const limit = Number.isFinite(Number(maxBodyChars))
    ? Math.max(0, Math.min(Math.trunc(Number(maxBodyChars)), 100000))
    : 20000
  const next = { ...entry }
  if (next.request !== null && typeof next.request === 'object') {
    const request = { ...next.request }
    if (request.body !== null && typeof request.body === 'object' && typeof request.body.raw === 'string' && request.body.raw.length > limit) {
      request.body = { ...request.body, raw: request.body.raw.slice(0, limit), rawClipped: true }
    }
    next.request = request
  }
  if (next.response !== null && typeof next.response === 'object') {
    const response = { ...next.response }
    if (response.binary === true && typeof response.bodyBase64 === 'string' && response.bodyBase64.length > limit) {
      response.bodyBase64 = response.bodyBase64.slice(0, limit)
      response.bodyClipped = true
    } else if (typeof response.bodyText === 'string' && response.bodyText.length > limit) {
      response.bodyText = response.bodyText.slice(0, limit)
      response.bodyClipped = true
    }
    next.response = response
  }
  return next
}

function makeHistoryTool(ctx) {
  return {
    name: 'http_visual_history',
    description:
      '只读查看「接口台」的历史证据：action=get 读取一条完整证据（请求模板、响应样本、断言、环境与变量、bodySha256），action=list 按项目/关键词/来源/判定筛选，action=session 查看某个会话的证据。只读：不发送网络请求、不写 store、不产生 live 事件。需要重新发送时用 http_visual_send 或 http_visual_test action=replay，需要保存为可复用请求时用 http_visual_assets kind=request action=promote。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['get', 'list', 'session'], description: '默认 list' },
        id: { type: 'string', description: 'action=get 时的 historyId（h_...）' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区；list 可用 all 查看全部项目' },
        sessionId: { type: 'string', description: 'action=session 时的会话 id；省略时使用当前会话' },
        q: { type: 'string', description: '按 id、callId、requestId、名称、URL、方法或状态过滤' },
        source: { type: 'string', description: '按来源过滤，例如 panel、agent、flow' },
        verdict: { type: 'string', description: '按判定过滤，例如 passed、failed' },
        status: { type: 'integer', description: '按 HTTP 状态码过滤' },
        before: { type: 'string', description: '分页游标：只返回 createdAt 早于该时间的证据' },
        beforeId: { type: 'string', description: '分页游标：与 before 同一时间戳时继续按 id 翻页' },
        offset: { type: 'integer', description: '跳过多少条，默认 0' },
        limit: { type: 'integer', description: '最多返回条数，默认 20，上限 100' },
        maxBodyChars: { type: 'integer', description: 'get 时请求/响应正文最多返回多少字符，默认 20000' },
        fields: { type: 'array', items: { type: 'string' }, description: 'get 时只返回这些顶层字段（最多 50 个）' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        entry: { type: 'object' },
        entries: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer' },
        next: { type: 'object' },
        projectId: { type: 'string' },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const action = ['get', 'list', 'session'].includes(args.action) ? args.action : 'list'
        const store = loadStore()
        const cwd = await sessionCwd(ctx, exec)
        if (action === 'get') {
          if (typeof args.id !== 'string' || args.id === '') return failure(new StoreError('history_id_required', 'action=get 需要 id（historyId）', 400))
          const scopedProject = resolveToolProject(store, args.project, cwd, { action: 'history get' })
          const item = store.history.find((entry) => entry.id === args.id && entry.projectId === scopedProject.id)
          if (item === undefined) {
            const foreign = store.history.some((entry) => entry.id === args.id)
            if (foreign) return failure(new StoreError('history_project_mismatch', '历史证据不属于当前项目: ' + args.id + '；请切换到它所属的项目再读取', 404, { historyId: args.id }))
            return failure(new StoreError('history_not_found', '历史记录不存在: ' + args.id, 404))
          }
          const entry = clipHistoryEntry(publicHistory(item, store), args.maxBodyChars)
          const view = Array.isArray(args.fields) && args.fields.length > 0 ? pickFields(entry, args.fields) : entry
          return { ok: true, entry: view, summary: '证据 ' + entry.id + '\n' + historySummary(entry) }
        }
        const project = resolveToolProject(store, args.project, cwd, { allowAll: true, action: 'history list' })
        const projectId = project === null ? '' : project.id
        const sessionId = action === 'session'
          ? (typeof args.sessionId === 'string' && args.sessionId !== '' ? args.sessionId : sessionIdOf(exec))
          : (typeof args.sessionId === 'string' ? args.sessionId : '')
        const needle = String(args.q || '').trim().toLowerCase()
        const before = typeof args.before === 'string' && args.before !== '' ? args.before : ''
        const beforeId = typeof args.beforeId === 'string' && args.beforeId !== '' ? args.beforeId : ''
        const offset = before !== '' ? 0 : Math.max(0, Math.trunc(Number(args.offset) || 0))
        const limit = Math.max(1, Math.min(Math.trunc(Number(args.limit) || 20), 100))
        const cursorBefore = (entry) => {
          if (before === '') return true
          const stamp = String(entry.createdAt || '')
          if (stamp < before) return true
          return stamp === before && beforeId !== '' && String(entry.id) < beforeId
        }
        const filtered = store.history
          .filter((entry) => projectId === '' || entry.projectId === projectId)
          .filter((entry) => sessionId === '' || entry.sessionId === sessionId)
          .filter((entry) => typeof args.source !== 'string' || args.source === '' || entry.source === args.source)
          .filter((entry) => typeof args.verdict !== 'string' || args.verdict === '' || entry.verdict === args.verdict)
          .filter((entry) => !Number.isInteger(args.status) || entry.status === args.status)
          .filter((entry) => needle === '' || [entry.id, entry.callId, entry.requestId, entry.url, entry.method, entry.request && entry.request.name, entry.status, entry.verdict].join(' ').toLowerCase().includes(needle))
          .filter(cursorBefore)
          .slice()
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.id).localeCompare(String(a.id)))
        const page = filtered.slice(offset, offset + limit)
        const entries = page.map((entry) => {
          const view = publicHistory(entry, store)
          return {
            id: view.id,
            projectId: view.projectId,
            requestId: view.requestId,
            callId: view.callId,
            createdAt: view.createdAt,
            source: view.source,
            sessionId: view.sessionId,
            tool: view.tool,
            runId: view.runId,
            parentHistoryId: view.parentHistoryId,
            method: view.method,
            url: view.url,
            status: view.status,
            ms: view.ms,
            size: view.size,
            ok: view.ok,
            verdict: view.verdict,
            expectedHttpFailure: view.expectedHttpFailure,
            error: view.error,
            request: view.request ? { name: view.request.name } : null,
            environment: view.environment,
            variables: view.variables,
            secretKeys: view.secretKeys,
            masked: view.masked,
          }
        })
        const lines = [action === 'session' ? '会话证据（' + entries.length + '/' + filtered.length + '）' : '历史证据（' + entries.length + '/' + filtered.length + '）']
        for (const entry of entries) lines.push('- ' + historySummary(entry))
        if (entries.length === 0) lines.push('（暂无匹配证据）')
        const last = page.length > 0 ? page[page.length - 1] : null
        const next = page.length === limit && filtered.length > offset + limit && last !== null
          ? { before: String(last.createdAt || ''), beforeId: String(last.id || ''), offset: 0 }
          : null
        return { ok: true, projectId: projectId || null, total: filtered.length, entries, next, summary: lines.join('\n') }
      } catch (error) {
        return failure(error)
      }
    },
  }
}

const ASSET_KINDS = ['request', 'case', 'suite']

function assetValue(kind, value) {
  if (kind === 'case') return { case: value }
  if (kind === 'suite') return { suite: value }
  return { request: value }
}

function makeAssetsTool(ctx) {
  return {
    name: 'http_visual_assets',
    description:
      '管理「接口台」的可复用资产：kind=request（已保存请求）、case（用例）、suite（套件）。action=list 列表、get 读取、save 创建、update 更新、delete 删除（需 confirm=true）、promote 把一条历史证据保存为请求。用例和套件不再需要先进界面创建；agent 可以用 save/update/delete 全流程维护回归资产。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: ['request', 'case', 'suite'], description: '资产类型，默认 request' },
        action: { type: 'string', enum: ['list', 'get', 'save', 'update', 'delete', 'promote'], description: '默认 list' },
        id: { type: 'string', description: '资产 id（r_/c_/s_...）；get/update/delete 需要' },
        historyId: { type: 'string', description: 'action=promote 时的 historyId（h_...）；kind=request action=save 也可用它直接从证据创建请求' },
        name: { type: 'string', description: 'promote 时新请求的名称；save/update 也可用它覆盖 name' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区' },
        q: { type: 'string', description: 'list 时按名称、key、URL 或 tag 过滤' },
        limit: { type: 'integer', description: 'list 最多返回条数，默认 50，上限 200' },
        input: { type: 'object', additionalProperties: true, description: 'save/update 的资产内容；case 必须含 requestId，suite 含 name 与 steps' },
        confirm: { type: 'boolean', description: 'delete 必须显式 true' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        request: { type: 'object' },
        case: { type: 'object' },
        suite: { type: 'object' },
        requests: { type: 'array', items: { type: 'object' } },
        cases: { type: 'array', items: { type: 'object' } },
        suites: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer' },
        deleted: { type: 'string' },
        affectedSuites: { type: 'array', items: { type: 'object' } },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const kind = ASSET_KINDS.includes(args.kind) ? args.kind : 'request'
        const action = ['list', 'get', 'save', 'update', 'delete', 'promote'].includes(args.action) ? args.action : 'list'
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        let projectId = ''
        if (typeof args.project === 'string' && args.project !== '' && args.project !== 'all') {
          const project = findProject(store, args.project)
          if (project === null) return failure(new StoreError('project_not_found', '项目不存在: ' + args.project, 404))
          projectId = project.id
        } else if (args.project !== 'all' && cwd !== '') {
          const project = findProject(store, cwd)
          if (project !== null) projectId = project.id
        }
        const id = typeof args.id === 'string' ? args.id.trim() : ''
        const input = args.input !== null && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input : null
        const historyTarget = typeof args.historyId === 'string' && args.historyId !== ''
        const requiresProject = action === 'get' || action === 'update' || action === 'delete' || action === 'promote' || (kind === 'request' && action === 'save' && historyTarget)
        if (requiresProject && projectId === '') {
          return failure(new StoreError('project_required', '该操作需要明确项目；请传 project=<id|名称|工作区>，或先用 http_visual_context 登记当前工作区', 400, { kind, action }))
        }
        const scopedAsset = (assetId) => {
          const list = kind === 'request' ? store.requests : kind === 'case' ? store.cases : store.suites
          const entry = (list || []).find((item) => item.id === assetId)
          if (entry === undefined || projectId === '' || entry.projectId === projectId) return null
          return failure(new StoreError('asset_project_mismatch', '资产不属于当前项目: ' + assetId, 404, { kind, id: assetId, projectId }))
        }
        const scopedHistory = (historyId) => {
          const entry = store.history.find((item) => item.id === historyId)
          if (entry === undefined || projectId === '' || entry.projectId === projectId) return null
          return failure(new StoreError('asset_project_mismatch', '历史证据不属于当前项目: ' + historyId, 404, { kind, historyId, projectId }))
        }
        if ((action === 'get' || action === 'update' || action === 'delete') && id !== '') {
          const scoped = scopedAsset(id)
          if (scoped !== null) return scoped
        }
        if (action === 'promote') {
          if (typeof args.historyId !== 'string' || args.historyId === '') return failure(new StoreError('history_id_required', 'action=promote 需要 historyId', 400))
          const scoped = scopedHistory(args.historyId)
          if (scoped !== null) return scoped
          const out = await promoteHistory(args.historyId, { name: args.name })
          return { ok: true, request: out.request, historyId: out.historyId, summary: '已把证据 ' + args.historyId + ' 保存为请求 ' + out.request.id + ' 「' + out.request.name + '」' }
        }
        if (kind === 'request' && action === 'save' && typeof args.historyId === 'string' && args.historyId !== '') {
          const scoped = scopedHistory(args.historyId)
          if (scoped !== null) return scoped
          const out = await promoteHistory(args.historyId, { name: args.name })
          return { ok: true, request: out.request, historyId: out.historyId, summary: '已把证据 ' + args.historyId + ' 保存为请求 ' + out.request.id + ' 「' + out.request.name + '」' }
        }
        if (action === 'list') {
          const limit = Math.max(1, Math.min(Math.trunc(Number(args.limit) || 50), 200))
          const needle = String(args.q || '').trim()
          if (kind === 'request') {
            const rows = listRequests(projectId, needle, limit)
            return { ok: true, total: rows.length, requests: rows, summary: '请求（' + rows.length + '）\n' + rows.map((row) => '- ' + row.id + ' [' + row.method + '] ' + row.name + ' — ' + row.url).join('\n') }
          }
          if (kind === 'case') {
            const rows = listCases(projectId, needle, limit)
            return { ok: true, total: rows.length, cases: rows, summary: '用例（' + rows.length + '）\n' + rows.map((row) => '- ' + row.id + ' ' + row.name + ' · 请求 ' + row.requestId).join('\n') }
          }
          const rows = listSuites(projectId, needle, limit)
          return { ok: true, total: rows.length, suites: rows, summary: '套件（' + rows.length + '）\n' + rows.map((row) => '- ' + row.id + ' ' + row.name + ' · ' + row.steps.length + ' 步').join('\n') }
        }
        if (action === 'get') {
          if (id === '') return failure(new StoreError('asset_id_required', 'action=get 需要 id', 400))
          if (kind === 'request') {
            const item = store.requests.find((entry) => entry.id === id)
            if (item === undefined) return failure(new StoreError('request_not_found', '请求不存在: ' + id, 404))
            const request = publicRequest(item, store)
            return { ok: true, request, summary: '请求 ' + request.id + '\n' + request.method + ' ' + request.url + '\n' + request.name }
          }
          if (kind === 'case') {
            const item = getCase(id)
            return { ok: true, case: item, summary: '用例 ' + item.id + '\n' + item.name + '\n请求: ' + item.requestId }
          }
          const item = getSuite(id)
          return { ok: true, suite: item, summary: '套件 ' + item.id + '\n' + item.name + '\n' + item.steps.length + ' 步' }
        }
        if (action === 'save' || action === 'update') {
          if (input === null) return failure(new StoreError('input_required', 'action=' + action + ' 需要 input 对象', 400))
          if (action === 'update' && id === '') return failure(new StoreError('asset_id_required', 'action=update 需要 id', 400))
          if (kind === 'request') {
            if (action === 'save') {
              const out = await saveRequest({
                projectRef: projectId || (cwd !== '' ? cwd : undefined),
                input: typeof args.name === 'string' && args.name !== '' ? { ...input, name: args.name } : input,
                sessionId: sessionIdOf(exec),
                mode: 'upsert',
              })
              return { ok: true, request: out.request, summary: (out.created ? '已创建请求 ' : '已更新请求 ') + out.request.id + ' 「' + out.request.name + '」' }
            }
            const out = await updateRequest(id, typeof args.name === 'string' && args.name !== '' ? { ...input, name: args.name } : input)
            return { ok: true, request: out.request, summary: '已更新请求 ' + out.request.id + ' 「' + out.request.name + '」' }
          }
          if (kind === 'case') {
            if (action === 'save') {
              const out = await createCase({ projectRef: projectId || (cwd !== '' ? cwd : undefined), cwd: cwd || undefined, input, sessionId: sessionIdOf(exec) })
              return { ok: true, ...assetValue(kind, out.case), summary: '已创建用例 ' + out.case.id + ' 「' + out.case.name + '」' }
            }
            const out = await updateCase(id, input)
            return { ok: true, case: out.case, summary: '已更新用例 ' + out.case.id + ' 「' + out.case.name + '」' }
          }
          if (action === 'save') {
            const out = await createSuite({ projectRef: projectId || (cwd !== '' ? cwd : undefined), cwd: cwd || undefined, input, sessionId: sessionIdOf(exec) })
            return { ok: true, suite: out.suite, summary: '已创建套件 ' + out.suite.id + ' 「' + out.suite.name + '」' }
          }
          const out = await updateSuite(id, input)
          return { ok: true, suite: out.suite, summary: '已更新套件 ' + out.suite.id + ' 「' + out.suite.name + '」' }
        }
        if (id === '') return failure(new StoreError('asset_id_required', 'action=delete 需要 id', 400))
        if (args.confirm !== true) return failure(new StoreError('confirm_required', 'action=delete 需要 confirm=true', 400, { kind, id }))
        if (kind === 'request') {
          const out = await deleteRequest(id)
          return { ok: true, deleted: out.deleted, summary: '已删除请求 ' + out.deleted }
        }
        if (kind === 'case') {
          const out = await deleteCase(id)
          return { ok: true, deleted: out.deleted, affectedSuites: out.affectedSuites, summary: '已删除用例 ' + out.deleted }
        }
        const out = await deleteSuite(id)
        return { ok: true, deleted: out.deleted, summary: '已删除套件 ' + out.deleted }
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function makeTestTool(ctx) {
  return {
    name: 'http_visual_test',
    description:
      '运行和查看「接口台」的用例/套件测试。action=run 运行套件（select=all|failed|tag|case）或用例；list 列出最近运行；report 取 JSON 报告。默认 verbosity=summary 只返回计数与首个失败步骤，避免把完整响应体塞进上下文。历史证据改用 http_visual_history；请求/用例/套件的增删改、复跑与 promote 改用 http_visual_assets 与 http_visual_send（historyId）。旧 action（history/cases/suites/replay/promote/save_*/update_*/delete_*）从 0.14.0 起不再暴露，仍可调用以兼容旧脚本，0.15.0 移除。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['run', 'list', 'report'], description: '默认 run；旧 action 已不再暴露，请用 http_visual_history / http_visual_assets / http_visual_send' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区' },
        suite: { type: 'string', description: '套件 id、key 或名称（action=run）' },
        case: { type: 'string', description: '用例 id、key 或名称（action=run；与 suite 二选一）' },
        select: { type: 'string', enum: ['all', 'failed', 'tag', 'case'], description: '套件步骤选择，默认 all；case 只运行 caseId 指定的套件步骤' },
        tag: { type: 'string', description: 'select=tag 时按用例 tag 过滤' },
        caseId: { type: 'string', description: 'select=case 时套件内要运行的用例 id' },
        environment: { type: 'string', description: '环境 id 或名称；省略时用项目当前激活环境' },
        stopOnFailure: { type: 'boolean', description: '覆盖套件的失败停止设置' },
        verbosity: { type: 'string', enum: ['summary', 'failures', 'full'], description: '默认 summary；failures 只带失败步骤；full 带全部步骤（响应体最多 512B）' },
        runId: { type: 'string', description: 'action=report 时的运行 id' },
        limit: { type: 'integer', description: 'action=list 的条数' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        runId: { type: 'string' },
        status: { type: 'string' },
        counts: { type: 'object' },
        failedStep: {},
        ms: { type: 'integer' },
        run: { type: 'object' },
        runs: { type: 'array', items: { type: 'object' } },
        report: { type: 'object' },
        case: { type: 'object' },
        suite: { type: 'object' },
        request: { type: 'object' },
        historyId: { type: 'string' },
        replay: { type: 'object' },
        deprecated: { type: 'string' },
        result: { type: 'object' },
        history: { type: 'array', items: { type: 'object' } },
        cases: { type: 'array', items: { type: 'object' } },
        suites: { type: 'array', items: { type: 'object' } },
        deleted: { type: 'string' },
        affectedSuites: { type: 'array', items: { type: 'object' } },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        const requested = typeof args.action === 'string' && args.action !== '' ? args.action : 'run'
        if (!['run', 'list', 'report'].includes(requested)) {
          return failure(new StoreError('deprecated_action', 'http_visual_test action=' + requested + ' 已不再执行；请改用 http_visual_history（读取证据）、http_visual_assets（用例/套件/请求管理）或 http_visual_send historyId（复跑）', 400, { action: requested }))
        }
        const action = requested
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const explicit = typeof args.project === 'string' && args.project.trim() !== '' ? args.project.trim() : ''
        const project = explicit !== '' ? findProject(store, explicit) : (cwd !== '' ? findProject(store, cwd) : null)
        const projectId = project === null ? '' : project.id
        const input = args.input !== null && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input : null
        const assetId = typeof args.id === 'string' && args.id !== ''
          ? args.id
          : (typeof args.caseId === 'string' && args.caseId !== '' ? args.caseId : '')
        if (action === 'replay') {
          if (typeof args.historyId !== 'string' || args.historyId === '') return failure(new StoreError('history_id_required', 'action=replay 需要 historyId', 400))
          const out = await replayHistory(args.historyId, {
            source: 'agent',
            sessionId: sessionIdOf(exec),
            environment: typeof args.environment === 'string' ? args.environment : undefined,
            confirm: args.confirm === true,
            tool: 'http_visual_test',
          })
          const status = out.result && out.result.response ? out.result.response.status : null
          const result = compactSendResult(out.result, { select: 'summary', maxBodyChars: 2000 })
          return {
            ok: out.result.ok === true,
            historyId: out.historyId,
            replay: out.replay,
            result,
            deprecated: 'http_visual_test action=replay 已弃用；请改用 http_visual_send historyId=' + args.historyId + '（支持 select/maxBodyChars/fields 预算）',
            summary: '复跑 ' + args.historyId + ' · ' + (status === null ? '无响应' : 'HTTP ' + status) + ' · ' + (out.result.ok ? '通过' : '失败') + (out.replay.snapshot ? ' · 快照' : ' · 已保存请求'),
          }
        }
        if (action === 'promote') {
          if (typeof args.historyId !== 'string' || args.historyId === '') return failure(new StoreError('history_id_required', 'action=promote 需要 historyId', 400))
          const out = await promoteHistory(args.historyId, { name: args.name })
          return { ok: true, request: out.request, summary: '已保存请求 ' + out.request.id + ' ' + out.request.name }
        }
        if (action === 'save_case' || action === 'update_case' || action === 'delete_case') {
          if (action === 'save_case') {
            if (input === null) return failure(new StoreError('input_required', 'save_case 需要 input 对象', 400))
            const out = await createCase({ projectRef: projectId || explicit, cwd: cwd || undefined, input, sessionId: sessionIdOf(exec) })
            return { ok: true, case: out.case, summary: '已创建用例 ' + out.case.id + ' ' + out.case.name }
          }
          if (assetId === '') return failure(new StoreError('case_id_required', 'update_case/delete_case 需要 id', 400))
          if (action === 'update_case') {
            if (input === null) return failure(new StoreError('input_required', 'update_case 需要 input 对象', 400))
            const out = await updateCase(assetId, input)
            return { ok: true, case: out.case, summary: '已更新用例 ' + out.case.id + ' ' + out.case.name }
          }
          if (args.confirm !== true) {
            return failure(new StoreError('confirm_required', 'delete_case 需要 confirm=true；删除会从引用它的套件步骤中移除该用例', 400, { caseId: assetId }))
          }
          const out = await deleteCase(assetId)
          const affected = Array.isArray(out.affectedSuites) ? out.affectedSuites : []
          const disabled = affected.reduce((count, suite) => count + (suite.steps || []).filter((step) => step.disabled).length, 0)
          return {
            ok: true,
            deleted: out.deleted,
            affectedSuites: affected,
            summary: '已删除用例 ' + out.deleted + (affected.length > 0 ? '；已从 ' + affected.map((item) => item.name).join('、') + ' 的步骤中移除引用' + (disabled > 0 ? '，并禁用 ' + disabled + ' 个没有 requestId 的步骤' : '') : ''),
          }
        }
        if (action === 'save_suite' || action === 'update_suite' || action === 'delete_suite') {
          if (action === 'save_suite') {
            if (input === null) return failure(new StoreError('input_required', 'save_suite 需要 input 对象', 400))
            const out = await createSuite({ projectRef: projectId || explicit, cwd: cwd || undefined, input, sessionId: sessionIdOf(exec) })
            return { ok: true, suite: out.suite, summary: '已创建套件 ' + out.suite.id + ' ' + out.suite.name }
          }
          if (assetId === '') return failure(new StoreError('suite_id_required', 'update_suite/delete_suite 需要 id', 400))
          if (action === 'update_suite') {
            if (input === null) return failure(new StoreError('input_required', 'update_suite 需要 input 对象', 400))
            const out = await updateSuite(assetId, input)
            return { ok: true, suite: out.suite, summary: '已更新套件 ' + out.suite.id + ' ' + out.suite.name }
          }
          if (args.confirm !== true) {
            return failure(new StoreError('confirm_required', 'delete_suite 需要 confirm=true；删除套件会连带删除其运行记录', 400, { suiteId: assetId }))
          }
          const out = await deleteSuite(assetId)
          return { ok: true, deleted: out.deleted, summary: '已删除套件 ' + out.deleted }
        }
        if (action === 'list') {
          const runs = listRuns({ projectId, limit: Math.max(1, Math.min(Number(args.limit) || 10, 50)) })
          const lines = ['最近运行（' + runs.length + '）']
          for (const run of runs) lines.push('- ' + run.id + ' ' + run.status + ' · ' + run.stepCount + ' 步 · ' + run.passedSteps + ' 通过 · ' + String(run.startedAt || ''))
          return { ok: true, runs, summary: lines.join('\n') }
        }
        if (action === 'history') {
          const limit = Math.max(1, Math.min(Number(args.limit) || 20, 100))
          const needle = String(args.q || '').trim().toLowerCase()
          const rows = loadStore().history
            .filter((item) => projectId === '' || item.projectId === projectId)
            .filter((item) => needle === '' || [item.id, item.callId, item.requestId, item.url, item.method, item.request && item.request.name, item.status].join(' ').toLowerCase().includes(needle))
            .slice()
            .reverse()
            .slice(0, limit)
            .map((item) => {
              const entry = publicHistory(item, store)
              // Discovery must stay cheap: the request/response bodies can be
              // megabytes, and callers only need the ids to replay or promote.
              return {
                id: entry.id,
                projectId: entry.projectId,
                requestId: entry.requestId,
                callId: entry.callId,
                createdAt: entry.createdAt,
                source: entry.source,
                sessionId: entry.sessionId,
                method: entry.method,
                url: entry.url,
                status: entry.status,
                ms: entry.ms,
                size: entry.size,
                ok: entry.ok,
                verdict: entry.verdict,
                expectedHttpFailure: entry.expectedHttpFailure,
                error: entry.error,
                request: entry.request ? { name: entry.request.name } : null,
                environment: entry.environment,
                variables: entry.variables,
                secretKeys: entry.secretKeys,
                masked: entry.masked,
              }
            })
          const lines = ['最近历史（' + rows.length + '）']
          for (const row of rows) lines.push('- ' + row.id + ' ' + row.method + ' ' + (row.request && row.request.name || '') + ' · ' + (row.status === null ? '无响应' : row.status) + ' · ' + (row.verdict || ''))
          return { ok: true, history: rows, summary: lines.join('\n') }
        }
        if (action === 'cases') {
          const rows = listCases(projectId, String(args.q || ''), Math.max(1, Math.min(Number(args.limit) || 50, 200)))
          return { ok: true, cases: rows, summary: '用例（' + rows.length + '）\n' + rows.map((row) => '- ' + row.id + ' ' + row.name).join('\n') }
        }
        if (action === 'suites') {
          const rows = listSuites(projectId, String(args.q || ''), Math.max(1, Math.min(Number(args.limit) || 50, 200)))
          return { ok: true, suites: rows, summary: '套件（' + rows.length + '）\n' + rows.map((row) => '- ' + row.id + ' ' + row.name).join('\n') }
        }
        if (action === 'report') {
          if (typeof args.runId !== 'string' || args.runId === '') return failure(new StoreError('run_id_required', 'action=report 需要 runId', 400))
          const report = getRunReport(args.runId)
          return { ok: true, report, summary: '报告 ' + report.run.id + ': ' + report.run.status + ' · ' + report.summary.stepCount + ' 步' }
        }
        const verbosity = args.verbosity === 'failures' || args.verbosity === 'full' ? args.verbosity : 'summary'
        let out
        if (typeof args.case === 'string' && args.case.trim() !== '') {
          const needle = args.case.trim().toLowerCase()
          const found = listCases(projectId, '', 200).find((item) => item.id === args.case || (item.key || '').toLowerCase() === needle || item.name.toLowerCase() === needle)
          if (found === undefined) return failure(new StoreError('case_not_found', '用例不存在: ' + args.case + '；可先用 http_visual_assets kind=case action=save 创建，或用 http_visual_flow 运行流程', 404))
          out = await runCase({ caseId: found.id, environment: args.environment, source: 'agent', sessionId: sessionIdOf(exec) })
        } else if (typeof args.suite === 'string' && args.suite.trim() !== '') {
          if (args.select === 'case' && (typeof args.caseId !== 'string' || args.caseId.trim() === '')) {
            return failure(new StoreError('case_id_required', 'select=case 需要 caseId', 400))
          }
          if (args.select === 'tag' && (typeof args.tag !== 'string' || args.tag.trim() === '')) {
            return failure(new StoreError('tag_required', 'select=tag 需要 tag', 400))
          }
          const needle = args.suite.trim().toLowerCase()
          const found = listSuites(projectId, '', 200).find((item) => item.id === args.suite || (item.key || '').toLowerCase() === needle || item.name.toLowerCase() === needle)
          if (found === undefined) return failure(new StoreError('suite_not_found', '套件不存在: ' + args.suite + '；可先用 action=save_suite 创建，或用 http_visual_flow 运行流程', 404))
          out = await runSuite({
            suiteId: found.id,
            select: args.select,
            tag: args.tag,
            caseId: args.caseId,
            environment: args.environment,
            stopOnFailure: args.stopOnFailure,
            source: 'agent',
            sessionId: sessionIdOf(exec),
          })
        } else {
          return failure(new StoreError('target_required', 'action=run 需要 suite 或 case', 400))
        }
        const run = out.run
        const value = {
          ok: run.status === 'passed',
          runId: run.id,
          status: run.status,
          counts: runCounts(run),
          failedStep: failedStepOf(run) ? {
            index: failedStepOf(run).index,
            name: failedStepOf(run).name,
            status: failedStepOf(run).status,
            error: failedStepOf(run).error || null,
          } : null,
          ms: run.ms,
          run: compactRun(run, verbosity),
        }
        value.summary = formatTestRun(run, verbosity)
        return value
      } catch (error) {
        return failure(error)
      }
    },
  }
}

export function apply(ctx) {
  try {
    loadStore()
  } catch {
    /* activation must not fail because of a malformed store */
  }

  ctx.effect(() => {
    const disposeSend = ctx.tools.register(makeSendTool(ctx))
    const disposeSave = ctx.tools.register(makeSaveTool(ctx))
    const disposeList = ctx.tools.register(makeListTool(ctx))
    const disposeFlow = ctx.tools.register(makeFlowTool(ctx))
    const disposeContext = ctx.tools.register(makeContextTool(ctx))
    const disposeTest = ctx.tools.register(makeTestTool(ctx))
    const disposeHistory = ctx.tools.register(makeHistoryTool(ctx))
    const disposeAssets = ctx.tools.register(makeAssetsTool(ctx))
    return () => {
      for (const dispose of [disposeSend, disposeSave, disposeList, disposeFlow, disposeContext, disposeTest, disposeHistory, disposeAssets]) {
        if (typeof dispose === 'function') dispose()
      }
    }
  }, 'dsh-http-request-visual: agent tools')

  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(
      () =>
        scoped.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: createHandler({ version: VERSION }),
        }),
      'dsh-http-request-visual: web routes',
    )
  })
}
