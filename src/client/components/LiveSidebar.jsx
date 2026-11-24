import React, { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { clearLive, getLiveProjectId, getLiveSnapshot, subscribeLive, visibleLiveItems } from '../liveStore.js'
import { phaseKey, phaseTone } from '../liveStatus.js'
import { formatMs, relativeTime } from '../model.js'
import { Icon } from './ui.jsx'
import { t } from '../i18n.js'

const h = React.createElement

function statusText(node) {
  if (node.kind === 'run') return t(phaseKey(node))
  if (node.status !== null && node.status !== undefined) {
    const code = String(node.status)
    return phaseTone(node) === 'failed' ? code + ' · ' + t('liveFailed') : code
  }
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
  return h('li', { className: 'hv-live-entry is-run tone-' + phaseTone(run) },
    h('div', { className: 'hv-live-run' },
      h('div', { className: 'hv-live-run-head' },
        h('span', { className: 'hv-live-run-icon' }, h(Icon, { name: 'layers', size: 12 })),
        h('span', { className: 'hv-live-run-name', title: run.name }, run.name || t('liveRun')),
        h('span', { className: 'hv-live-run-count' }, t('liveSteps', { n: run.total || steps.length })),
        h(Status, { node: run }),
      ),
      steps.length === 0
        ? h('div', { className: 'hv-live-run-empty' }, t('liveNoSteps'))
        : h('ol', { className: 'hv-live-steps' }, steps.map((step) => h(StepRow, { key: 'step-' + String(step.index), step }))),
    ),
  )
}

function RequestRow(props) {
  const node = props.node
  return h('li', { className: 'hv-live-entry is-request tone-' + phaseTone(node) },
    h('div', { className: 'hv-live-request' },
      h('div', { className: 'hv-live-request-top' },
        h(Method, { method: node.method }),
        h('span', { className: 'hv-live-name', title: node.name }, node.name || 'HTTP'),
        h('span', { className: 'hv-live-at' }, relativeTime(node.startedAt || node.at)),
      ),
      h('div', { className: 'hv-live-request-bottom' },
        node.url ? h('span', { className: 'hv-live-url', title: node.url }, node.url) : h('span', { className: 'hv-live-url hv-live-url-empty' }, '—'),
        h('span', { className: 'hv-live-meta-right' },
          node.ms !== null && node.ms !== undefined ? h('span', { className: 'hv-live-ms' }, formatMs(node.ms)) : null,
          h(Status, { node }),
        ),
      ),
      node.error ? h('div', { className: 'hv-live-error', title: node.error }, node.error) : null,
    ),
  )
}

export function LiveSidebar(props) {
  const [snapshot, setSnapshot] = useState(getLiveSnapshot)
  const [clearError, setClearError] = useState('')
  const [scope, setScope] = useState('session')
  const bodyRef = useRef(null)
  const stickRef = useRef(true)
  const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
  const allItems = snapshot.items || []
  const allSessions = scope === 'all'
  // A DSH session owns its right-sidebar pane, and the bridge keeps the active
  // project in the shared store. Legacy ids stay visible on purpose. The scope
  // toggle is the escape hatch for subagent sessions and cross-session evidence.
  const items = visibleLiveItems(allItems, sessionId, getLiveProjectId(), { allSessions })

  useEffect(() => {
    const unsubscribe = subscribeLive(() => setSnapshot(getLiveSnapshot()))
    setSnapshot(getLiveSnapshot())
    return unsubscribe
  }, [])

  useEffect(() => {
    const element = bodyRef.current
    if (element && stickRef.current) element.scrollTop = element.scrollHeight
  }, [snapshot.version, items.length])
  const onBodyScroll = (event) => {
    const element = event.currentTarget
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
  }

  const running = items.some((item) => item.kind === 'request' ? item.phase === 'start' : item.phase === 'running')
  const onClear = () => {
    setClearError('')
    const projectId = getLiveProjectId()
    clearLive(sessionId, { allSessions, projectId })
    try {
      api.clearLive({ projectId, sessionId: allSessions ? '' : sessionId }).catch(() => setClearError(t('liveClearFailed')))
    } catch {
      setClearError(t('liveClearFailed'))
    }
  }
  const header = h('div', { className: 'hv-live-bar' },
    h('span', { className: 'hv-live-brand' },
      h('span', { className: 'hv-live-brand-icon' }, h(Icon, { name: 'layers', size: 12 })),
      h('span', null, t('liveActivity')),
    ),
    h('button', {
      type: 'button',
      className: 'hv-live-scope' + (allSessions ? ' is-all' : ''),
      title: t(allSessions ? 'liveScopeAllHint' : 'liveScopeSessionHint'),
      'aria-pressed': allSessions,
      onClick: () => setScope(allSessions ? 'session' : 'all'),
    }, allSessions ? t('liveAllSessions') : t('liveThisSession')),
    h('span', { className: 'hv-live-live ' + (running ? 'is-running' : '') },
      h('span', { className: 'hv-live-dot' }),
      running ? t('liveRunning') : t('liveWatching'),
    ),
    h('span', { className: 'hv-live-actions' },
      h('span', { className: 'hv-live-count' }, t('liveNodeCount', { n: items.length })),
      h('button', {
        type: 'button',
        className: 'hv-live-icon-btn',
        title: t('liveClear'),
        'aria-label': t('liveClear'),
        disabled: items.length === 0,
        onClick: onClear,
      }, h(Icon, { name: 'trash', size: 13 })),
    ),
    props.onCollapse ? h('button', {
      type: 'button',
      className: 'hv-live-icon-btn',
      title: t('liveCollapse'),
      'aria-label': t('liveCollapse'),
      onClick: props.onCollapse,
    }, h(Icon, { name: 'chevronRight', size: 14 })) : null,
  )

  const empty = h('div', { className: 'hv-live-empty' },
    h('span', { className: 'hv-live-empty-icon' }, h(Icon, { name: 'terminal', size: 18 })),
    h('div', { className: 'hv-live-empty-title' }, t('liveEmpty')),
    h('div', { className: 'hv-live-empty-hint' }, t('liveEmptyHint')),
  )

  const feed = h('div', { className: 'hv-live-feed' },
    h('div', { className: 'hv-live-section' }, h('span', null, t('liveRecent'))),
    h('ol', { className: 'hv-live-list', 'aria-live': 'polite' }, items.map((item) => {
      if (item.kind === 'run') return h(RunRow, { key: 'run-' + item.runId, run: item })
      return h(RequestRow, { key: item.key || 'request-' + item.id, node: item })
    })),
    h('div', { className: 'hv-live-end' },
      h('span', { className: 'hv-live-end-dot' }),
      h('span', null, t('liveWaiting')),
    ),
  )

  return h('section', { className: 'hv-live' },
    header,
    h('div', { className: 'hv-live-body', ref: bodyRef, onScroll: onBodyScroll }, items.length === 0 ? empty : feed),
    h('div', { className: 'hv-live-footer' },
      h('span', { className: 'hv-live-footer-note' }, t('liveFooterNote')),
    ),
    clearError ? h('div', { className: 'hv-live-clear-error' }, clearError) : null,
  )
}
