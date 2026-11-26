// Session evidence report: turns stored evidence into a human-readable
// Markdown or self-contained HTML artifact. It never sends network requests and
// never mutates the store; callers own scoping (project/session) and limits.

import { publicHistory, publicRunSummary } from './store.js'
import { getRunReport } from './flows.js'
import { assertionSensitive, redactBodyText, redactText } from './redaction.js'

const MAX_REPORT_HISTORY = 500
const MAX_REPORT_RUNS = 50

function stamp(value) {
  const text = String(value || '')
  return text === '' ? '—' : text.replace('T', ' ').replace(/\.[0-9]+Z$/, ' UTC').replace(/Z$/, ' UTC')
}

function statusText(value) {
  return Number.isInteger(value) ? String(value) : '—'
}

function verdictText(value) {
  if (value === 'passed') return '通过'
  if (value === 'failed') return '失败'
  return String(value || '—')
}

function cell(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function errorText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') return String(value.message || value.code || '')
  return String(value)
}

function assertionFailures(entry) {
  const results = entry.assertions && Array.isArray(entry.assertions.results) ? entry.assertions.results : []
  return results.filter((item) => item && item.passed !== true)
}

function selectedHistory(history, limit) {
  return history.slice(0, Math.max(1, Math.min(Number(limit) || 200, MAX_REPORT_HISTORY)))
}

export function collectEvidence(store, options = {}) {
  const projectId = typeof options.projectId === 'string' ? options.projectId : ''
  const sessionId = typeof options.sessionId === 'string' ? options.sessionId : ''
  const limit = Math.max(1, Math.min(Number(options.limit) || 200, MAX_REPORT_HISTORY))
  const project = projectId === '' ? null : store.projects.find((item) => item.id === projectId) || null
  const history = selectedHistory(
    (Array.isArray(store.history) ? store.history : [])
      .filter((entry) => projectId === '' || entry.projectId === projectId)
      .filter((entry) => sessionId === '' || entry.sessionId === sessionId)
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    limit,
  ).map((entry) => publicHistory(entry, store))
  const runs = (Array.isArray(store.flowRuns) ? store.flowRuns : [])
    .filter((run) => projectId === '' || run.projectId === projectId)
    .filter((run) => sessionId === '' || run.sessionId === sessionId)
    .slice()
    .sort((a, b) => String(b.startedAt || b.createdAt || '').localeCompare(String(a.startedAt || a.createdAt || '')))
    .slice(0, Math.min(limit, MAX_REPORT_RUNS))
    .map((run) => publicRunSummary(run))
  const sensitiveHeaders = project !== null && project.settings && Array.isArray(project.settings.sensitiveHeaders)
    ? project.settings.sensitiveHeaders.map(String)
    : Array.from(new Set(store.projects.flatMap((item) => (item.settings && Array.isArray(item.settings.sensitiveHeaders) ? item.settings.sensitiveHeaders.map(String) : []))))
  return {
    ok: true,
    version: 2,
    generatedAt: new Date().toISOString(),
    project: project === null ? null : { id: project.id, name: project.name, path: project.path || '', rev: project.rev },
    sensitiveHeaders,
    sessionId,
    counts: {
      history: history.length,
      runs: runs.length,
      passed: history.filter((entry) => entry.verdict === 'passed').length,
      failed: history.filter((entry) => entry.verdict === 'failed').length,
    },
    history,
    runs,
    storeRevision: store.revision,
  }
}

export function buildSessionReport(store, options = {}) {
  const pack = collectEvidence(store, options)
  const reports = []
  for (const run of pack.runs.slice(0, 10)) {
    try {
      reports.push(getRunReport(run.id, 'json'))
    } catch {
      // A pruned run id must not make the whole report fail.
    }
  }
  return { ...pack, reports }
}

