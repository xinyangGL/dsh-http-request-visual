function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function num(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function formatMs(value) {
  const ms = num(value)
  if (ms <= 0) return '0 ms'
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s'
}

function signedMs(value) {
  const ms = num(value)
  if (ms === 0) return '0 ms'
  return (ms > 0 ? '+' : '-') + formatMs(Math.abs(ms))
}

function stepOutcome(step) {
  if (!step) return 'pending'
  if (step.notRun === true) return 'not-run'
  if (step.cancelled === true) return 'cancelled'
  if (step.skipped === true) return 'skipped'
  if (step.queued === true) return 'queued'
  if (step.phase === 'sending' || step.phase === 'delaying' || step.phase === 'running') return 'running'
  if (step.ok === true) return 'passed'
  if (step.ok === false) return 'failed'
  return 'pending'
}

const LABELS = {
  passed: '通过',
  failed: '失败',
  skipped: '跳过',
  cancelled: '已取消',
  'not-run': '未运行',
  queued: '排队中',
  running: '运行中',
  pending: '待定',
  runReport: '运行报告',
  generated: '生成时间',
  runId: '运行',
  target: '对象',
  environment: '环境',
  selection: '选择',
  duration: '耗时',
  total: '步骤',
  summary: '摘要',
  baseline: '基线',
  comparison: '对比',
  stability: '稳定性',
  steps: '步骤明细',
  variables: '变量',
  noBaseline: '没有可比较的基线（首次运行）',
  baselineRun: '基线运行',
  baselineStatus: '基线状态',
  baselineDuration: '基线耗时',
  newFailures: '新增失败',
  fixed: '已修复',
  stillFailing: '仍失败',
  newSteps: '新步骤',
  removedSteps: '移除步骤',
  durationDelta: '耗时变化',
  historyCount: '历史运行',
  flakySteps: '波动步骤',
  failingSteps: '持续失败',
  noFlake: '没有足够的历史运行',
  assertions: '断言',
  noAssertions: '无断言',
  error: '错误',
  details: '失败详情',
  noSteps: '没有步骤',
  emptyValue: '—',
  targetFlow: '流程',
  targetCase: '用例',
  targetSuite: '套件',
  selectionAll: '全部步骤',
  selectionFailed: '仅失败步骤',
  selectionTag: '按标签',
  selectionCase: '指定用例',
  generatedBy: '由 dsh-http-request-visual 生成',
  change: {
    new: '新步骤',
    fixed: '已修复',
    'still-failing': '仍失败',
    regressed: '回归',
    changed: '有变化',
    unchanged: '无变化',
  },
  flakeState: {
    new: '新步骤',
    stable: '稳定',
    failing: '持续失败',
    flaky: '波动',
  },
}

function outcomeTone(outcome) {
  if (outcome === 'passed') return 'ok'
  if (outcome === 'failed') return 'bad'
  if (outcome === 'cancelled' || outcome === 'not-run') return 'warn'
  if (outcome === 'queued' || outcome === 'running') return 'live'
  return 'neutral'
}

function changeTone(change) {
  if (change === 'fixed') return 'ok'
  if (change === 'new') return 'live'
  if (change === 'still-failing' || change === 'regressed') return 'bad'
  if (change === 'changed') return 'warn'
  return 'neutral'
}

function flakeTone(state) {
  if (state === 'flaky') return 'warn'
  if (state === 'failing') return 'bad'
  if (state === 'stable') return 'ok'
  return 'live'
}

function badge(label, tone) {
  return '<span class="badge badge-' + escapeHtml(tone || 'neutral') + '">' + escapeHtml(label) + '</span>'
}

function targetKindLabel(kind) {
  if (kind === 'suite') return LABELS.targetSuite
  if (kind === 'case') return LABELS.targetCase
  return LABELS.targetFlow
}

function selectionLabel(selection) {
  if (selection === 'all') return LABELS.selectionAll
  if (selection === 'failed') return LABELS.selectionFailed
  if (selection === 'tag') return LABELS.selectionTag
  if (selection === 'case') return LABELS.selectionCase
  return ''
}

function assertionCount(step) {
  const assertions = step && step.assertions
  if (!assertions) return { text: LABELS.emptyValue, failed: [] }
  const results = Array.isArray(assertions.results) ? assertions.results : []
  const passed = results.filter((item) => item && item.passed === true).length
  const total = num(assertions.total) || results.length
  const failed = results.filter((item) => item && item.passed !== true)
  return {
    text: total > 0 ? passed + '/' + total : LABELS.noAssertions,
    failed,
  }
}

function renderAssertionFailures(failures) {
  if (!Array.isArray(failures) || failures.length === 0) return ''
  return failures.map((item) => {
    const head = [
      item && item.type ? item.type : 'assertion',
      item && item.op ? item.op : '',
      item && (item.path || item.header) ? (item.path || item.header) : '',
    ].filter(Boolean).join(' ')
    return '<li><code>' + escapeHtml(head || 'assertion') + '</code>'
      + (item && item.error ? ' <span class="muted">' + escapeHtml(item.error) + '</span>' : '')
      + '</li>'
  }).join('')
}

function renderStep(step, index) {
  const outcome = stepOutcome(step)
  const assertions = assertionCount(step)
  const errorText = step && step.error
    ? (typeof step.error === 'string' ? step.error : (step.error.message || step.error.code || JSON.stringify(step.error)))
    : ''
  const baseline = step && step.baseline ? step.baseline : null
  const flake = step && step.flake ? step.flake : null
  const name = step && (step.name || step.requestName) ? (step.name || step.requestName) : (step && step.url ? step.url : '')
  const url = step && step.url ? step.url : ''
  const method = step && step.method ? step.method : ''
  const rowName = step && step.rowName ? step.rowName : ''
  const reason = step && step.reason ? step.reason : ''
  const indexLabel = step && Number.isInteger(step.index) ? step.index + 1 : index + 1
  const status = step && step.status !== undefined && step.status !== null && step.status !== '' ? step.status : ''
  const details = []
  if (errorText !== '') {
    details.push('<div class="detail-block"><div class="detail-label">' + escapeHtml(LABELS.error) + '</div><pre>'
      + escapeHtml(errorText) + '</pre></div>')
  }
  if (assertions.failed.length > 0) {
    details.push('<div class="detail-block"><div class="detail-label">' + escapeHtml(LABELS.assertions) + '</div><ul class="assertion-list">'
      + renderAssertionFailures(assertions.failed) + '</ul></div>')
  }
  const detailRow = details.length > 0
    ? '<tr class="detail-row"><td colspan="8">' + details.join('') + '</td></tr>'
    : ''
  return '<tr class="step step-' + escapeHtml(outcome) + '">'
    + '<td class="index">' + escapeHtml(indexLabel) + '</td>'
    + '<td class="method">' + (method ? '<span class="method-badge">' + escapeHtml(method) + '</span>' : escapeHtml(LABELS.emptyValue)) + '</td>'
    + '<td class="name"><div class="step-name">' + escapeHtml(name) + '</div>'
    + (url && url !== name ? '<code class="url">' + escapeHtml(url) + '</code>' : '')
    + (rowName ? '<span class="row-name">' + escapeHtml(rowName) + '</span>' : '')
    + (reason ? '<span class="reason">' + escapeHtml(reason) + '</span>' : '')
    + '</td>'
    + '<td>' + badge(LABELS[outcome] || outcome, outcomeTone(outcome))
    + (status !== '' ? ' <span class="http-status">' + escapeHtml(status) + '</span>' : '') + '</td>'
    + '<td class="ms">' + escapeHtml(formatMs(step && step.ms)) + '</td>'
    + '<td class="assertions">' + escapeHtml(assertions.text) + '</td>'
    + '<td class="col-baseline">' + (baseline
      ? badge(LABELS.change[baseline.change] || baseline.change || LABELS.emptyValue, changeTone(baseline.change))
      : '<span class="muted">' + escapeHtml(LABELS.emptyValue) + '</span>')
    + '</td>'
    + '<td class="col-flake">' + (flake
      ? badge(LABELS.flakeState[flake.state] || flake.state || LABELS.emptyValue, flakeTone(flake.state))
      : '<span class="muted">' + escapeHtml(LABELS.emptyValue) + '</span>')
    + '</td>'
    + '</tr>' + detailRow
}

function renderSummary(run, steps) {
  const counts = { passed: 0, failed: 0, skipped: 0, 'not-run': 0, cancelled: 0, queued: 0, running: 0, pending: 0 }
  steps.forEach((step) => {
    const outcome = stepOutcome(step)
    if (counts[outcome] === undefined) counts.pending += 1
    else counts[outcome] += 1
  })
  const totalMs = num(run.ms) || steps.reduce((sum, step) => sum + num(step && step.ms), 0)
  const metrics = [
    { label: '总步骤', value: steps.length },
    { label: LABELS.passed, value: counts.passed, tone: 'metric-ok' },
    { label: LABELS.failed, value: counts.failed, tone: 'metric-bad' },
    { label: LABELS.skipped, value: counts.skipped },
  ]
  if (counts['not-run'] > 0) metrics.push({ label: LABELS['not-run'], value: counts['not-run'], tone: 'metric-warn' })
  if (counts.cancelled > 0) metrics.push({ label: LABELS.cancelled, value: counts.cancelled, tone: 'metric-warn' })
  if (counts.queued > 0) metrics.push({ label: LABELS.queued, value: counts.queued })
  if (counts.running > 0) metrics.push({ label: LABELS.running, value: counts.running, tone: 'metric-live' })
  if (counts.pending > 0) metrics.push({ label: LABELS.pending, value: counts.pending })
  metrics.push({ label: LABELS.duration, value: formatMs(totalMs) })
  return '<div class="metrics">'
    + metrics.map((item) => '<div class="metric' + (item.tone ? ' ' + item.tone : '') + '"><span>' + escapeHtml(item.label) + '</span><strong>' + escapeHtml(item.value) + '</strong></div>').join('')
    + '</div>'
}

function renderBaseline(report) {
  const baseline = report && report.baseline ? report.baseline : null
  const comparison = report && report.comparison ? report.comparison : null
  const flake = report && report.flake ? report.flake : null
  if (!baseline && !comparison && !flake) return ''
  const baselineBlock = baseline
    ? '<div class="facts">'
      + '<div><span>' + escapeHtml(LABELS.baselineRun) + '</span><code>' + escapeHtml(baseline.runId) + '</code></div>'
      + '<div><span>' + escapeHtml(LABELS.baselineStatus) + '</span>' + badge(LABELS[baseline.status] || baseline.status || LABELS.emptyValue, outcomeTone(baseline.status === 'passed' ? 'passed' : 'failed')) + '</div>'
      + '<div><span>' + escapeHtml(LABELS.baselineDuration) + '</span><strong>' + escapeHtml(formatMs(baseline.ms)) + '</strong></div>'
      + (baseline.startedAt ? '<div><span>' + escapeHtml(LABELS.generated) + '</span><code>' + escapeHtml(baseline.startedAt) + '</code></div>' : '')
      + '</div>'
    : '<p class="muted">' + escapeHtml(LABELS.noBaseline) + '</p>'
  const comparisonBlock = comparison
    ? '<div class="compare-grid">'
      + '<div><span>' + escapeHtml(LABELS.newFailures) + '</span><strong class="' + (num(comparison.newFailures) > 0 ? 'bad' : '') + '">' + num(comparison.newFailures) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.fixed) + '</span><strong class="' + (num(comparison.fixed) > 0 ? 'ok' : '') + '">' + num(comparison.fixed) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.stillFailing) + '</span><strong class="' + (num(comparison.stillFailing) > 0 ? 'bad' : '') + '">' + num(comparison.stillFailing) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.newSteps) + '</span><strong>' + num(comparison.newSteps) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.removedSteps) + '</span><strong>' + num(comparison.removedSteps) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.durationDelta) + '</span><strong>' + escapeHtml(signedMs(comparison.durationDeltaMs)) + '</strong></div>'
      + '</div>'
    : ''
  const flakeBlock = flake
    ? '<div class="facts">'
      + '<div><span>' + escapeHtml(LABELS.historyCount) + '</span><strong>' + num(flake.historyCount) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.flakySteps) + '</span><strong>' + (Array.isArray(flake.flakySteps) ? flake.flakySteps.length : 0) + '</strong></div>'
      + '<div><span>' + escapeHtml(LABELS.failingSteps) + '</span><strong>' + num(flake.failingSteps) + '</strong></div>'
      + '</div>'
    : ''
  return '<section class="panel"><h2>' + escapeHtml(LABELS.baseline) + '</h2><div class="panel-grid">'
    + '<div><h3>' + escapeHtml(LABELS.baseline) + '</h3>' + baselineBlock + '</div>'
    + (comparisonBlock ? '<div><h3>' + escapeHtml(LABELS.comparison) + '</h3>' + comparisonBlock + '</div>' : '')
    + (flakeBlock ? '<div><h3>' + escapeHtml(LABELS.stability) + '</h3>' + flakeBlock + '</div>' : '')
    + '</div></section>'
}

