import React, { useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Empty, MethodBadge, StatusBadge } from './ui.jsx'
import { formatBytes, formatMs, prettyBody, relativeTime } from '../model.js'
import { extractEntries } from '../run.js'

const h = React.createElement

function headersTable(rows, title) {
  const list = Array.isArray(rows) ? rows : []
  if (list.length === 0) return null
  return h('div', { className: 'hv-tl-section' },
    h('div', { className: 'hv-subhead' }, title),
    h('div', { className: 'hv-table-wrap' },
      h('table', { className: 'hv-table' },
        h('tbody', null, list.map((row, index) => h('tr', { key: index },
          h('td', { className: 'hv-mono' }, String(row.key || '')),
          h('td', { className: 'hv-mono' }, String(row.value === undefined ? '' : row.value))))))))
}

function stepDetail(step) {
  const request = step.request || null
  const response = step.response || null
  const assertions = step.assertions || { passed: 0, total: 0, results: [] }
  const extract = extractEntries(step)
  return h(
    'div',
    { className: 'hv-tl-body' },
    step.error
      ? h('div', { className: 'hv-error-banner' }, h(Icon, { name: 'alert', size: 13 }), (step.error.code || 'error') + ' · ' + String(step.error.message || ''))
      : null,
    step.skipped === true
      ? h('div', { className: 'hv-hint' }, t('stepSkipped'))
      : null,
    step.notRun === true
      ? h('div', { className: 'hv-hint' }, t('stepNotRun') + (step.reason ? ' · ' + step.reason : ''))
      : null,
    step.cancelled === true
      ? h('div', { className: 'hv-hint' }, t('stepCancelled'))
      : null,
    request
      ? h('div', { className: 'hv-tl-section' },
        h('div', { className: 'hv-subhead' }, t('stepInput')),
        h('div', { className: 'hv-tl-line' },
          h(MethodBadge, { method: request.method }),
          h('code', { className: 'hv-mono hv-tl-url' }, String(request.url || ''))),
        headersTable(request.headers, t('requestHeaders')),
        h('pre', { className: 'hv-pre hv-mono hv-pre-sm' }, request.bodyPreview ? prettyBody(request.bodyPreview, '') : t('requestBodyEmpty')))
      : null,
    response
      ? h('div', { className: 'hv-tl-section' },
        h('div', { className: 'hv-subhead' }, t('stepOutput')),
        h('div', { className: 'hv-tl-line' },
          h(StatusBadge, { status: response.status }),
          h('span', { className: 'hv-muted' }, String(response.statusText || '')),
          h('span', { className: 'hv-muted' }, formatMs(response.ms || step.ms)),
          h('span', { className: 'hv-muted' }, formatBytes(response.size))),
        headersTable(response.headers, t('responseHeaders')),
        h('pre', { className: 'hv-pre hv-mono hv-pre-sm' }, response.binary ? t('binaryBody') : (response.bodyText ? prettyBody(response.bodyText, response.contentType) : t('responseBodyEmpty'))))
      : null,
    assertions.results && assertions.results.length > 0
      ? h('div', { className: 'hv-tl-section' },
        h('div', { className: 'hv-subhead' }, t('assertionsSummary') + ' ' + assertions.passed + '/' + assertions.total),
        h('div', { className: 'hv-assert-list' }, assertions.results.map((item) => h(
          'div',
          { key: item.index, className: 'hv-assert' + (item.passed ? ' hv-assert-pass' : ' hv-assert-fail') },
          h('span', { className: 'hv-assert-mark' }, h(Icon, { name: item.passed ? 'check' : 'close', size: 12 })),
          h('div', { className: 'hv-assert-main' },
            h('div', { className: 'hv-assert-title' }, item.type + (item.path ? ' ' + item.path : '') + (item.header ? ' ' + item.header : '') + ' ' + item.op + ' ' + String(item.expected)),
            item.error ? h('div', { className: 'hv-assert-hint' }, item.error) : null),
          h('div', { className: 'hv-assert-actual' }, t('actual') + ': ' + String(item.actual))))))
      : null,
    extract.length > 0
      ? h('div', { className: 'hv-tl-section' },
        h('div', { className: 'hv-subhead' }, t('extractVars')),
        h('div', { className: 'hv-tl-extract' }, extract.map((item) => {
          return h('div', { key: item.variable, className: 'hv-tl-extract-row' + (item.ok === true ? '' : ' hv-tl-extract-bad') },
            h('span', { className: 'hv-badge hv-badge-soft' }, item.variable),
            h('code', { className: 'hv-mono' }, item.ok === true ? String(item.value) : (item.error || t('extractFailed'))),
            item.from ? h('span', { className: 'hv-muted' }, item.from) : null)
        })))
      : null,
  )
}