export function sessionReportMarkdown(report) {
  const lines = []
  const projectName = report.project === null ? '全部项目' : String(report.project.name || report.project.id)
  lines.push('# 接口证据报告')
  lines.push('')
  lines.push('- 项目: ' + projectName)
  lines.push('- 会话: ' + (report.sessionId === '' ? '全部会话' : report.sessionId))
  lines.push('- 生成时间: ' + stamp(report.generatedAt))
  lines.push('- 证据: ' + report.counts.history + ' 条（通过 ' + report.counts.passed + ' / 失败 ' + report.counts.failed + '）· 运行 ' + report.counts.runs + ' 次')
  lines.push('- store revision: ' + report.storeRevision)
  lines.push('')
  lines.push('## 最近请求证据')
  lines.push('')
  if (report.history.length === 0) {
    lines.push('（没有匹配证据）')
  } else {
    lines.push('| 时间 | 方法 | 请求 | 状态 | 判定 | 耗时 | 证据 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const entry of report.history) {
      const name = entry.request && entry.request.name ? entry.request.name : ''
      lines.push('| ' + cell(stamp(entry.createdAt)) + ' | ' + cell(entry.method) + ' | ' + cell(name || entry.url) + ' | ' + cell(statusText(entry.status)) + ' | ' + cell(verdictText(entry.verdict)) + ' | ' + cell(entry.ms === null ? '—' : entry.ms + ' ms') + ' | ' + cell(entry.id) + ' |')
    }
  }
  lines.push('')
  const failures = report.history.filter((entry) => entry.verdict === 'failed' || entry.ok !== true)
  lines.push('## 失败详情')
  lines.push('')
  if (failures.length === 0) {
    lines.push('（没有失败证据）')
  } else {
    for (const entry of failures.slice(0, 20)) {
      lines.push('### ' + (entry.request && entry.request.name ? entry.request.name : entry.id))
      lines.push('')
      lines.push('- 请求: ' + entry.method + ' ' + entry.url)
      lines.push('- 状态: ' + statusText(entry.status) + ' · 判定: ' + verdictText(entry.verdict) + ' · 耗时: ' + (entry.ms === null ? '—' : entry.ms + ' ms'))
      lines.push('- 证据: ' + entry.id + ' · callId: ' + entry.callId)
      const message = redactText(errorText(entry.error))
      if (message !== '') lines.push('- 错误: ' + message)
      const failedAssertions = assertionFailures(entry)
      for (const assertion of failedAssertions) {
        const expected = assertion.expected === undefined ? '' : String(assertion.expected)
        const actual = assertion.actual === undefined ? '' : String(assertion.actual)
        const sensitive = assertionSensitive(assertion, report.sensitiveHeaders)
        lines.push('- 断言失败: ' + redactText(String(assertion.type || '') + ' ' + String(assertion.op || '') + ' 期望 ' + (sensitive ? '***' : redactText(expected)) + ' 实际 ' + (sensitive ? '***' : redactText(actual))))
      }
      const originalBody = entry.response && typeof entry.response.bodyText === 'string' ? entry.response.bodyText : ''
      const body = redactBodyText(originalBody, report.sensitiveHeaders)
      if (body !== '') {
        const fence = body.includes('\u0060\u0060\u0060') ? '\u0060\u0060\u0060\u0060' : '\u0060\u0060\u0060'
        lines.push('')
        lines.push(fence)
        lines.push(body.slice(0, 2000))
        lines.push(fence)
      }
      lines.push('')
    }
  }
  lines.push('## 运行与基线')
  lines.push('')
  if (report.runs.length === 0) {
    lines.push('（没有运行记录）')
  } else {
    lines.push('| 运行 | 状态 | 步骤 | 通过/失败 | 开始 |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const run of report.runs) {
      lines.push('| ' + cell(run.id) + ' | ' + cell(run.status) + ' | ' + cell(run.stepCount) + ' | ' + cell(run.passedSteps + '/' + (run.failedSteps || 0)) + ' | ' + cell(stamp(run.startedAt)) + ' |')
    }
  }
  if (report.reports.length > 0) {
    lines.push('')
    lines.push('### 基线与对比')
    for (const item of report.reports) {
      lines.push('')
      lines.push('#### ' + item.run.id + ' · ' + item.run.status)
      lines.push('')
      lines.push('- 基线: ' + (item.baseline ? item.baseline.runId + ' · ' + item.baseline.status : '无'))
      const comparison = item.comparison || {}
      lines.push('- 新增失败: ' + (comparison.newFailures || 0) + ' · 修复: ' + (comparison.fixed || 0) + ' · 仍失败: ' + (comparison.stillFailing || 0))
      lines.push('- 新增步骤: ' + (comparison.newSteps || 0) + ' · 移除步骤: ' + (comparison.removedSteps || 0) + ' · 耗时变化: ' + (comparison.durationDeltaMs === undefined ? '—' : comparison.durationDeltaMs + ' ms'))
    }
  }
  lines.push('')
  lines.push('## 复现')
  lines.push('')
  lines.push('\u0060\u0060\u0060bash')
  lines.push('node --test test/*.test.mjs')
  lines.push('node bin/run-suite.mjs --project ' + (report.project ? report.project.id : '<project>') + ' --format junit --out evidence.xml')
  lines.push('\u0060\u0060\u0060')
  lines.push('')
  return lines.join('\n')
}

