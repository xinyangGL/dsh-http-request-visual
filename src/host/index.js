// dsh-http-request-visual — host half.
//
// The agent tools and the panel share the same operation layer (service.js),
// so a request sent by an agent and one sent from the UI produce identical
// history records, assertions and store commits.

import { loadStore, publicFlow, publicRequest, publicRunSummary, StoreError } from './store.js'
import {
  contextSummary,
  createRequest,
  ensureProjectByCwd,
  listCases,
  listRequests,
  listSuites,
  performSend,
  resolveSessionCwd,
  saveRequest,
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
import { buildGraph } from '../client/graph/model.js'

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
    key: typeof args.key === 'string' ? args.key : '',
    tags: Array.isArray(args.tags) ? args.tags : [],
    status: typeof args.status === 'string' ? args.status : 'active',
    notes: Array.isArray(args.notes) ? args.notes : [],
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
        key: { type: 'string', description: '稳定标识，项目内唯一，例如 login-token' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签，最多 8 个，如 auth、smoke' },
        status: { type: 'string', enum: ['active', 'draft', 'deprecated'], description: '接口状态，默认 active' },
        notes: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '记忆备注 [{kind:"gotcha"|"convention"|"fixture"|"deprecation",text}]' },
        mode: { type: 'string', enum: ['create', 'update', 'upsert'], description: '默认 upsert：按 key 或 name 复用；create 冲突返回 409；update 不存在返回 404' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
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
        const staleBefore = Date.now() - 30 * 24 * 60 * 60 * 1000
        const raw = listRequests(projectId, typeof args.query === 'string' ? args.query : '', 200)
        const requests = raw
          .filter((request) => typeof args.tag !== 'string' || args.tag === '' || (request.tags || []).includes(args.tag))
          .filter((request) => typeof args.status !== 'string' || args.status === '' || request.status === args.status)
          .filter((request) => args.stale !== true || request.lastVerifiedAt === '' || Date.parse(request.lastVerifiedAt) < staleBefore)
          .slice(0, limit)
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
          total: requests.length,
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

function flowStepsFromArgs(args, store, projectId) {
  const steps = []
  for (const raw of Array.isArray(args.steps) ? args.steps : []) {
    if (raw === null || typeof raw !== 'object') continue
    let requestId = typeof raw.requestId === 'string' && raw.requestId !== '' ? raw.requestId : null
    if (requestId === null && typeof raw.request === 'string' && raw.request !== '') {
      const needle = raw.request.trim().toLowerCase()
      const found = (store.requests || []).find((request) => request.projectId === projectId && request.id === raw.request)
        || (store.requests || []).find((request) => request.projectId === projectId && request.name.toLowerCase() === needle)
      if (found) requestId = found.id
    }
    steps.push({
      requestId,
      name: typeof raw.name === 'string' ? raw.name : '',
      enabled: raw.enabled !== false,
      delayMs: raw.delayMs,
      variables: raw.variables,
      assertions: raw.assertions,
      extract: raw.extract,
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
          description: 'save 时的步骤 [{requestId|request, name, variables, assertions, extract:[{variable,from:"json"|"header"|"status"|"body",path,header,regex,required,defaultValue}], delayMs, enabled}]',
        },
        variables: { type: 'object', description: 'run 时的初始变量 {name:value}' },
        environment: { type: 'string', description: '环境 id 或名称；省略时用项目当前激活环境' },
        stopOnFailure: { type: 'boolean', description: '失败后是否停止后续步骤' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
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
          const steps = flowStepsFromArgs(args, store, projectId)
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
        if (flow === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + String(args.flow || ''), 404))
        const out = await runFlow({
          flowId: flow.id,
          variables: args.variables,
          environment: typeof args.environment === 'string' && args.environment !== '' ? args.environment : undefined,
          stopOnFailure: args.stopOnFailure,
          source: 'agent',
          sessionId: sessionIdOf(exec),
        })
        const value = {
          ok: out.run.status === 'passed',
          run: out.run,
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

function formatGraph(value) {
  const project = value.project || {}
  const flow = value.flow
  const lines = []
  lines.push('项目 ' + project.name + ' (' + project.id + ')' + (flow ? ' · 流程「' + flow.name + '」 ' + value.stepCount + ' 步' : ' · 未选择流程'))
  if (value.lastRun) lines.push('最近运行: ' + (value.lastRun.status === 'passed' ? '通过' : '失败') + ' · ' + String(value.lastRun.ms || 0) + 'ms · ' + String(value.lastRun.startedAt || ''))
  const ordered = value.nodes.filter((node) => node.stepIndex > 0).sort((a, b) => a.stepIndex - b.stepIndex)
  if (ordered.length > 0) {
    lines.push('执行顺序:')
    for (const node of ordered) {
      const parts = [String(node.stepIndex) + '.', node.method || '?', node.name || '(接口已删除)']
      if (node.url) parts.push('— ' + node.url)
      if (node.disabled) parts.push('(已禁用)')
      if (node.duplicates > 0) parts.push('×' + String(node.duplicates + 1))
      lines.push(parts.join(' '))
      if (node.extract.length > 0) lines.push('   提取: ' + node.extract.map((item) => item.variable + '(' + item.from + (item.path ? ' ' + item.path : item.header ? ' ' + item.header : '') + ')').join(', '))
      if (node.usedVariables.length > 0) lines.push('   使用变量: ' + node.usedVariables.join(', '))
    }
  }
  const orphans = value.nodes.filter((node) => node.orphan)
  lines.push('未编排接口: ' + String(orphans.length) + (orphans.length > 0 ? ' — ' + orphans.map((node) => node.name || node.requestId).join(', ') : ''))
  if (value.variableEdges.length > 0) {
    lines.push('变量依赖:')
    for (const edge of value.variableEdges) lines.push('- #' + String(edge.fromStep) + ' → #' + String(edge.toStep) + ': ' + edge.label)
  }
  lines.push('人工标注边: ' + String(value.annotationCount) + '（不参与执行） · 静音边: ' + String(value.muteCount))
  lines.push('（只读视图；执行顺序来自流程步骤，图不驱动执行）')
  return lines.join('\n')
}

function makeGraphTool(ctx) {
  return {
    name: 'http_visual_graph',
    description:
      '只读查看「接口台」的空间业务图：流程步骤顺序、接口、变量依赖、未编排接口、人工标注与静音边。不执行、不修改；需要运行请用 http_visual_flow。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区' },
        flow: { type: 'string', description: '流程 id 或名称；省略时使用空间内第一个流程' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
    async execute(args, exec) {
      try {
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const explicitProject = typeof args.project === 'string' ? args.project.trim() : ''
        const project = explicitProject !== '' ? findProject(store, explicitProject) : (cwd !== '' ? findProject(store, cwd) : null)
        if (project === null) {
          if (explicitProject !== '') return failure(new StoreError('project_not_found', '项目不存在: ' + explicitProject, 404))
          return failure(new StoreError('project_required', '请提供 project（项目 id、名称或工作区路径）', 400))
        }
        const requests = (store.requests || []).filter((request) => request.projectId === project.id).map((request) => publicRequest(request, store))
        const flows = listFlows(project.id)
        let flow = null
        if (typeof args.flow === 'string' && args.flow.trim() !== '') {
          flow = resolveFlow(store, args.flow.trim(), project.id)
          if (flow === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + args.flow.trim(), 404))
        } else if (flows.length > 0) {
          flow = resolveFlow(store, flows[0].id, project.id)
        }
        const graph = store.graphs && store.graphs[project.id] ? store.graphs[project.id] : null
        const derived = buildGraph({ requests, flow: flow === null ? null : publicFlow(flow), graph })
        const nodeById = new Map(derived.nodes.map((node) => [node.id, node]))
        const nodes = derived.nodes.map((node) => {
          const step = node.data.step || null
          const request = node.data.request || null
          return {
            id: node.id,
            requestId: node.data.requestId,
            name: request ? request.name : '',
            method: request ? request.method : '',
            url: request ? request.url : '',
            stepIndex: node.data.stepIndex,
            orphan: node.data.orphan === true,
            disabled: step ? step.enabled === false : false,
            duplicates: node.duplicates || 0,
            extract: step && Array.isArray(step.extract)
              ? step.extract.map((item) => ({
                  variable: item.variable,
                  from: item.from,
                  path: item.path,
                  header: item.header,
                  regex: item.regex,
                  required: item.required,
                  defaultValue: item.defaultValue,
                }))
              : [],
            usedVariables: [],
          }
        })
        const summaryById = new Map(nodes.map((node) => [node.id, node]))
        const variableEdges = []
        for (const edge of derived.edges) {
          if (!edge.data || edge.data.kind !== 'variable') continue
          const target = summaryById.get(edge.target)
          if (target) for (const variable of edge.data.variables || []) if (!target.usedVariables.includes(variable)) target.usedVariables.push(variable)
          variableEdges.push({
            from: edge.source,
            to: edge.target,
            fromStep: nodeById.get(edge.source) ? nodeById.get(edge.source).data.stepIndex : 0,
            toStep: nodeById.get(edge.target) ? nodeById.get(edge.target).data.stepIndex : 0,
            label: edge.label || '',
            variables: edge.data.variables || [],
          })
        }
        const listed = flows.find((item) => item.id === (flow ? flow.id : '')) || null
        const value = {
          ok: true,
          project: { id: project.id, name: project.name, path: project.path, kind: project.kind, status: project.status },
          flow: flow === null ? null : { id: flow.id, name: flow.name, description: flow.description, stopOnFailure: flow.stopOnFailure, stepCount: flow.steps.length },
          lastRun: listed ? listed.lastRun : null,
          stepCount: derived.stepCount,
          requestCount: derived.requestCount,
          orphanCount: derived.orphanCount,
          annotationCount: graph && graph.annotations && Array.isArray(graph.annotations.edges) ? graph.annotations.edges.length : 0,
          muteCount: graph && Array.isArray(graph.mutes) ? graph.mutes.length : 0,
          nodes,
          variableEdges,
          edges: derived.edges.map((edge) => ({
            kind: edge.data ? edge.data.kind : 'edge',
            from: edge.source,
            to: edge.target,
            label: edge.label || '',
            steps: edge.data && edge.data.steps ? edge.data.steps : null,
            variables: edge.data && edge.data.variables ? edge.data.variables : null,
          })),
        }
        value.summary = formatGraph(value)
        return value
      } catch (error) {
        return failure(error)
      }
    },
  }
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
        project: { type: 'string', description: '项目 id、项目名或工作区路径；省略时使用当前会话工作区' },
        query: { type: 'string', description: '可选：只补充与该关键词相关的资产' },
        tags: { type: 'array', items: { type: 'string' }, description: '可选：只补充带这些 tag 的资产' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
    async execute(args, exec) {
      try {
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const explicit = typeof args.project === 'string' && args.project.trim() !== '' ? args.project.trim() : ''
        const project = explicit !== '' ? findProject(store, explicit) : (cwd !== '' ? findProject(store, cwd) : null)
        if (project === null) {
          return failure(new StoreError('project_required', '请提供 project（项目 id、名称或工作区路径）', 400))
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

function makeTestTool(ctx) {
  return {
    name: 'http_visual_test',
    description:
      '运行或查看「接口台」的用例/套件测试。action=run 运行套件（select=all|failed|tag|case）或用例；action=list 列出最近运行；action=report 取 JSON 报告。默认 verbosity=summary 只返回计数与首个失败步骤，避免把完整响应体塞进上下文。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['run', 'list', 'report'], description: '默认 run' },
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
        limit: { type: 'integer', description: 'action=list 的条数，默认 10' },
      },
      required: [],
    },
    output: { schema: outputObject(), render: renderSummary },
    async execute(args, exec) {
      try {
        const action = args.action === 'list' || args.action === 'report' ? args.action : 'run'
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const explicit = typeof args.project === 'string' && args.project.trim() !== '' ? args.project.trim() : ''
        const project = explicit !== '' ? findProject(store, explicit) : (cwd !== '' ? findProject(store, cwd) : null)
        const projectId = project === null ? '' : project.id
        if (action === 'list') {
          const runs = listRuns({ projectId, limit: Math.max(1, Math.min(Number(args.limit) || 10, 50)) })
          const lines = ['最近运行（' + runs.length + '）']
          for (const run of runs) lines.push('- ' + run.id + ' ' + run.status + ' · ' + run.stepCount + ' 步 · ' + run.passedSteps + ' 通过 · ' + String(run.startedAt || ''))
          return { ok: true, runs, summary: lines.join('\n') }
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
          if (found === undefined) return failure(new StoreError('case_not_found', '用例不存在: ' + args.case, 404))
          out = await runCase({ caseId: found.id, environment: args.environment, source: 'agent', sessionId: sessionIdOf(exec) })
        } else if (typeof args.suite === 'string' && args.suite.trim() !== '') {
          const needle = args.suite.trim().toLowerCase()
          const found = listSuites(projectId, '', 200).find((item) => item.id === args.suite || (item.key || '').toLowerCase() === needle || item.name.toLowerCase() === needle)
          if (found === undefined) return failure(new StoreError('suite_not_found', '套件不存在: ' + args.suite, 404))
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
    const disposeGraph = ctx.tools.register(makeGraphTool(ctx))
    const disposeContext = ctx.tools.register(makeContextTool(ctx))
    const disposeTest = ctx.tools.register(makeTestTool(ctx))
    return () => {
      for (const dispose of [disposeSend, disposeSave, disposeList, disposeFlow, disposeGraph, disposeContext, disposeTest]) {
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
