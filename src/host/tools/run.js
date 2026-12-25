// http_visual_run: one entry point for running flows, cases and suites,
// listing recent runs and reading JSON reports.

import { loadStore, publicRunSummary } from '../store.js'
import { StoreError } from '../errors.js'
import { getRunReport, listRuns, resolveFlow, runCase, runFlow, runSuite } from '../flows.js'
import { failure, outputObject, renderSummary, resolveToolProject, sessionCwd, sessionIdOf } from './shared.js'

const FLOW_OUTPUT_LIMIT = 64000
function trimFlowText(value, limit) {
  if (typeof value !== 'string' || value.length <= limit) return value
  return value.slice(0, limit) + '…(已截断)'
}

function stripStepBodies(step) {
  const out = { ...step }
  if (out.request && typeof out.request === 'object') {
    out.request = {
      ...out.request,
      bodyText: undefined,
      bodyPreview: trimFlowText(out.request.bodyPreview, 500),
      bodyBase64: undefined,
    }
  }
  if (out.response && typeof out.response === 'object') {
    out.response = {
      ...out.response,
      bodyText: undefined,
      bodyPreview: trimFlowText(out.response.bodyPreview, 500),
      bodyBase64: undefined,
      headers: Array.isArray(out.response.headers) ? out.response.headers.slice(0, 20) : out.response.headers,
      redirects: Array.isArray(out.response.redirects) ? out.response.redirects.slice(0, 20) : out.response.redirects,
    }
  }
  return out
}

function limitFlowRun(run, limit) {
  if (run === null || typeof run !== 'object') return run
  if (JSON.stringify(run).length <= limit) return run
  // Stage 1: drop bodies and trim headers, but keep the step list intact.
  let trimmed = { ...run, truncated: true, truncatedReason: 'output_limit', steps: (Array.isArray(run.steps) ? run.steps : []).map(stripStepBodies) }
  if (JSON.stringify(trimmed).length <= limit) return trimmed
  // Stage 2: drop request/response entirely; statuses, assertions and extract stay.
  const total = trimmed.steps.length
  trimmed = {
    ...trimmed,
    steps: trimmed.steps.map((step) => {
      const { request, response, ...rest } = step
      return { ...rest, request: null, response: null }
    }),
  }
  if (JSON.stringify(trimmed).length <= limit) return trimmed
  // Stage 3: keep the first 50 steps and say so explicitly.
  return { ...trimmed, steps: trimmed.steps.slice(0, 50), stepsTotal: total, stepsTruncated: true }
}

