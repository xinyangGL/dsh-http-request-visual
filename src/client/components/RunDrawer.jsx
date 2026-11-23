import React from 'react'
import { t } from '../i18n.js'
import { formatMs } from '../model.js'
import { extractEntries } from '../run.js'
import { stepUsesVariable } from '../graph/model.js'
import { Empty, Icon, MethodBadge, StatusBadge } from './ui.jsx'

const h = React.createElement

function consumersFor(steps, step, requestById) {
  const runSteps = Array.isArray(steps) ? steps : []
  const index = Number(step.index)
  if (!Number.isInteger(index)) return []
  const later = runSteps.slice(index + 1)
  return later.map((laterStep, offset) => {
    const request = laterStep.request || requestById.get(laterStep.requestId) || null
    return { step: laterStep, index: index + offset + 2, request }
  })
}

function variableConsumers(steps, step, variable, requestById) {
  const out = []
  for (const item of consumersFor(steps, step, requestById)) {
    if (!item.request) continue
    if (!stepUsesVariable(item.step, item.request, variable)) continue
    out.push('#' + item.index)
  }
  return out
}

function statusText(run, live, paused) {
  if (run.status === 'passed') return t('flowRunPassed')
  if (run.status === 'cancelled') return t('flowRunCancelled')
  if (run.status === 'interrupted') return t('flowRunInterrupted')
  if (live) return paused ? t('replayPaused') : (run.status === 'cancelling' ? t('runCancelling') : t('runningFlow'))
  return t('flowRunFailed')
}

