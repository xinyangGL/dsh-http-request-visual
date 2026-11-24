import React, { useEffect, useRef, useState } from 'react'
import { clearLive, getLiveSnapshot, subscribeLive } from '../liveStore.js'
import { formatMs, relativeTime } from '../model.js'
import { Icon } from './ui.jsx'
import { t } from '../i18n.js'

const h = React.createElement

const PHASE_LABEL = {
  queued: 'liveQueued',
  notrun: 'liveNotRun',
  skipped: 'liveSkipped',
  cancelled: 'liveCancelled',
}

function phaseKey(node) {
  if (node.phase === 'start') return 'liveRunning'
  if (PHASE_LABEL[node.phase]) return PHASE_LABEL[node.phase]
  if (node.ok === false) return 'liveFailed'
  return 'liveOk'
}

function phaseTone(node) {
  if (node.phase === 'start') return 'running'
  if (node.phase === 'queued') return 'queued'
  if (node.phase === 'notrun' || node.phase === 'skipped') return 'muted'
  if (node.phase === 'cancelled') return 'muted'
  if (node.ok === false) return 'failed'
  return 'ok'
}

function statusText(node) {
  if (node.status !== null && node.status !== undefined) return String(node.status)
  return t(phaseKey(node))
}

function Method(props) {
  return h('span', { className: 'hv-live-method method-' + String(props.method || 'get').toLowerCase() }, props.method || 'GET')
}

function Status(props) {
  const node = props.node
  return h('span', { className: 'hv-live-status tone-' + phaseTone(node) }, h('span', { className: 'hv-live-dot' }), statusText(node))
}

function StepRow(props) {
  const step = props.step
  return h('li', { className: 'hv-live-step' },
    h('span', { className: 'hv-live-step-index' }, '#' + String(step.index + 1)),
    h(Method, { method: step.method }),
    h('span', { className: 'hv-live-step-body' },
      h('span', { className: 'hv-live-step-name', title: step.name }, step.name || t('liveStep', { n: step.index + 1 })),
      step.url ? h('span', { className: 'hv-live-url', title: step.url }, step.url) : null,
    ),
    h(Status, { node: step }),
    step.ms !== null && step.ms !== undefined ? h('span', { className: 'hv-live-ms' }, formatMs(step.ms)) : null,
  )
}

function RunRow(props) {
  const run = props.run
  const steps = Array.isArray(run.steps) ? run.steps : []
  return h('li', { className: 'hv-live-run' },
    h('div', { className: 'hv-live-run-head' },
      h(Icon, { name: 'layers', size: 13 }),
      h('span', { className: 'hv-live-run-name', title: run.name }, run.name || t('liveRun')),
      h('span', { className: 'hv-live-run-count' }, t('liveSteps', { n: run.total || steps.length })),
      h(Status, { node: run }),
    ),
    steps.length === 0
      ? h('div', { className: 'hv-live-run-empty' }, t('liveNoSteps'))
      : h('ol', { className: 'hv-live-steps' }, steps.map((step) => h(StepRow, { key: 'step-' + String(step.index), step }))),
  )
}

function RequestRow(props) {
  const node = props.node
  return h('li', { className: 'hv-live-request' },
    h('div', { className: 'hv-live-request-main' },
      h(Method, { method: node.method }),
      h('span', { className: 'hv-live-name', title: node.name }, node.name || 'HTTP'),
    ),
    node.url ? h('div', { className: 'hv-live-url', title: node.url }, node.url) : null,
    h('div', { className: 'hv-live-meta' },
      h(Status, { node }),
      node.ms !== null && node.ms !== undefined ? h('span', { className: 'hv-live-ms' }, formatMs(node.ms)) : null,
      h('span', { className: 'hv-live-at' }, relativeTime(node.startedAt || node.at)),
    ),
    node.error ? h('div', { className: 'hv-live-error', title: node.error }, node.error) : null,
  )
}

export function LiveSidebar(props) {
  const [snapshot, setSnapshot] = useState(getLiveSnapshot)
  const bodyRef = useRef(null)
  const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
  const allItems = snapshot.items || []
  // A DSH session owns its right-sidebar pane. Older events without a session
  // id remain visible so an upgrading host does not show an empty panel.
  const items = sessionId === ''
    ? allItems
    : allItems.filter((item) => !item.sessionId || item.sessionId === sessionId)

  useEffect(() => {
    const unsubscribe = subscribeLive(() => setSnapshot(getLiveSnapshot()))
    setSnapshot(getLiveSnapshot())
    return unsubscribe
  }, [])

  useEffect(() => {
    const element = bodyRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [snapshot.version, items.length])

  const running = items.some((item) => item.kind === 'request' ? item.phase === 'start' : item.phase === 'running')
  const header = h('div', { className: 'hv-live-head' },
    h('div', { className: 'hv-live-title-row' },
      h('span', { className: 'hv-live-title' },
        h(Icon, { name: 'layers', size: 14 }),
        h('span', null, t('liveTitle')),
      ),
      props.onCollapse ? h('button', {
        type: 'button',
        className: 'hv-live-icon-btn',
        title: t('liveCollapse'),
        'aria-label': t('liveCollapse'),
        onClick: props.onCollapse,
      }, h(Icon, { name: 'chevronRight', size: 14 })) : null,
    ),
    h('div', { className: 'hv-live-subtitle' }, t('liveSubtitle')),
    h('div', { className: 'hv-live-summary' },
      h('span', { className: 'hv-live-live ' + (running ? 'is-running' : '') },
        h('span', { className: 'hv-live-dot' }),
        running ? t('liveRunning') : t('liveWatching'),
      ),
      h('span', { className: 'hv-live-count' }, t('liveNodeCount', { n: items.length })),
    ),
  )

  const empty = h('div', { className: 'hv-live-empty' },
    h(Icon, { name: 'terminal', size: 22 }),
    h('div', { className: 'hv-live-empty-title' }, t('liveEmpty')),
    h('div', { className: 'hv-live-empty-hint' }, t('liveEmptyHint')),
  )

  const list = h('ol', { className: 'hv-live-list', 'aria-live': 'polite' }, items.map((item) => {
    if (item.kind === 'run') return h(RunRow, { key: 'run-' + item.runId, run: item })
    return h(RequestRow, { key: 'request-' + item.id, node: item })
  }))

  return h('section', { className: 'hv-live' },
    header,
    h('div', { className: 'hv-live-body', ref: bodyRef }, items.length === 0 ? empty : list),
    h('div', { className: 'hv-live-footer' },
      h('span', { className: 'hv-live-footer-note' }, t('liveFooterNote')),
      h('button', {
        type: 'button',
        className: 'hv-live-clear',
        disabled: items.length === 0,
        onClick: () => clearLive(sessionId),
      }, h(Icon, { name: 'trash', size: 12 }), t('liveClear')),
    ),
  )
}