function markdownBody(markdown) {
  const lines = markdown.split('\n')
  const out = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (/^\u0060\u0060\u0060/.test(line)) {
      const fence = line.match(/^(`+)/)[1]
      const code = []
      index += 1
      while (index < lines.length && !lines[index].startsWith(fence)) {
        code.push(lines[index])
        index += 1
      }
      index += 1
      out.push('<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>')
      continue
    }
    if (line.startsWith('|')) {
      const rows = []
      while (index < lines.length && lines[index].startsWith('|')) {
        const raw = lines[index].trim().replace(/^\||\|$/g, '')
        const isDivider = /^[\s|:-]+$/.test(raw)
        if (!isDivider) rows.push(raw.split('|').map((item) => item.trim().replace(/\\\|/g, '|')))
        index += 1
      }
      if (rows.length > 0) {
        out.push('<table><thead><tr>' + rows[0].map((item) => '<th>' + escapeHtml(item) + '</th>').join('') + '</tr></thead><tbody>' + rows.slice(1).map((row) => '<tr>' + row.map((item) => '<td>' + escapeHtml(item) + '</td>').join('') + '</tr>').join('') + '</tbody></table>')
      }
      continue
    }
    if (line.startsWith('- ')) {
      const items = []
      while (index < lines.length && lines[index].startsWith('- ')) {
        items.push(lines[index].slice(2))
        index += 1
      }
      out.push('<ul>' + items.map((item) => '<li>' + escapeHtml(item) + '</li>').join('') + '</ul>')
      continue
    }
    if (line.startsWith('# ')) { out.push('<h1>' + escapeHtml(line.slice(2)) + '</h1>'); index += 1; continue }
    if (line.startsWith('## ')) { out.push('<h2>' + escapeHtml(line.slice(3)) + '</h2>'); index += 1; continue }
    if (line.startsWith('### ')) { out.push('<h3>' + escapeHtml(line.slice(4)) + '</h3>'); index += 1; continue }
    if (line.startsWith('#### ')) { out.push('<h4>' + escapeHtml(line.slice(5)) + '</h4>'); index += 1; continue }
    if (line.trim() === '') { index += 1; continue }
    out.push('<p>' + escapeHtml(line) + '</p>')
    index += 1
  }
  return out.join('\n')
}

export function sessionReportHtml(report) {
  const markdown = sessionReportMarkdown(report)
  const body = markdownBody(markdown)
  return '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>接口证据报告</title><style>' +
    'body{font:14px/1.6 system-ui,sans-serif;max-width:1100px;margin:40px auto;padding:0 24px;color:#111;background:#fff}' +
    'h1{font-size:24px}h2{margin-top:32px;border-bottom:1px solid #ddd;padding-bottom:6px}h3{margin-top:20px}' +
    'li{margin:2px 0}p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}pre{background:#f6f8fa;padding:12px;overflow:auto}code{font:12px/1.5 ui-monospace,monospace}' +
    'table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #ddd;padding:6px;text-align:left}' +
    '@media print{body{margin:0;max-width:none}}' +
    '</style></head><body>' + body + '</body></html>'
}
