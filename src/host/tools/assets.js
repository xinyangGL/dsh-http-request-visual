// http_visual_assets: one management surface for saved requests, cases,
// suites and flows, plus the project overview that replaces the old context tool.

import path from 'node:path'
import { loadStore, publicRequest } from '../store.js'
import { StoreError } from '../errors.js'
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
  promoteHistory,
  saveRequest,
  updateCase,
  updateRequest,
  updateSuite,
} from '../service.js'
import { createFlow, deleteFlow, listFlows, resolveFlow, updateFlow } from '../flows.js'
import {
  assertAssertions,
  assertExtractors,
  assetRequestInput,
  buildPatch,
  failure,
  outputObject,
  renderSummary,
  resolveToolProject,
  sessionCwd,
  sessionIdOf,
} from './shared.js'

const ASSET_KINDS = ['request', 'case', 'suite', 'flow']

function isWorkspacePath(value) {
  return path.isAbsolute(value) || value === '~' || value.startsWith('~/') || value.startsWith('~\\') || value.startsWith('./') || value.startsWith('../')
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
        const found = requests.find((request) => request.id === inline.id)
        if (found === undefined) throw new StoreError('request_not_found', '步骤 ' + position + ' 引用的请求不存在: ' + inline.id, 404)
        if (found.projectId !== projectId) throw new StoreError('request_project_mismatch', '步骤 ' + position + ' 引用的请求属于其他项目: ' + inline.id, 400, { step: position, requestId: found.id })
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
    const owned = requests.find((request) => request.id === requestId)
    if (owned === undefined) throw new StoreError('request_not_found', '步骤 ' + position + ' 引用的请求不存在: ' + requestId, 404, { step: position, requestId })
    if (owned.projectId !== projectId) throw new StoreError('request_project_mismatch', '步骤 ' + position + ' 引用的请求属于其他项目: ' + requestId, 400, { step: position, requestId })
    assertAssertions(raw.assertions)
    assertExtractors(raw.extract)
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
      allowPrivateNetwork: raw.allowPrivateNetwork,
      retries: raw.retries,
      retryDelayMs: raw.retryDelayMs,
    })
  }
  return steps
}

function listAssetSummary(label, rows, total, render) {
  const lines = [label + '（' + total + (rows.length < total ? '，显示前 ' + rows.length : '') + '）']
  if (rows.length === 0) lines.push('（暂无匹配资产）')
  for (const row of rows) lines.push(render(row))
  return lines.join('\n')
}

function assetValue(kind, value) {
  if (kind === 'case') return { case: value }
  if (kind === 'suite') return { suite: value }
  if (kind === 'flow') return { flow: value }
  return { request: value }
}