export function FlowRunPanel({ app }) {
  const run = app.activeRun
  const runs = app.flowRuns || []
  const [open, setOpen] = useState({})
  const [tab, setTab] = useState('steps')

  if (!run) {
    return h('section', { className: 'hv-flow-run' },
      runs.length === 0
        ? h(Empty, { icon: 'play', title: t('noRuns'), text: app.flowDraft && app.flowDraft.id === '' ? t('saveFirst') : t('flowHint') })
        : h('div', { className: 'hv-run-history' }, h('div', { className: 'hv-subhead' }, t('runHistory')),
          runs.map((item) => h('button', {
            key: item.id,
            type: 'button',
            className: 'hv-run-history-row',
            onClick: () => app.actions.loadRun(item.id),
          },
          h('span', { className: 'hv-run-dot ' + (item.status === 'passed' ? 'hv-run-dot-ok' : 'hv-run-dot-fail') }),
          h('span', { className: 'hv-run-history-name' }, item.flowName || ''),
          h('span', { className: 'hv-muted' }, item.executedSteps + '/' + item.stepCount + ' ' + t('flowSteps')),
          h('span', { className: 'hv-muted' }, formatMs(item.ms)),
          h('span', { className: 'hv-muted' }, relativeTime(item.startedAt || '')),
          h(Icon, { name: 'chevronRight', size: 13 })))),
    )
  }

  const passed = run.status === 'passed'
  const cancelled = run.status === 'cancelled'
  const interrupted = run.status === 'interrupted'
  const variables = run.variables || {}
  const variableKeys = Object.keys(variables)
  return h(
    'section',
    { className: 'hv-flow-run' },
    h(
      'div',
      { className: 'hv-run-head' },
      h('span', { className: 'hv-run-status ' + (passed ? 'hv-run-pass' : 'hv-run-fail') }, h(Icon, { name: passed ? 'check' : (cancelled || interrupted ? 'clock' : 'close'), size: 12 }), passed ? t('flowRunPassed') : (cancelled ? t('flowRunCancelled') : (interrupted ? t('flowRunInterrupted') : t('flowRunFailed')))),
      h('strong', { className: 'hv-run-name' }, run.flowName || ''),
      h('span', { className: 'hv-muted' }, t('flowTotal') + ' ' + formatMs(run.ms)),
      run.environmentName ? h('span', { className: 'hv-muted' }, t('flowEnv') + ': ' + run.environmentName) : null,
      h('span', { className: 'hv-badge hv-badge-soft' }, run.source === 'agent' ? t('agentBadge') : t('panelBadge')),
      h('div', { className: 'hv-spacer' }),
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => setTab(tab === 'steps' ? 'history' : 'steps') }, tab === 'steps' ? t('runHistory') : t('flowSteps')),
    ),
    variableKeys.length > 0
      ? h('div', { className: 'hv-run-vars' },
        h('span', { className: 'hv-muted' }, t('runVariables') + ':'),
        variableKeys.map((key) => h('span', { key, className: 'hv-chip hv-chip-var' }, key + '=' + String(variables[key]))))
      : null,
    run.truncated === true || run.stepsTruncated === true
      ? h('div', { className: 'hv-hint hv-run-truncated' }, t('runOutputLimit', { total: String(run.stepsTotal || (run.steps || []).length) }))
      : null,
    tab === 'steps'
      ? h('div', { className: 'hv-timeline' }, (run.steps || []).map((step, index) => {
        const isOpen = open[index] === true
        const ok = step.ok === true
        return h(
          'div',
          { key: index, className: 'hv-tl-step ' + (ok ? 'hv-tl-ok' : 'hv-tl-fail') },
          h(
            'button',
            { type: 'button', className: 'hv-tl-head', onClick: () => setOpen({ ...open, [index]: !isOpen }) },
            h('span', { className: 'hv-tl-mark' }, step.cancelled === true ? '⊘' : (step.notRun === true || step.skipped === true ? '–' : (ok ? '✓' : '✗'))),
            h('span', { className: 'hv-tl-index' }, String(index + 1)),
            h(MethodBadge, { method: step.method }),
            h('span', { className: 'hv-tl-name' }, step.name || step.requestId || ''),
            step.status === null || step.status === undefined ? null : h(StatusBadge, { status: step.status }),
            h('span', { className: 'hv-tl-ms' }, formatMs(step.ms)),
            h(Icon, { name: isOpen ? 'chevronDown' : 'chevronRight', size: 13 }),
          ),
          isOpen ? stepDetail(step) : null,
        )
      }))
      : h('div', { className: 'hv-run-history' },
        runs.length === 0
          ? h('div', { className: 'hv-hint' }, t('noRuns'))
          : runs.map((item) => h('button', {
            key: item.id,
            type: 'button',
            className: 'hv-run-history-row',
            onClick: () => app.actions.loadRun(item.id),
          },
          h('span', { className: 'hv-run-dot ' + (item.status === 'passed' ? 'hv-run-dot-ok' : 'hv-run-dot-fail') }),
          h('span', { className: 'hv-run-history-name' }, item.flowName || ''),
          h('span', { className: 'hv-muted' }, item.executedSteps + '/' + item.stepCount + ' ' + t('flowSteps')),
          h('span', { className: 'hv-muted' }, formatMs(item.ms)),
          h('span', { className: 'hv-muted' }, relativeTime(item.startedAt || '')),
          h(Icon, { name: 'chevronRight', size: 13 })))),
  )
}