function projectFlowRun(run, verbosity) {
  if (run === null || typeof run !== 'object') return run
  if (verbosity === 'full') return limitFlowRun(run, FLOW_OUTPUT_LIMIT)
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
  return limitFlowRun({ ...run, steps }, FLOW_OUTPUT_LIMIT)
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


function formatRunValue(value) {
  const run = value.run || {}
  const lines = []
  if (value.dryRun === true) lines.push('Dry run（未发送，未写运行记录）')
  const kind = run.targetKind || value.target || 'flow'
  const label = kind === 'suite' ? '套件「' + String(run.suiteName || run.flowName || '') + '」' : (kind === 'case' ? '用例「' + String(run.flowName || '') + '」' : '流程「' + String(run.flowName || '') + '」')
  const statusText = run.status === 'passed' ? '通过' : (run.status === 'failed' ? '失败' : (run.status === 'cancelled' ? (run.error && run.error.code === 'run_deadline_exceeded' ? '超时中止' : '已取消') : String(run.status || '')))
  const counts = value.counts || runCounts(run)
  lines.push(label + ': ' + String((run.steps || []).length) + ' 步 · ' + statusText + ' · ' + String(run.ms || 0) + 'ms' + (run.environmentName ? ' · 环境 ' + run.environmentName : '') + (counts.failed ? ' · ' + counts.failed + ' 失败' : '') + (counts.notRun ? ' · ' + counts.notRun + ' 未执行' : ''))
  if (run.error && run.error.code !== 'flow_failed' && run.error.code !== 'cancelled') lines.push('原因: [' + String(run.error.code || 'error') + '] ' + String(run.error.message || ''))
  for (const step of run.steps || []) {
    const prefix = String((step.index === undefined ? 0 : step.index) + 1) + '. '
    if (step.skipped === true) { lines.push(prefix + '跳过 ' + String(step.name || step.requestId || '')); continue }
    if (step.notRun === true) { lines.push(prefix + '未执行 ' + String(step.name || step.requestId || '') + ' (' + String(step.reason || '') + ')'); continue }
    const mark = step.ok === true ? '✓' : '✗'
    const parts = [mark, String(step.method || ''), String(step.name || '')]
    if (step.status !== null && step.status !== undefined) parts.push('→ ' + String(step.status))
    if (step.cancelled === true) parts.push(step.error && step.error.code === 'run_deadline_exceeded' ? '超时中止' : '已取消')
    parts.push(String(step.ms || 0) + 'ms')
    const extracted = Object.keys(step.extract || {}).filter((key) => step.extract[key] && step.extract[key].ok === true)
    if (extracted.length > 0) parts.push('提取 ' + extracted.join(','))
    lines.push(prefix + parts.join(' '))
    if (step.url) lines.push('   ' + String(step.url))
    if (step.error) lines.push('   失败: [' + String(step.error.code || 'error') + '] ' + String(step.error.message || ''))
    for (const item of ((step.assertions && step.assertions.results) || [])) {
      if (item.passed === true) continue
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


export function makeRunTool(ctx) {
  return {
    name: 'http_visual_run',
    description:
      '运行与查看「接口台」的流程、用例、套件：action=run 运行 target=flow|suite|case（ref 为 id、key 或名称）；list 列出最近运行；report 用 runId 取 JSON 报告。默认 verbosity=summary 只返回计数与失败摘要；full 返回完整步骤。agent 运行默认总时限 180 秒，可由 maxRunMs 调整。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['run', 'list', 'report'], description: '默认 run' },
        target: { type: 'string', enum: ['flow', 'suite', 'case'], description: 'run 必填；list 可用于过滤' },
        ref: { type: 'string', description: 'run 的目标：id、key 或名称' },
        project: { type: 'string', description: '项目 id、名称或工作区；省略用当前会话工作区；仅 list 可传 all' },
        select: { type: 'string', enum: ['all', 'failed', 'tag', 'case'], description: 'suite 运行范围，默认 all' },
        tag: { type: 'string', description: 'select=tag 时使用的用例 tag' },
        caseId: { type: 'string', description: 'select=case 时只运行该用例' },
        environment: { type: 'string', description: '环境 id 或名称；省略用项目激活环境' },
        stopOnFailure: { type: 'boolean', description: '失败后是否停止后续步骤' },
        verbosity: { type: 'string', enum: ['summary', 'steps', 'full'], description: '默认 summary：步骤状态/断言/提取，不含正文；steps 含请求与响应元数据；full 含正文样本，超出预算自动裁剪' },
        dryRun: { type: 'boolean', description: '只解析变量与请求、不发送，也不写运行记录或验证时间' },
        runId: { type: 'string', description: 'action=report 时的运行 id' },
        limit: { type: 'integer', description: 'action=list 的条数，默认 10，上限 50' },
        maxRunMs: { type: 'integer', minimum: 1000, maximum: 600000, description: 'run 总时限毫秒，默认 180000；超时中止并返回 run_deadline_exceeded' },
        variables: { type: 'object', description: '运行初始变量 {name:value}' },
        allowPrivateNetwork: { type: 'boolean', description: '放行内网需宿主设置 DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK=1 且此处传 true；默认仅回环' },
        verifyTls: { type: 'boolean', description: '是否校验 TLS 证书，默认 true' },
      },
      required: [],
    },
    output: {
      schema: outputObject({
        code: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        runId: { type: 'string' },
        status: { type: 'string' },
        target: { type: 'string' },
        verbosity: { type: 'string' },
        dryRun: { type: 'boolean' },
        counts: { type: 'object' },
        failedStep: { oneOf: [{ type: 'object' }, { type: 'null' }] },
        ms: { type: 'integer' },
        run: { type: 'object' },
        flow: { type: 'object' },
        project: { type: 'object' },
        projectId: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        revision: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
        runs: { type: 'array', items: { type: 'object' } },
        report: { type: 'object' },
      }),
      render: renderSummary,
    },
    async execute(args, exec) {
      try {
        if (args.action !== undefined && !['run', 'list', 'report'].includes(args.action)) return failure(new StoreError('invalid_arguments', '不支持的 action: ' + String(args.action), 400))
        const action = args.action === undefined ? 'run' : args.action
        const cwd = await sessionCwd(ctx, exec)
        const store = loadStore()
        const project = resolveToolProject(store, args.project, cwd, { action: 'http_visual_run ' + action, allowAll: action === 'list' })
        const projectId = project === null ? '' : project.id
        if (action === 'list') {
          const target = ['flow', 'suite', 'case'].includes(args.target) ? args.target : ''
          const limit = Math.max(1, Math.min(Math.trunc(Number(args.limit) || 10), 50))
          const runs = listRuns({ projectId, targetKind: target, limit })
          const lines = ['最近运行（' + runs.length + '）']
          for (const run of runs) lines.push('- ' + run.id + ' ' + String(run.targetKind || 'flow') + ' ' + run.status + ' · ' + run.stepCount + ' 步 · ' + run.passedSteps + ' 通过 · ' + String(run.startedAt || ''))
          return { ok: true, projectId: projectId || null, runs, summary: lines.join('\n') }
        }
        if (action === 'report') {
          if (typeof args.runId !== 'string' || args.runId === '') return failure(new StoreError('run_id_required', 'action=report 需要 runId', 400))
          const report = getRunReport(args.runId)
          if (project === null || report.run.projectId !== project.id) {
            return failure(new StoreError('run_project_mismatch', '运行记录属于其他项目: ' + args.runId, 404))
          }
          return { ok: true, report, summary: '报告 ' + report.run.id + ': ' + report.run.status + ' · ' + report.summary.stepCount + ' 步' }
        }
        const target = typeof args.target === 'string' ? args.target.trim() : ''
        if (!['flow', 'suite', 'case'].includes(target)) {
          return failure(new StoreError('target_required', 'action=run 需要 target=flow、suite 或 case，并传 ref（id、key 或名称）', 400))
        }
        const ref = typeof args.ref === 'string' ? args.ref.trim() : ''
        if (ref === '') return failure(new StoreError('ref_required', 'action=run 需要 ref（目标 id、key 或名称）', 400))
        if (target === 'flow' && (args.select !== undefined || args.tag !== undefined || args.caseId !== undefined)) {
          return failure(new StoreError('invalid_arguments', 'select/tag/caseId 只适用于 suite 运行', 400))
        }
        const maxRunMs = args.maxRunMs === undefined || args.maxRunMs === null ? 180000 : args.maxRunMs
        const options = {
          variables: args.variables,
          environment: typeof args.environment === 'string' && args.environment !== '' ? args.environment : undefined,
          stopOnFailure: args.stopOnFailure,
          dryRun: args.dryRun === true,
          maxRunMs,
          allowPrivateNetwork: args.allowPrivateNetwork,
          verifyTls: args.verifyTls !== false,
          source: 'agent',
          sessionId: sessionIdOf(exec),
        }
        let out
        if (target === 'flow') {
          const flow = resolveFlow(store, ref, projectId)
          if (flow === null) return failure(new StoreError('flow_not_found', '流程不存在: ' + ref + '；可用 http_visual_assets kind=flow action=list 查看', 404))
          out = await runFlow({ ...options, flowId: flow.id })
        } else if (target === 'case') {
          const needle = ref.toLowerCase()
          const found = store.cases.find((item) => item.projectId === projectId && (item.id === ref || (item.key || '').toLowerCase() === needle || item.name.toLowerCase() === needle))
          if (found === undefined) return failure(new StoreError('case_not_found', '用例不存在: ' + ref + '；可用 http_visual_assets kind=case action=list 查看', 404))
          out = await runCase({ ...options, caseId: found.id })
        } else {
          if (args.select === 'case' && (typeof args.caseId !== 'string' || args.caseId.trim() === '')) {
            return failure(new StoreError('case_id_required', 'select=case 需要 caseId', 400))
          }
          if (args.select === 'tag' && (typeof args.tag !== 'string' || args.tag.trim() === '')) {
            return failure(new StoreError('tag_required', 'select=tag 需要 tag', 400))
          }
          const needle = ref.toLowerCase()
          const found = store.suites.find((item) => item.projectId === projectId && (item.id === ref || (item.key || '').toLowerCase() === needle || item.name.toLowerCase() === needle))
          if (found === undefined) return failure(new StoreError('suite_not_found', '套件不存在: ' + ref + '；可用 http_visual_assets kind=suite action=list 查看', 404))
          out = await runSuite({
            ...options,
            suiteId: found.id,
            select: args.select,
            tag: args.tag,
            caseId: args.caseId,
          })
        }
        const run = out.run
        const verbosity = args.verbosity === 'steps' || args.verbosity === 'full' ? args.verbosity : 'summary'
        const dryRun = args.dryRun === true
        const value = {
          ok: run.status === 'passed',
          code: run.status === 'passed' ? null : (run.error && run.error.code ? run.error.code : null),
          runId: run.id,
          status: run.status,
          target: run.targetKind || target,
          verbosity,
          dryRun,
          counts: runCounts(run),
          failedStep: failedStepOf(run) ? {
            index: failedStepOf(run).index,
            name: failedStepOf(run).name,
            status: failedStepOf(run).status,
            error: failedStepOf(run).error || null,
          } : null,
          ms: run.ms,
          run: projectFlowRun(run, verbosity),
          flow: out.flow,
          project: out.project,
          revision: out.revision,
        }
        value.summary = formatRunValue(value)
        if (value.run && value.run.truncated === true) value.summary += '\n（结果超过输出预算，已裁剪；truncated=true）'
        return value
      } catch (error) {
        return failure(error)
      }
    },
  }
}