export function RunDrawer({ app, run, allSteps, cursor, total, live, paused, playing, onScrub, onPlay, onPause, onLive }) {
  if (!run) {
    return h('div', { className: 'hv-run-drawer hv-run-drawer-empty' },
      h(Empty, { icon: 'play', title: t('noRunYet'), text: t('graphRunHint') }))
  }
  const steps = Array.isArray(run.steps) ? run.steps : []
  const stepTotal = Math.max(0, Number(total) || steps.length)
  const timelineTotal = Number(run.ms) || steps.reduce((sum, step) => sum + (Number(step.ms) || 0), 0) || 1
  const isLive = live === true || run.status === 'running' || run.status === 'cancelling'
  const isPaused = paused === true
  const statusIcon = run.status === 'passed' ? 'check' : (isLive || run.status === 'cancelled' || run.status === 'interrupted' ? 'clock' : 'close')
  const requestById = new Map((Array.isArray(app.requests) ? app.requests : []).map((request) => [request.id, request]))
  const selected = steps.find((step) => app.graphStepId && step.stepId === app.graphStepId)
    || steps.find((step) => app.graphRequestId && step.requestId === app.graphRequestId)
    || (steps.length > 0 && cursor !== null ? steps[steps.length - 1] : null)
  const selectedEntries = selected ? extractEntries(selected) : []
  const startedCount = steps.filter((step) => step && step.queued !== true && step.phase !== 'queued' && step.notRun !== true).length
  const followingLive = isLive && !isPaused
  const scrubValue = followingLive ? startedCount : (cursor === null ? stepTotal : cursor)
  const displayCount = followingLive ? startedCount : (cursor === null ? stepTotal : cursor)
  const actionTitle = isLive
    ? (isPaused ? t('replayLive') : t('replayPause'))
    : (playing ? t('replayPause') : t('replayPlay'))
  const actionIcon = isLive ? (isPaused ? 'play' : 'pause') : (playing ? 'pause' : 'play')
  return h('div', { className: 'hv-run-drawer' },
    h('div', { className: 'hv-run-drawer-head' },
      h('span', { className: 'hv-run-status ' + (run.status === 'passed' ? 'hv-run-pass' : (isLive ? 'hv-run-live' : 'hv-run-fail')) },
        h(Icon, { name: statusIcon, size: 13 }),
        statusText(run, isLive, isPaused)),
      h('span', { className: 'hv-run-drawer-title' }, run.flowName || run.suiteName || ''),
      h('span', { className: 'hv-run-drawer-total' }, t('flowTotal') + ' ' + formatMs(timelineTotal)),
      isPaused || (!isLive && cursor !== null && cursor < stepTotal)
        ? h('span', { className: 'hv-badge hv-badge-soft' }, t('replayBadge'))
        : null,
      run.environmentName ? h('span', { className: 'hv-badge hv-badge-soft' }, run.environmentName) : null,
      isLive ? h('button', {
        type: 'button',
        className: 'hv-ghost-btn hv-run-cancel',
        onClick: () => app.actions.cancelRun(run.id),
      }, h(Icon, { name: 'close', size: 12 }), t('cancelRun')) : null,
      h('span', { className: 'hv-run-drawer-spacer' })),
    stepTotal > 0
      ? h('div', { className: 'hv-run-scrubber' },
        h('button', {
          type: 'button',
          className: 'hv-iconbtn hv-run-play',
          title: actionTitle,
          'aria-label': actionTitle,
          onClick: onPlay,
          disabled: stepTotal === 0,
        }, h(Icon, { name: actionIcon, size: 13 })),
        h('input', {
          type: 'range',
          className: 'hv-run-range',
          min: 0,
          max: stepTotal,
          step: 1,
          value: scrubValue,
          'aria-label': t('replayScrubber'),
          onChange: (event) => onScrub(Number(event.target.value)),
        }),
        h('span', { className: 'hv-run-cursor' }, displayCount + '/' + stepTotal),
        isLive
          ? h('button', {
            type: 'button',
            className: 'hv-ghost-btn hv-run-live-btn',
            onClick: isPaused ? onLive : onPause,
          }, h(Icon, { name: isPaused ? 'play' : 'pause', size: 12 }), t(isPaused ? 'replayLive' : 'replayPause'))
          : null)
      : null,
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
        const width = Math.max(3, Math.round((ms / timelineTotal) * 100))
        const active = app.graphStepId
          ? app.graphStepId === step.stepId
          : (app.graphRequestId && app.graphRequestId === step.requestId)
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
    selected
      ? h('div', { className: 'hv-run-detail' },
        h('div', { className: 'hv-run-detail-head' },
          h('span', { className: 'hv-run-detail-index' }, '#' + (selected.index + 1)),
          selected.method ? h(MethodBadge, { method: selected.method }) : null,
          h('span', { className: 'hv-run-detail-name' }, selected.name || (selected.request && selected.request.name) || ''),
          h('span', { className: 'hv-run-detail-spacer' })),
        h('div', { className: 'hv-run-detail-label' }, t('variables')),
        selectedEntries.length === 0
          ? h('div', { className: 'hv-run-detail-empty' }, t('noVariables'))
          : selectedEntries.map((entry) => {
            const consumers = variableConsumers(Array.isArray(allSteps) && allSteps.length > 0 ? allSteps : steps, selected, entry.variable, requestById)
            const source = [entry.from, entry.path || entry.header].filter(Boolean).join(' ')
            return h('div', { key: entry.variable, className: 'hv-run-detail-var' },
              h('code', { className: 'hv-var-name' }, entry.variable),
              h('span', { className: 'hv-var-eq' }, '='),
              h('code', { className: 'hv-var-value' }, entry.value === undefined || entry.value === null || entry.value === '' ? '∅' : String(entry.value)),
              source ? h('span', { className: 'hv-var-source', title: source }, source) : null,
              entry.error ? h('span', { className: 'hv-var-error' }, entry.error) : null,
              consumers.length > 0
                ? h('span', { className: 'hv-var-consumers' }, t('variableConsumers', { n: consumers.length }) + ' ' + consumers.join(', '))
                : h('span', { className: 'hv-var-consumers hv-var-unused' }, t('variableUnused')))
          }))
      : null,
  )
}
