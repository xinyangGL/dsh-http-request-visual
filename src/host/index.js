// dsh-http-request-visual — host half.
//
// Three agent tools and the panel share the same operation layer (service.js),
// so a request sent by an agent and one sent from the UI produce identical
// history records, assertions and store commits.

import { loadStore, StoreError } from './store.js'
import {
  createRequest,
  listRequests,
  performSend,
  resolveSessionCwd,
} from './service.js'
import { createHandler } from './routes.js'
import { CLIENT_ID, ROUTE_PREFIX, VERSION } from './version.js'
import { findProject } from './projects.js'

export const name = CLIENT_ID
export const inject = ['tools']

const BODY_LIMIT = 20000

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

function bodyFromArgs(args) {
  const requested = typeof args.bodyType === 'string' ? args.bodyType : ''
  const type = requested || (typeof args.body === 'string' && args.body !== '' ? 'json' : 'none')
  const body = {
    type,
    raw: '',
    rawLanguage: type === 'xml' ? 'xml' : 'json',
    urlencoded: [],
    formdata: [],
    binaryBase64: '',
  }
  if (type === 'urlencoded' || type === 'formdata') {
    const rows = rowList(args.form !== undefined ? args.form : [])
    if (type === 'urlencoded') body.urlencoded = rows
    else body.formdata = rows
    return body
  }
  if (type === 'binary') {
    body.binaryBase64 = typeof args.body === 'string' ? args.body : ''
    return body
  }
  if (type !== 'none' && typeof args.body === 'string') body.raw = args.body
  return body
}

function buildRequest(args, fallbackName) {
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
  }
}