function variableNames(variables) {
  if (!variables) return []
  if (Array.isArray(variables)) return variables.map((item) => (typeof item === 'string' ? item : item && item.name)).filter(Boolean)
  return Object.keys(variables)
}

export function renderHtmlReport(report) {
  const run = report && report.run ? report.run : {}
  const steps = report && Array.isArray(report.steps) ? report.steps : []
  const kind = run.targetKind || 'flow'
  const targetName = run.suiteName || run.flowName || run.name || run.id || '未命名运行'
  const generatedAt = report && report.generatedAt ? report.generatedAt : new Date().toISOString()
  const selection = selectionLabel(run.suiteSelection)
  const variables = variableNames(report && report.variables)
  const status = run.status || (steps.some((step) => stepOutcome(step) === 'failed') ? 'failed' : 'passed')
  const statusLabel = LABELS[status] || status
  const statusTone = outcomeTone(status === 'passed' ? 'passed' : (status === 'failed' ? 'failed' : (status === 'cancelled' ? 'cancelled' : 'pending')))
  const rows = steps.length > 0
    ? steps.map((step, index) => renderStep(step, index)).join('')
    : '<tr><td colspan="8" class="empty">' + escapeHtml(LABELS.noSteps) + '</td></tr>'
  return '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<meta name="generator" content="dsh-http-request-visual">\n'
    + '<title>' + escapeHtml(targetName) + ' · ' + escapeHtml(LABELS.runReport) + '</title>\n'
    + '<style>' + STYLE + '</style>\n</head>\n<body>\n<main class="page">\n'
    + '<header class="hero">\n'
    + '<div class="eyebrow">dsh-http-request-visual</div>\n'
    + '<div class="hero-head"><div><h1>' + escapeHtml(targetName) + '</h1>'
    + '<p class="subtitle">' + escapeHtml(targetKindLabel(kind)) + ' · <span class="mono">' + escapeHtml(run.id || '') + '</span></p></div>'
    + badge(statusLabel, statusTone) + '</div>\n'
    + '<div class="meta">'
    + (run.environmentName ? '<span>' + escapeHtml(LABELS.environment) + ' <strong>' + escapeHtml(run.environmentName) + '</strong></span>' : '')
    + (selection ? '<span>' + escapeHtml(LABELS.selection) + ' <strong>' + escapeHtml(selection) + '</strong></span>' : '')
    + '<span>' + escapeHtml(LABELS.generated) + ' <strong>' + escapeHtml(generatedAt) + '</strong></span>'
    + '</div>\n'
    + renderSummary(run, steps)
    + '</header>\n'
    + renderBaseline(report)
    + '<section class="panel"><h2>' + escapeHtml(LABELS.steps) + ' <span class="count">' + steps.length + '</span></h2>'
    + '<div class="table-wrap"><table><thead><tr>'
    + '<th>#</th><th>方法</th><th>名称</th><th>结果</th><th>耗时</th><th>断言</th>'
    + '<th class="col-baseline">基线</th><th class="col-flake">稳定性</th>'
    + '</tr></thead><tbody>' + rows + '</tbody></table></div></section>'
    + (variables.length > 0
      ? '<section class="panel"><h2>' + escapeHtml(LABELS.variables) + '</h2><div class="chips">'
        + variables.map((name) => '<code class="chip">' + escapeHtml(name) + '</code>').join('') + '</div></section>'
      : '')
    + '<footer>' + escapeHtml(LABELS.generatedBy) + ' · ' + escapeHtml(generatedAt) + '</footer>\n'
    + '</main>\n</body>\n</html>\n'
}

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #f4f7fb; --panel: #ffffff; --text: #172033; --muted: #66738a;
  --border: #dde5ef; --soft: #f1f5fa; --ok: #167a58; --bad: #b62d3c;
  --warn: #96620b; --live: #2b5fc7; --mono: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #11161f; --panel: #171e29; --text: #e7edf7; --muted: #9aa8bd;
    --border: #2a3545; --soft: #1d2634; --ok: #5fd0a4; --bad: #ff8a98;
    --warn: #f0c06a; --live: #8bb2ff; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
