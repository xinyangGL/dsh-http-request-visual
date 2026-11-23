import React from 'react'
import { t } from '../i18n.js'
import { formatMs } from '../model.js'
import { extractEntries } from '../run.js'
import { Empty, Icon, MethodBadge, StatusBadge } from './ui.jsx'

const h = React.createElement

export function RunDrawer({ app }) {
  const run = app.activeRun
  if (!run) {
    return h('div', { className: 'hv-run-drawer hv-run-drawer-empty' },
      h(Empty, { icon: 'play', title: t('noRunYet'), text: t('graphRunHint') }))
  }
  const steps = Array.isArray(run.steps) ? run.steps : []
  const total = Number(run.ms) || steps.reduce((sum, step) => sum + (Number(step.ms) || 0), 0) || 1
  const live = run.status === 'running' || run.status === 'cancelling'
  const statusText = run.status === 'passed'
    ? t('flowRunPassed')
    : run.status === 'cancelled'
      ? t('flowRunCancelled')
      : run.status === 'interrupted'
        ? t('flowRunInterrupted')
        : live
          ? (run.status === 'cancelling' ? t('runCancelling') : t('runningFlow'))
          : t('flowRunFailed')
  const statusIcon = run.status === 'passed' ? 'check' : (live || run.status === 'cancelled' || run.status === 'interrupted' ? 'clock' : 'close')
  return h('div', { className: 'hv-run-drawer' },
    h('div', { className: 'hv-run-drawer-head' },
      h('span', { className: 'hv-run-status ' + (run.status === 'passed' ? 'hv-run-pass' : (live ? 'hv-run-live' : 'hv-run-fail')) },
        h(Icon, { name: statusIcon, size: 13 }),
        statusText),
      h('span', { className: 'hv-run-drawer-title' }, run.flowName || ''),
      h('span', { className: 'hv-run-drawer-total' }, t('flowTotal') + ' ' + formatMs(total)),
      run.environmentName ? h('span', { className: 'hv-badge hv-badge-soft' }, run.environmentName) : null,
      live ? h('button', {
        type: 'button',
        className: 'hv-ghost-btn hv-run-cancel',
        onClick: () => app.actions.cancelRun(),
      }, h(Icon, { name: 'close', size: 12 }), t('cancelRun')) : null,
      h('span', { className: 'hv-run-drawer-spacer' })),
    run.variables && Object.keys(run.variables).length > 0
      ? h('div', { className: 'hv-run-vars hv-run-drawer-vars' }, Object.entries(run.variables).map(([key, value]) => h(
        'span',
        { key, className: 'hv-chip hv-chip-var' },
        h('b', null, key),
        '=',
        String(value),
      )))
      : null,
    h('div', { className: 'hv-run-gantt' },
      steps.map((step) => {
        const ms = Number(step.ms) || 0
        const width = Math.max(3, Math.round((ms / total) * 100))
        const active = app.graphStepId ? app.graphStepId === step.stepId : app.graphRequestId === step.requestId
        const requestLike = step.request || (step.method ? { method: step.method, url: step.url } : null)
        const stepLive = step.queued === true || step.phase === 'queued' || step.phase === 'sending' || step.phase === 'delaying'
        return h('button', {
          key: step.stepId || step.index,
          type: 'button',
          className: 'hv-run-gantt-row' + (active ? ' hv-run-gantt-active' : '') + (step.ok === false ? ' hv-run-gantt-fail' : '') + (stepLive ? ' hv-run-gantt-live' : ''),
          onClick: () => { if (step.requestId) app.actions.focusGraphRequest(step.requestId, step.stepId || '') },
        },
          h('span', { className: 'hv-run-gantt-index' }, step.index + 1),
          requestLike ? h(MethodBadge, { method: requestLike.method }) : h('span', { className: 'hv-badge hv-badge-soft' }, t('ghostNode')),
          h('span', { className: 'hv-run-gantt-name' }, step.name || (step.request && step.request.name) || ''),
          h('span', { className: 'hv-run-gantt-bar-wrap' }, h('i', { className: 'hv-run-gantt-bar', style: { width: width + '%' } })),
          step.response && step.response.status ? h(StatusBadge, { status: step.response.status }) : null,
          h('span', { className: 'hv-run-gantt-ms' },
            stepLive
              ? (step.phase === 'queued' || step.queued === true ? t('stepQueued') : t('stepRunning'))
              : (step.cancelled === true ? t('stepCancelled') : (step.notRun === true ? t('stepNotRun') : (step.skipped ? t('stepSkipped') : formatMs(ms)))),
          extractEntries(step).length > 0
            ? h('span', { className: 'hv-run-gantt-vars' }, extractEntries(step).map((item) => item.variable).join(', '))
            : null,
        )
        )
      }),
    ),
  )
}