export function makeAssetsTool(ctx) {
  return {
    name: 'http_visual_assets',
    description:
      '管理「接口台」资产与项目概览。kind=request|case|suite|flow；overview 读摘要（可按 q、tags 补充，省略项目时自动登记当前工作区）；list/get/save/update/delete 管理资产；promote 把历史证据存为请求。其他操作需明确项目；仅 list 可传 project=all；delete 需 confirm=true；运行用 http_visual_run。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: ['request', 'case', 'suite', 'flow'], description: '资产类型，默认 request' },
        action: { type: 'string', enum: ['overview', 'list', 'get', 'save', 'update', 'delete', 'promote'], description: '默认 list' },
        id: { type: 'string', description: '资产 id 或名称；flow 的 get/update/delete 可用 id、key 或名称' },
        historyId: { type: 'string', description: 'promote 或 kind=request save 时直接使用的历史证据 id' },
        name: { type: 'string', description: 'promote 的新请求名；save/update 时覆盖名称' },
        project: { type: 'string', description: '项目 id、名称或工作区；省略用当前会话工作区；仅 list 可传 all' },
        q: { type: 'string', description: 'list 按名称、key、URL 或 tag 过滤；overview 用关键词补充匹配资产' },
        tag: { type: 'string', description: 'list 只返回带该 tag 的 request/case/suite' },
        status: { type: 'string', enum: ['active', 'draft', 'deprecated'], description: 'list 按状态过滤 request/case/suite' },
        stale: { type: 'boolean', description: 'list 只看从未成功或超过 30 天未验证的请求' },
        tags: { type: 'array', items: { type: 'string' }, description: '仅 overview：只补充同时带这些 tag 的资产' },
        limit: { type: 'integer', description: 'list 最多返回条数，默认 50，上限 200' },
        input: {
          type: 'object',
          additionalProperties: true,
          description: 'save/update 的内容。request 接受 name/method/url/headers/params/body/bodyType/form/auth/variables/assertions/key/tags/status/notes/purpose/expectation/description/contract/visibility；case 需要 requestId（可选 assertions/extract/variables/rows）；suite 需要 steps（每步 requestId/caseId）；flow 接受 name/description/stopOnFailure/steps（每步 requestId 或内联 request、name、enabled、delayMs、timeoutMs、followRedirects、verifyTls、allowPrivateNetwork、retries、retryDelayMs、variables、assertions、extract）',
          properties: {
            name: { type: 'string' },
            key: { type: 'string' },
            description: { type: 'string' },
            purpose: { type: 'string' },
            expectation: { type: 'string' },
            contract: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            status: { type: 'string', enum: ['active', 'draft', 'deprecated'] },
            visibility: { type: 'string', enum: ['private', 'shared'] },
            method: { type: 'string' },
            url: { type: 'string' },
            headers: { type: 'object' },
            params: { type: 'object' },
            body: {},
            bodyType: { type: 'string', enum: ['json', 'text', 'xml', 'urlencoded', 'formdata', 'binary', 'none'] },
            auth: { type: 'object', additionalProperties: true },
            variables: {},
            assertions: { type: 'array', items: { type: 'object', additionalProperties: true } },
            requestId: { type: 'string' },
            extract: { type: 'array', items: { type: 'object', additionalProperties: true } },
            rows: { type: 'array', items: { type: 'object', additionalProperties: true } },
            steps: { type: 'array', items: { type: 'object', additionalProperties: true } },
            notes: { type: 'array', items: { type: 'object', additionalProperties: true } },
            stopOnFailure: { type: 'boolean' },
            mode: { type: 'string', enum: ['create', 'update', 'upsert'], description: 'kind=request action=save 时使用，默认 upsert' },
          },
        },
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
        flow: { type: 'object' },
        flows: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer' },
        truncated: { type: 'boolean' },
        deleted: { type: 'string' },
        historyId: { type: 'string' },
        created: { type: 'boolean' },
        affectedSuites: { type: 'array', items: { type: 'object' } },
        project: { type: 'object' },
        revision: { type: 'integer' },
        projectId: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        counts: { type: 'object' },
        tags: { type: 'array', items: { type: 'object' } },
        environments: { type: 'array', items: { type: 'object' } },
        activeEnvironment: {},
        recentChanges: { type: 'array', items: { type: 'object' } },
        recentFailures: { type: 'array', items: { type: 'object' } },
        stale: { type: 'array', items: { type: 'object' } },
        recommended: { type: 'array', items: { type: 'string' } },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        if (args.kind !== undefined && !ASSET_KINDS.includes(args.kind)) return failure(new StoreError('invalid_arguments', '不支持的 kind: ' + String(args.kind), 400))
        const kind = args.kind === undefined ? 'request' : args.kind
        if (args.action !== undefined && !['overview', 'list', 'get', 'save', 'update', 'delete', 'promote'].includes(args.action)) return failure(new StoreError('invalid_arguments', '不支持的 action: ' + String(args.action), 400))
        const action = args.action === undefined ? 'list' : args.action
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        if (action === 'overview') {
          const explicit = typeof args.project === 'string' && args.project.trim() !== '' ? args.project.trim() : ''
          let project = explicit !== '' ? findProjectForOverview(store, explicit) : (cwd !== '' ? findProjectForOverview(store, cwd) : null)
          if (project === null) {
            const workspace = explicit !== '' ? (isWorkspacePath(explicit) ? explicit : '') : cwd
            if (workspace === '') {
              return explicit !== ''
                ? failure(new StoreError('project_not_found', '项目不存在: ' + explicit + '；可改传工作区路径自动登记', 404))
                : failure(new StoreError('project_required', '无法定位当前会话的工作区；请传 project=<id|名称|工作区>', 400))
            }
            project = (await ensureProjectByCwd(workspace)).project
          }
          const summary = contextSummary(project.id)
          let text = summary.text
          const needle = typeof args.q === 'string' ? args.q.trim().toLowerCase() : ''
          const wanted = Array.isArray(args.tags) ? args.tags.filter((tag) => typeof tag === 'string' && tag !== '') : []
          if (needle !== '' || wanted.length > 0) {
            const matchedRequests = listRequests(project.id, needle, 50).filter((request) => wanted.every((tag) => (request.tags || []).includes(tag)))
            const matchedCases = listCases(project.id, needle, 50).filter((item) => wanted.every((tag) => (item.tags || []).includes(tag)))
            const matchedSuites = listSuites(project.id, needle, 50).filter((item) => wanted.every((tag) => (item.tags || []).includes(tag)))
            const lines = ['匹配资产: ' + (matchedRequests.length + matchedCases.length + matchedSuites.length)]
            for (const item of matchedRequests.slice(0, 5)) lines.push('- 接口 ' + item.id + ' ' + item.name + (item.key ? ' key=' + item.key : '') + ((item.tags || []).length ? ' [' + item.tags.join(',') + ']' : ''))
            for (const item of matchedCases.slice(0, 5)) lines.push('- 用例 ' + item.id + ' ' + item.name + (item.key ? ' key=' + item.key : ''))
            for (const item of matchedSuites.slice(0, 5)) lines.push('- 套件 ' + item.id + ' ' + item.name + (item.key ? ' key=' + item.key : ''))
            text = text + '\n' + lines.join('\n')
          }
          const truncated = text.length > 2000
          if (truncated) text = text.slice(0, 2000) + '\n…（已截断；完整上下文请缩小 q/tags 范围）'
          return {
            ok: true,
            project: summary.project,
            counts: summary.counts,
            tags: summary.tags,
            environments: summary.environments,
            activeEnvironment: summary.activeEnvironment,
            recentChanges: summary.recentChanges,
            recentFailures: summary.recentFailures,
            stale: summary.stale,
            recommended: summary.recommended,
            truncated,
            summary: text,
          }
        }
        const project = resolveToolProject(store, args.project, cwd, { allowAll: action === 'list', action: 'http_visual_assets ' + action })
        const projectId = project === null ? '' : project.id
        const id = typeof args.id === 'string' ? args.id.trim() : ''
        const input = args.input !== null && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input : null
        const historyTarget = typeof args.historyId === 'string' && args.historyId !== ''
        if (action === 'promote' && kind !== 'request') {
          return failure(new StoreError('unsupported_action', 'action=promote 只适用于 kind=request；其他资产请用 save/update', 400, { kind, action }))
        }
        const scopedAsset = (assetId) => {
          const list = kind === 'request'
            ? store.requests
            : kind === 'case'
              ? store.cases
              : kind === 'suite'
                ? store.suites
                : store.flows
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
        const flowByRef = (ref) => {
          if (ref === '') return null
          const needle = ref.toLowerCase()
          return listFlows(projectId).find((row) => row.id === ref || (row.key || '').toLowerCase() === needle || row.name.toLowerCase() === needle) || null
        }
        if (action === 'list') {
          const limit = Math.max(1, Math.min(Math.trunc(Number(args.limit) || 50), 200))
          const needle = String(args.q || '').trim()
          const wantedTag = typeof args.tag === 'string' ? args.tag : ''
          const wantedStatus = typeof args.status === 'string' ? args.status : ''
          const staleBefore = Date.now() - 30 * 24 * 60 * 60 * 1000
          const keepRow = (row) => (wantedTag === '' || (row.tags || []).includes(wantedTag))
            && (wantedStatus === '' || row.status === wantedStatus)
            && (args.stale !== true || (row.lastVerifiedAt !== undefined && (row.lastVerifiedAt === '' || Date.parse(row.lastVerifiedAt) < staleBefore)))
          if (kind === 'request') {
            const all = listRequests(projectId, needle, 0).filter(keepRow)
            const rows = all.slice(0, limit).map((row) => {
              const summary = { ...row }
              delete summary.contract
              return summary
            })
            return { ok: true, projectId: projectId || null, total: all.length, truncated: all.length > rows.length, requests: rows, summary: listAssetSummary('请求', rows, all.length, (row) => '- ' + row.id + (row.key ? ' key=' + row.key : '') + ' [' + row.method + '] ' + row.name + ' — ' + row.url) }
          }
          if (kind === 'case') {
            const all = listCases(projectId, needle, 0).filter(keepRow)
            const rows = all.slice(0, limit)
            return { ok: true, projectId: projectId || null, total: all.length, truncated: all.length > rows.length, cases: rows, summary: listAssetSummary('用例', rows, all.length, (row) => '- ' + row.id + ' ' + row.name + ' · 请求 ' + row.requestId) }
          }
          if (kind === 'suite') {
            const all = listSuites(projectId, needle, 0).filter(keepRow)
            const rows = all.slice(0, limit)
            return { ok: true, projectId: projectId || null, total: all.length, truncated: all.length > rows.length, suites: rows, summary: listAssetSummary('套件', rows, all.length, (row) => '- ' + row.id + ' ' + row.name + ' · ' + row.steps.length + ' 步') }
          }
          const lower = needle.toLowerCase()
          const allFlows = listFlows(projectId)
            .filter((row) => needle === '' || row.id === needle || (row.key || '').toLowerCase() === lower || row.name.toLowerCase().includes(lower))
          const flows = allFlows.slice(0, limit)
          return { ok: true, projectId: projectId || null, total: allFlows.length, truncated: allFlows.length > flows.length, flows, summary: listAssetSummary('流程', flows, allFlows.length, (row) => '- ' + row.id + ' 「' + row.name + '」 ' + row.steps.length + ' 步' + (row.lastRun ? ' · 最近' + (row.lastRun.status === 'passed' ? '通过' : '失败') : '')) }
        }
        if (action === 'get') {
          if (id === '') return failure(new StoreError('asset_id_required', 'action=get 需要 id（请求/流程也可传 key 或名称）', 400))
          if (kind === 'request') {
            const own = store.requests.filter((entry) => entry.projectId === projectId)
            const lower = id.toLowerCase()
            const item = own.find((entry) => entry.id === id)
              || own.find((entry) => entry.key === id)
              || own.find((entry) => entry.name.toLowerCase() === lower)
            if (item === undefined) {
              const foreign = store.requests.find((entry) => entry.id === id || entry.key === id || entry.name.toLowerCase() === lower)
              if (foreign !== undefined) return failure(new StoreError('asset_project_mismatch', '资产不属于当前项目: ' + id, 404, { kind, id, projectId }))
              return failure(new StoreError('request_not_found', '请求不存在: ' + id + '；可用 id、key 或名称，先调用 http_visual_assets action=list 查看', 404))
            }
            const request = publicRequest(item, store)
            return { ok: true, request, summary: '请求 ' + request.id + (request.key ? ' key=' + request.key : '') + '\n' + request.method + ' ' + request.url + '\n' + request.name }
          }
          if (kind === 'case') {
            const item = getCase(id)
            return { ok: true, case: item, summary: '用例 ' + item.id + '\n' + item.name + '\n请求: ' + item.requestId }
          }
          if (kind === 'suite') {
            const item = getSuite(id)
            return { ok: true, suite: item, summary: '套件 ' + item.id + '\n' + item.name + '\n' + item.steps.length + ' 步' }
          }
          const item = flowByRef(id)
          if (item === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + id, 404))
          return { ok: true, flow: item, summary: '流程 ' + item.id + '\n' + item.name + '\n' + item.steps.length + ' 步' + (item.description ? '\n' + item.description : '') }
        }
        if (action === 'save' || action === 'update') {
          if (input === null) return failure(new StoreError('input_required', 'action=' + action + ' 需要 input 对象', 400))
          if (action === 'update' && id === '') return failure(new StoreError('asset_id_required', 'action=update 需要 id', 400))
          if (kind === 'request') {
            const normalized = assetRequestInput(input)
            const patch = buildPatch(input)
            if (input.collectionId !== undefined) patch.collectionId = input.collectionId
            if (typeof args.name === 'string' && args.name !== '') {
              normalized.name = args.name
              patch.name = args.name
            }
            const requestedMode = input.mode === 'create' || input.mode === 'update' ? input.mode : 'upsert'
            if (action === 'save' && requestedMode !== 'update') {
              const out = await saveRequest({
                projectRef: projectId,
                input: normalized,
                patch,
                sessionId: sessionIdOf(exec),
                mode: requestedMode,
              })
              return { ok: true, request: out.request, project: out.project, revision: out.revision, created: out.created, summary: (out.created ? '已创建请求 ' : '已更新请求 ') + out.request.id + ' 「' + out.request.name + '」' }
            }
            const lookup = action === 'update'
              ? id
              : (typeof input.key === 'string' && input.key !== '' ? input.key : (typeof input.name === 'string' ? input.name : ''))
            const own = store.requests.filter((entry) => entry.projectId === projectId)
            const lower = lookup.toLowerCase()
            const found = own.find((entry) => entry.id === lookup)
              || own.find((entry) => entry.key === lookup)
              || own.find((entry) => entry.name.toLowerCase() === lower)
            if (found === undefined) {
              const foreign = store.requests.find((entry) => entry.id === lookup || entry.key === lookup || entry.name.toLowerCase() === lower)
              if (foreign !== undefined) return failure(new StoreError('asset_project_mismatch', '资产不属于当前项目: ' + lookup, 404, { kind, id: lookup, projectId }))
              return failure(new StoreError('request_not_found', '请求不存在: ' + lookup + '；可用 id、key 或名称', 404))
            }
            const out = await updateRequest(found.id, patch)
            return { ok: true, request: out.request, project, revision: out.revision, created: false, summary: '已更新请求 ' + out.request.id + ' 「' + out.request.name + '」' }
          }

          if (kind === 'case') {
            if (action === 'save') {
              const out = await createCase({ projectRef: projectId, input, sessionId: sessionIdOf(exec) })
              return { ok: true, ...assetValue(kind, out.case), project: out.project || project, revision: out.revision, summary: '已创建用例 ' + out.case.id + ' 「' + out.case.name + '」' }
            }
            const out = await updateCase(id, input)
            return { ok: true, case: out.case, project: out.project || project, revision: out.revision, summary: '已更新用例 ' + out.case.id + ' 「' + out.case.name + '」' }
          }
          if (kind === 'suite') {
            if (action === 'save') {
              const out = await createSuite({ projectRef: projectId, input, sessionId: sessionIdOf(exec) })
              return { ok: true, suite: out.suite, project: out.project || project, revision: out.revision, summary: '已创建套件 ' + out.suite.id + ' 「' + out.suite.name + '」' }
            }
            const out = await updateSuite(id, input)
            return { ok: true, suite: out.suite, project: out.project || project, revision: out.revision, summary: '已更新套件 ' + out.suite.id + ' 「' + out.suite.name + '」' }
          }
          const existing = action === 'update' || id !== '' ? flowByRef(id || (typeof input.flow === 'string' ? input.flow : '')) : null
          if (action === 'update' && existing === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + id + '；先用 http_visual_assets kind=flow action=list 查看', 404))
          const rawSteps = Array.isArray(input.steps) ? input.steps : []
          if (rawSteps.length === 0) return failure(new StoreError('steps_required', 'kind=flow save/update 需要 input.steps 至少一步', 400))
          const steps = await flowStepsFromArgs({ steps: rawSteps }, store, projectId, { sessionId: sessionIdOf(exec) })
          const payload = {
            name: typeof args.name === 'string' && args.name !== '' ? args.name : (typeof input.name === 'string' && input.name !== '' ? input.name : (existing ? existing.name : undefined)),
            description: input.description,
            steps,
            stopOnFailure: input.stopOnFailure,
          }
          const out = existing === null
            ? await createFlow({ projectRef: projectId, input: payload, sessionId: sessionIdOf(exec) })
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
        if (kind === 'flow') {
          const found = flowByRef(id)
          if (found === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + id, 404))
          await deleteFlow(found.id)
          return { ok: true, deleted: found.id, summary: '已删除流程 ' + found.id + '（含该流程的运行记录）' }
        }
        const out = await deleteSuite(id)
        return { ok: true, deleted: out.deleted, summary: '已删除套件 ' + out.deleted }
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function findProjectForOverview(store, ref) {
  const lower = String(ref || '').toLowerCase()
  return (store.projects || []).find((project) => project.id === ref || project.name === ref || project.name.toLowerCase() === lower || (project.path || '').toLowerCase() === lower) || null
}