.page { max-width: 1120px; margin: 0 auto; padding: 28px 20px 40px; }
.hero { background: var(--panel); border: 1px solid var(--border); border-radius: 16px; padding: 22px 24px; box-shadow: 0 8px 28px rgba(23, 32, 51, .06); }
.eyebrow { color: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
.hero-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-top: 6px; }
h1 { margin: 0; font-size: 24px; line-height: 1.25; overflow-wrap: anywhere; }
.subtitle { margin: 6px 0 0; color: var(--muted); }
.meta { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 12px; color: var(--muted); font-size: 12px; }
.meta strong { color: var(--text); font-weight: 600; }
.metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin-top: 20px; }
.metric { background: var(--soft); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
.metric span { display: block; color: var(--muted); font-size: 11px; }
.metric strong { display: block; margin-top: 2px; font-size: 20px; font-variant-numeric: tabular-nums; }
.metric-ok strong { color: var(--ok); }
.metric-bad strong { color: var(--bad); }
.metric-warn strong { color: var(--warn); }
.metric-live strong { color: var(--live); }
.panel { margin-top: 16px; background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 18px 20px; }
h2 { margin: 0 0 12px; font-size: 15px; }
h3 { margin: 0 0 8px; color: var(--muted); font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
.count { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 999px; background: var(--soft); color: var(--muted); font-size: 11px; }
.panel-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 18px; }
.facts { display: flex; flex-direction: column; gap: 6px; }
.facts > div { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; }
.facts span { color: var(--muted); }
.facts code, .mono, .url { font-family: var(--mono); font-size: 11px; overflow-wrap: anywhere; }
.compare-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 14px; }
.compare-grid > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.compare-grid span { color: var(--muted); }
.compare-grid strong { font-variant-numeric: tabular-nums; }
.ok { color: var(--ok); } .bad { color: var(--bad); }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th { text-align: left; padding: 8px 8px; border-bottom: 1px solid var(--border); color: var(--muted); font-size: 10.5px; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; }
td { padding: 9px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
tr:last-child td { border-bottom: 0; }
td.index { width: 34px; color: var(--muted); font-variant-numeric: tabular-nums; }
td.method { width: 64px; }
.method-badge { display: inline-block; padding: 1px 5px; border-radius: 4px; background: var(--soft); color: var(--muted); font-family: var(--mono); font-size: 10px; font-weight: 700; }
td.name { min-width: 220px; }
.step-name { font-weight: 600; overflow-wrap: anywhere; }
.url { display: block; margin-top: 2px; color: var(--muted); }
.row-name { display: inline-block; margin-top: 4px; padding: 1px 5px; border-radius: 999px; background: var(--soft); color: var(--muted); font-size: 10.5px; }
.reason { display: block; margin-top: 4px; color: var(--warn); font-size: 11px; }
.http-status { color: var(--muted); font-family: var(--mono); font-size: 10.5px; }
td.ms, td.assertions { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
.badge { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 700; white-space: nowrap; }
.badge-ok { background: color-mix(in srgb, var(--ok) 14%, transparent); color: var(--ok); }
.badge-bad { background: color-mix(in srgb, var(--bad) 14%, transparent); color: var(--bad); }
.badge-warn { background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); }
.badge-live { background: color-mix(in srgb, var(--live) 14%, transparent); color: var(--live); }
.badge-neutral { background: var(--soft); color: var(--muted); }
.detail-row td { background: var(--soft); }
.detail-block + .detail-block { margin-top: 8px; }
.detail-label { color: var(--muted); font-size: 10.5px; font-weight: 700; text-transform: uppercase; }
pre { margin: 4px 0 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--mono); font-size: 11px; }
.assertion-list { margin: 4px 0 0; padding-left: 18px; }
.assertion-list code { font-family: var(--mono); font-size: 11px; }
.muted { color: var(--muted); }
.empty { padding: 26px; text-align: center; color: var(--muted); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { padding: 3px 7px; border: 1px solid var(--border); border-radius: 6px; background: var(--soft); font-family: var(--mono); font-size: 11px; }
footer { margin-top: 18px; color: var(--muted); font-size: 11px; text-align: center; }
@media (max-width: 720px) {
  .page { padding: 14px 10px 28px; }
  .hero { padding: 16px; }
  .hero-head { flex-direction: column; }
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .col-baseline, .col-flake { display: none; }
}
@media print {
  body { background: #fff; color: #000; }
  .page { max-width: none; padding: 0; }
  .hero, .panel { box-shadow: none; break-inside: avoid; }
  .panel { border-color: #ccc; }
}
`
