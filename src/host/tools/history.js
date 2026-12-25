// http_visual_history: read-only evidence queries.

import { loadStore, publicHistory } from '../store.js'
import { StoreError } from '../errors.js'
import { failure, pickFields, resolveToolProject, sessionCwd, sessionIdOf, outputObject, renderSummary } from './shared.js'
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


export function makeHistoryTool(ctx) {
  return {
    name: 'http_visual_history',
    description:
      '只读查看「接口台」历史证据：action=get 读一条（请求模板、响应样本、断言、环境与变量），action=list 筛选，action=session 看一个会话。本工具不发请求、不写 store、不产生实时事件。复跑用 http_visual_send historyId；保存为请求用 http_visual_assets kind=request action=promote。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['get', 'list', 'session'], description: '默认 list' },
        id: { type: 'string', description: 'action=get 时的 historyId（h_...）' },
        project: { type: 'string', description: '项目 id、名称或工作区；省略用当前会话工作区；仅 list 可传 all' },
        sessionId: { type: 'string', description: 'action=session 时的会话 id；省略时使用当前会话' },
        q: { type: 'string', description: '按 id、callId、requestId、名称、URL、方法或状态过滤' },
        source: { type: 'string', enum: ['panel', 'agent', 'mcp', 'import'], description: '按来源过滤：panel（界面发送）、agent（工具发送）、mcp、import' },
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
        fieldsMissing: { type: 'array', items: { type: 'string' }, description: 'action=get 传 fields 时，不存在的字段路径' },
        total: { type: 'integer' },
        next: {
          description: '下一页游标；没有下一页时为 null',
          oneOf: [{ type: 'object' }, { type: 'null' }],
        },
        projectId: {
          description: 'project=all 时为 null；否则为项目 id',
          oneOf: [{ type: 'string' }, { type: 'null' }],
        },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        if (args.action !== undefined && !['get', 'list', 'session'].includes(args.action)) return failure(new StoreError('invalid_arguments', '不支持的 action: ' + String(args.action), 400))
        const action = args.action === undefined ? 'list' : args.action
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
          const fields = Array.isArray(args.fields) && args.fields.length > 0 ? args.fields : null
          const missing = []
          const view = fields === null ? entry : pickFields(entry, fields, { missing })
          const value = {
            ok: true,
            entry: view,
            summary: fields === null
              ? '证据 ' + entry.id + '\n' + historySummary(entry)
              : '证据 ' + entry.id + '（字段投影: ' + fields.join(', ') + '）',
          }
          if (missing.length > 0) value.fieldsMissing = missing
          return value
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