function buildPatch(args) {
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

function headersToList(headers) {
  if (Array.isArray(headers)) return headers.map((row) => [String(row.key), String(row.value)])
  if (headers !== null && typeof headers === 'object') return Object.entries(headers).map(([key, value]) => [key, String(value)])
  return []
}

function formatSend(value) {
  const lines = []
  const result = value.result || {}
  const request = result.request || value.request || null
  if (request !== null) {
    lines.push(String(request.method || '') + ' ' + String(request.url || ''))
  }
  if (result.response) {
    lines.push('HTTP ' + result.response.status + ' ' + (result.response.statusText || '') + ' · ' + result.timing.ms + 'ms · ' + result.response.size + 'B')
    if (Array.isArray(result.response.redirects) && result.response.redirects.length > 0) {
      lines.push('重定向: ' + result.response.redirects.map((item) => item.status + ' ' + item.url).join(' -> '))
    }
  } else {
    lines.push('请求失败: [' + String(result.code || value.code || 'error') + '] ' + String(result.message || value.error || ''))
    if (result.error && typeof result.error === 'object' && result.error.message) lines.push(String(result.error.message))
    if (Array.isArray(result.error && result.error.missing)) lines.push('缺失变量: ' + result.error.missing.join(', '))
  }
  if (result.assertions && result.assertions.total > 0) {
    lines.push('断言: ' + result.assertions.passed + '/' + result.assertions.total + ' 通过')
    for (const item of result.assertions.results || []) {
      if (item.passed === true) continue
      lines.push('  ✗ ' + String(item.type) + (item.path ? ' ' + item.path : '') + ' ' + String(item.op) + ' ' + String(item.expected) + ' (实际: ' + String(item.actual) + ')')
    }
  }
  if (Array.isArray(result.warnings) && result.warnings.length > 0) lines.push('提示: ' + result.warnings.join(' / '))
  const response = result.response
  if (response) {
    lines.push('--- 响应头 ---')
    for (const [key, value2] of headersToList(response.headers)) lines.push(key + ': ' + value2)
    lines.push('--- 响应正文 ---')
    if (response.binary) {
      lines.push('（二进制响应，' + response.size + ' 字节，base64 前 2000 字符）')
      lines.push(String(response.bodyBase64 || '').slice(0, 2000))
    } else {
      const body = String(response.bodyText || '')
      lines.push(body.length > BODY_LIMIT ? body.slice(0, BODY_LIMIT) + '…（已截断）' : body)
    }
    if (response.truncated) lines.push('…（响应超过展示上限，已截断）')
  }
  if (value.historyId) lines.push('历史: ' + value.historyId)
  if (value.project) lines.push('项目: ' + value.project.name + ' (' + value.project.id + ')')
  if (value.savedRequest) lines.push('已保存: ' + value.savedRequest.id + ' ' + value.savedRequest.name)
  if (Array.isArray(value.warnings) && value.warnings.length > 0) lines.push('警告: ' + value.warnings.join(' / '))
  return lines.join('\n')
}

function outputObject(summary) {
  return { type: 'object', additionalProperties: true, required: ['ok', 'summary'], properties: { ok: { type: 'boolean' }, summary: { type: 'string' } } }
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
      '通过「接口台」发送一次 HTTP 请求，并把结果写入项目历史（与 GUI 面板共用同一条发送链路）。支持 requestId 复用已保存请求，或用 method/url/headers/body 内联请求；支持 {{变量}}、环境、Bearer/Basic/API Key、重定向与超时控制，可附带断言。默认不保存请求，save=true 时同时存为可复用接口。正文超过 20000 字符会截断，二进制响应以 base64 返回。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        requestId: { type: 'string', description: '已保存请求的 id（r_...）；给出后只需覆盖想改的字段' },
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前 DSH 会话工作区' },
        environment: { type: 'string', description: '环境 id 或名称；省略时使用该项目当前激活环境' },
        method: { type: 'string', description: 'HTTP 方法，默认 GET（有正文时 POST）' },
        url: { type: 'string', description: '完整 URL，可含 {{变量}}' },
        headers: { type: 'object', description: '请求头键值对，如 {"Content-Type":"application/json"}' },
        params: { type: 'object', description: '查询参数键值对' },
        body: { type: 'string', description: '请求正文；form/urlencoded 时请用 form' },
        bodyType: { type: 'string', enum: ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none'], description: '正文类型，默认 json' },
        form: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'urlencoded/formdata 字段 [{key,value}]' },
        auth: { type: 'object', additionalProperties: true, description: '认证对象 {type:"bearer"|"basic"|"apiKey", token/username/password/key/value, in:"header"|"query"}' },
        variables: { type: 'object', description: '调用级变量覆盖 {name:value}，优先级最高' },
        assertions: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '断言 [{type:"status"|"json"|"body"|"header"|"time", op, expected, path, header}]' },
        timeoutMs: { type: 'integer', description: '超时毫秒，默认 30000，上限 120000' },
        followRedirects: { type: 'boolean', description: '是否跟随重定向，默认 true' },
        verifyTls: { type: 'boolean', description: '是否校验 TLS 证书，默认 true' },
        allowPrivateNetwork: { type: 'boolean', description: '是否允许访问内网地址，默认允许但会记录警告' },
        save: { type: 'boolean', description: '发送后是否保存为可复用请求，默认 false' },
        saveName: { type: 'string', description: '保存时使用的名称' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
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
        }
        if (options.requestId !== undefined) {
          const patch = buildPatch(args)
          if (Object.keys(patch).length > 0) options.request = patch
        } else {
          if (typeof args.url !== 'string' || args.url === '') {
            return failure(new StoreError('url_required', '未给出 requestId 时必须提供 url', 400))
          }
          options.request = buildRequest(args, args.saveName)
        }
        const out = await performSend(options)
        const value = {
          ok: out.result.ok === true,
          code: out.result.code || null,
          request: out.result.request,
          response: out.result.response,
          assertions: out.result.assertions,
          historyId: out.historyId,
          project: out.project,
          revision: out.revision,
          savedRequest: out.savedRequest,
          warnings: out.result.warnings || [],
          result: out.result,
        }
        value.summary = formatSend(value)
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
      '把一个 HTTP 请求保存到「接口台」项目，形成可复用、可命名的接口（带 purpose 用途与 expectation 预期，方便下次直接调用或给其他 agent 复用）。同一项目内名称必须唯一；重名会返回 duplicate_name 与已有 id。敏感头与 secret 变量在存储和返回中都会打码。',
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
        body: { type: 'string', description: '请求正文' },
        bodyType: { type: 'string', enum: ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none'], description: '正文类型' },
        form: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '表单字段' },
        auth: { type: 'object', additionalProperties: true, description: '认证对象' },
        variables: { type: 'object', description: '请求级变量（secret 变量会打码）' },
        assertions: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '默认断言' },
        purpose: { type: 'string', description: '这个接口用来做什么（给未来的 agent 看）' },
        expectation: { type: 'string', description: '正常响应的预期，例如 200 且 data.id 存在' },
        description: { type: 'string', description: '补充说明' },
        visibility: { type: 'string', enum: ['private', 'shared'], description: '默认 private' },
      },
      required: ['name'],
    },
    output: { schema: outputObject(), render: renderSummary },
    async execute(args, exec) {
      try {
        if (typeof args.name !== 'string' || args.name.trim() === '') {
          return failure(new StoreError('name_required', 'name 不能为空', 400))
        }
        if (typeof args.url !== 'string' || args.url === '') {
          return failure(new StoreError('url_required', 'url 不能为空', 400))
        }
        const cwd = await sessionCwd(ctx, exec)
        const request = buildRequest(args, args.name)
        request.name = args.name.trim()
        const out = await createRequest({
          projectRef: typeof args.project === 'string' && args.project !== '' ? args.project : (cwd !== '' ? cwd : undefined),
          input: request,
          sessionId: sessionIdOf(exec),
          onDuplicate: 'error',
          source: 'agent',
        })
        const value = {
          ok: true,
          request: out.request,
          project: out.project,
          revision: out.revision,
        }
        value.summary = '已保存 ' + out.request.id + ' 「' + out.request.name + '」\n项目: ' + out.project.name + ' (' + out.project.id + ')\n' + out.request.method + ' ' + out.request.url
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
        query: { type: 'string', description: '按名称、URL 或方法过滤' },
        limit: { type: 'integer', description: '最多返回条数，默认 50，上限 200' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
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
        const requests = listRequests(projectId, typeof args.query === 'string' ? args.query : '', limit)
        const lines = []
        lines.push(projectId !== '' ? '项目 ' + projectName + ' 的接口（' + requests.length + '）' : '全部接口（' + requests.length + '）')
        for (const request of requests) {
          lines.push('- ' + request.id + ' [' + request.method + '] ' + request.name + ' — ' + request.url)
          if (request.purpose) lines.push('  用途: ' + request.purpose)
          if (request.expectation) lines.push('  预期: ' + request.expectation)
        }
        if (requests.length === 0) lines.push('（暂无；可用 http_visual_save 保存第一个接口）')
        return {
          ok: true,
          projectId: projectId || null,
          total: requests.length,
          requests,
          summary: lines.join('\n'),
        }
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
    return () => {
      for (const dispose of [disposeSend, disposeSave, disposeList]) {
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
