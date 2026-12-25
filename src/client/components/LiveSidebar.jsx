import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import { clearLive, getLiveProjectId, getLiveSnapshot, otherSessionCount, restoreLive, subscribeLive, visibleLiveItems } from '../liveStore.js'
import { phaseKey, phaseTone } from '../liveStatus.js'
import { formatMs, relativeTime } from '../model.js'
import { Icon } from './ui.jsx'
import { LiveDetail } from './LiveDetail.jsx'
import { t } from '../i18n.js'

const h = React.createElement

const CONNECTION_LABEL = {
  idle: 'liveWatching',
  connecting: 'liveConnecting',
  live: 'liveConnected',
  reconnecting: 'liveReconnecting',
  polling: 'livePolling',
  offline: 'liveOffline',
}

function statusText(node) {
  if (node.kind === 'run') return t(phaseKey(node))
  if (node.status !== null && node.status !== undefined) {
    const code = String(node.status)
    if (node.expectedHttpFailure === true) return code + ' · ' + t('liveExpected')
    return phaseTone(node) === 'failed' ? code + ' · ' + t('liveFailed') : code
  }
  return t(phaseKey(node))
}

function elapsedText(node, now) {
  if (node === null || typeof node !== 'object') return ''
  if (node.ms !== null && node.ms !== undefined) return formatMs(node.ms)
  const started = Date.parse(node.startedAt || node.at)
  if (!Number.isFinite(started)) return ''
  return formatMs(Math.max(0, now - started))
}

function shortSession(sessionId) {
  const value = typeof sessionId === 'string' ? sessionId : ''
  if (value.length <= 14) return value
  return value.slice(0, 6) + '…' + value.slice(-4)
}

function shortId(value) {
  const text = typeof value === 'string' ? value : ''
  if (text.length <= 14) return text
  return text.slice(0, 8) + '…' + text.slice(-4)
}

function clockText(value) {
  const at = Date.parse(typeof value === 'string' ? value : '')
  if (!Number.isFinite(at)) return ''
  const date = new Date(at)
  const pad = (n) => String(n).padStart(2, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}

function assertionOf(node) {
  const value = node && node.assertions
  if (value === null || typeof value !== 'object') return null
  if (!Number.isFinite(value.total) || value.total <= 0) return null
  return { passed: Number.isFinite(value.passed) ? value.passed : 0, total: value.total }
}

function assertionSummary(list) {
  if (!Array.isArray(list) || list.length === 0) return null
  let passed = 0
  for (const row of list) if (row && row.passed !== false) passed += 1
  return { passed, total: list.length }
}

function errorMessage(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') return String(value.message || value.code || '')
  return String(value)
}

function historyNode(entry) {
  const request = entry && entry.request !== null && typeof entry.request === 'object' ? entry.request : {}
  const rawName = typeof request.name === 'string' ? request.name.trim() : ''
  const name = rawName !== '' && rawName !== '未命名请求'
    ? rawName
    : (String(entry.method || 'GET').toUpperCase() + ' ' + String(entry.url || '')).trim()
  return {
    kind: 'request',
    key: entry.id,
    id: entry.requestId,
    method: entry.method,
    name,
    url: entry.url,
    status: entry.status,
    ms: entry.ms,
    ok: entry.ok,
    verdict: entry.verdict,
    expectedHttpFailure: entry.expectedHttpFailure === true,
    assertions: assertionSummary(entry.assertions),
    error: errorMessage(entry.error),
    callId: entry.callId,
    historyId: entry.id,
    at: entry.createdAt,
    startedAt: entry.createdAt,
    persisted: true,
  }
}

function CopyButton(props) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)
  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])
  const onCopy = async (event) => {
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return
      await navigator.clipboard.writeText(props.value)
      setCopied(true)
      if (timerRef.current !== null) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 1200)
    } catch {
      /* clipboard access can be denied inside a sandboxed pane */
    }
  }
  return h('button', {
    type: 'button',
    className: 'hv-live-copy',
    title: copied ? t('liveCopied') : (props.label || t('liveCopyCall')),
    'aria-label': props.label || t('liveCopyCall'),
    onClick: onCopy,
  }, h(Icon, { name: copied ? 'check' : 'copy', size: 11 }))
}

function Evidence(props) {
  const node = props.node || {}
  const callId = typeof node.callId === 'string' ? node.callId : ''
  const historyId = typeof node.historyId === 'string' ? node.historyId : ''
  if (callId === '' && historyId === '' && node.persisted !== false) return null
  return h('div', { className: 'hv-live-evidence' },
    callId === '' ? null : h('span', { className: 'hv-live-ev', title: 'callId ' + callId },
      h('span', { className: 'hv-live-ev-label' }, 'call'), h('code', null, shortId(callId))),
    callId === '' ? null : h(CopyButton, { value: callId }),
    historyId === '' ? null : h('span', { className: 'hv-live-ev', title: 'historyId ' + historyId },
      h('span', { className: 'hv-live-ev-label' }, 'history'), h('code', null, shortId(historyId))),
    historyId === '' ? null : h(CopyButton, { value: historyId }),
    node.persisted === false ? h('span', { className: 'hv-live-notpersisted', title: t('liveNotPersisted') }, t('liveNotPersisted')) : null,
  )
}

function AssertionBadge(props) {
  const value = assertionOf(props.node)
  if (value === null) return null
  const bad = value.passed < value.total
  return h('span', {
    className: 'hv-live-assert' + (bad ? ' is-bad' : ''),
    title: t('liveAssertions', { passed: value.passed, total: value.total }),
  }, String(value.passed) + '/' + String(value.total))
}

function ErrorLine(props) {
  const text = typeof props.text === 'string' ? props.text : ''
  if (text === '') return null
  return h('div', { className: 'hv-live-error' + (props.className ? ' ' + props.className : '') },
    h('span', { className: 'hv-live-error-text', title: text }, text),
    h(CopyButton, { value: text, label: t('liveCopyError') }),
  )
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
      h(AssertionBadge, { node: step }),
    ),
    h(Status, { node: step }),
    h('span', { className: 'hv-live-step-meta' },
      step.ms !== null && step.ms !== undefined ? h('span', { className: 'hv-live-ms' }, formatMs(step.ms)) : null,
      step.attempts > 1 ? h('span', { className: 'hv-live-attempts', title: t('liveRetried', { n: step.attempts }) }, 'x' + String(step.attempts)) : null,
    ),
    h(ErrorLine, { text: step.error, className: 'hv-live-step-error' }),
  )
}

function RunRow(props) {
  const run = props.run
  const steps = Array.isArray(run.steps) ? run.steps : []
  const [open, setOpen] = useState(run.phase === 'running')
  const done = steps.filter((step) => step.phase === 'end' || step.phase === 'cancelled' || step.phase === 'skipped').length
  const total = run.total || steps.length
  const progress = total > 0 ? String(done) + '/' + String(total) : ''
  return h('li', { className: 'hv-live-entry is-run tone-' + phaseTone(run) },
    h('div', { className: 'hv-live-run' },
      h('div', { className: 'hv-live-run-head' },
        h('button', {
          type: 'button',
          className: 'hv-live-run-toggle',
          title: t(open ? 'liveCollapseSteps' : 'liveExpandSteps'),
          'aria-label': t(open ? 'liveCollapseSteps' : 'liveExpandSteps'),
          'aria-expanded': open,
          onClick: () => setOpen(!open),
        }, h(Icon, { name: open ? 'chevronDown' : 'chevronRight', size: 12 })),
        h('span', { className: 'hv-live-run-icon' }, h(Icon, { name: 'layers', size: 12 })),
        h('button', {
          type: 'button',
          className: 'hv-live-run-name hv-live-open',
          title: t('liveDetail'),
          onClick: props.onOpen,
        }, run.name || t('liveRun')),
        progress ? h('span', { className: 'hv-live-run-progress' }, progress) : null,
        run.startedAt ? h('span', { className: 'hv-live-clock', title: run.startedAt }, clockText(run.startedAt)) : null,
        h(Status, { node: run }),
        run.ms !== null && run.ms !== undefined ? h('span', { className: 'hv-live-ms' }, formatMs(run.ms)) : null,
      ),
      h(Evidence, { node: run }),
      h(ErrorLine, { text: run.error }),
      !open ? null : (steps.length === 0
        ? h('div', { className: 'hv-live-run-empty' }, t('liveNoSteps'))
        : h('ol', { className: 'hv-live-steps' }, steps.map((step) => h(StepRow, { key: 'step-' + String(step.index), step })))),
    ),
  )
}

function RequestRow(props) {
  const node = props.node
  const showScope = props.showScope === true
  const project = node.projectName || node.projectId
  const identity = showScope && (project || node.sessionId)
    ? h('div', { className: 'hv-live-ident', title: (project || '') + (node.sessionId ? ' · ' + node.sessionId : '') },
        project ? h('span', { className: 'hv-live-ident-project' }, project) : null,
        node.sessionId ? h('span', { className: 'hv-live-ident-session' }, shortSession(node.sessionId)) : null,
      )
    : null
  return h('li', { className: 'hv-live-entry is-request tone-' + phaseTone(node) },
    h('div', { className: 'hv-live-request' },
      h('div', { className: 'hv-live-request-top' },
        h(Method, { method: node.method }),
        h('button', {
          type: 'button',
          className: 'hv-live-name hv-live-open',
          title: t('liveDetail'),
          onClick: props.onOpen,
        }, node.name || 'HTTP'),
        h('span', { className: 'hv-live-at', title: node.startedAt || node.at || '' }, relativeTime(node.startedAt || node.at) + (clockText(node.startedAt || node.at) === '' ? '' : ' · ' + clockText(node.startedAt || node.at))),
      ),
      identity,
      h(Evidence, { node }),
      h('div', { className: 'hv-live-request-bottom' },
        node.url ? h('span', { className: 'hv-live-url', title: node.url }, node.url) : h('span', { className: 'hv-live-url hv-live-url-empty' }, '—'),
        h('span', { className: 'hv-live-meta-right' },
          h(AssertionBadge, { node }),
          h('span', { className: 'hv-live-ms' }, elapsedText(node, props.now || Date.now())),
          h(Status, { node }),
        ),
      ),
      h(ErrorLine, { text: node.error }),
    ),
  )
}

export function LiveSidebar(props) {
  const [snapshot, setSnapshot] = useState(getLiveSnapshot)
  const [clearError, setClearError] = useState('')
  const [scope, setScope] = useState('session')
  const [now, setNow] = useState(Date.now())
  const [undo, setUndo] = useState(null)
  const [tab, setTab] = useState('live')
  const [detail, setDetail] = useState(null)
  const [history, setHistory] = useState({ loading: false, error: '', entries: [], total: 0, hasMore: false, at: '' })
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyFilter, setHistoryFilter] = useState('')
  const [historyReload, setHistoryReload] = useState(0)
  const [replaying, setReplaying] = useState(false)
  const [promoting, setPromoting] = useState(false)
  const [creatingCase, setCreatingCase] = useState(false)
  const [notice, setNotice] = useState('')
  const undoTimerRef = useRef(null)
  const noticeTimerRef = useRef(null)
  const bodyRef = useRef(null)
  const stickRef = useRef(true)
  const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
  const projectId = getLiveProjectId()
  const allItems = snapshot.items || []
  const allSessions = scope === 'all'
  // A DSH session owns its right-sidebar pane, and the bridge keeps the active
  // project in the shared store. Legacy ids stay visible on purpose. The scope
  // toggle is the escape hatch for subagent sessions and cross-session evidence.
  const items = visibleLiveItems(allItems, sessionId, projectId, { allSessions })
  const others = otherSessionCount(allItems, sessionId, projectId)
  const closeDetail = useCallback(() => setDetail(null), [])

  useEffect(() => {
    const unsubscribe = subscribeLive(() => setSnapshot(getLiveSnapshot()))
    setSnapshot(getLiveSnapshot())
    return unsubscribe
  }, [])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setHistoryFilter(historyQuery.trim()), 300)
    return () => clearTimeout(timer)
  }, [historyQuery])

  useEffect(() => {
    if (tab !== 'history') return undefined
    let alive = true
    const filters = {}
    if (!allSessions && sessionId !== '') filters.sessionId = sessionId
    if (historyFilter.startsWith('c_')) filters.callId = historyFilter
    else if (historyFilter.startsWith('r_')) filters.requestId = historyFilter
    else if (historyFilter !== '') filters.q = historyFilter
    setHistory((previous) => ({ ...previous, loading: true, error: '' }))
    api.history(projectId, 100, filters).then((data) => {
      if (!alive) return
      const entries = data && Array.isArray(data.history) ? data.history : []
      setHistory({
        loading: false,
        error: '',
        entries,
        total: data && Number.isFinite(data.total) ? data.total : entries.length,
        hasMore: Boolean(data && data.hasMore),
        at: new Date().toISOString(),
      })
    }).catch((error) => {
      if (!alive) return
      setHistory((previous) => ({ ...previous, loading: false, error: error && error.message ? error.message : t('liveHistoryError') }))
    })
    return () => {
      alive = false
    }
  }, [tab, allSessions, sessionId, projectId, historyFilter, historyReload])

  useEffect(() => {
    const element = bodyRef.current
    if (element) element.scrollTop = 0
  }, [tab])

  useEffect(() => () => {
    if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current)
  }, [])

  const historyRows = history.entries

  const showNotice = (text) => {
    setNotice(text)
    if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => {
      setNotice('')
      noticeTimerRef.current = null
    }, 4000)
  }

  useEffect(() => {
    const element = bodyRef.current
    if (element && stickRef.current) element.scrollTop = element.scrollHeight
  }, [snapshot.version, items.length])
  const onBodyScroll = (event) => {
    const element = event.currentTarget
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
  }

  const runningItems = items.filter((item) => item.kind === 'request' ? item.phase === 'start' : item.phase === 'running')
  const running = runningItems.length > 0
  const activeRun = [...runningItems].reverse().find((item) => item.kind === 'run') || null
  const activeStep = activeRun === null ? null : activeRun.steps.find((step) => step.phase === 'start' || step.phase === 'queued') || null
  const activeNode = activeRun === null ? (runningItems[runningItems.length - 1] || null) : (activeStep || activeRun)
  const activeIndex = activeRun !== null && activeStep !== null ? activeRun.steps.indexOf(activeStep) : -1
  const connection = snapshot.connection || { state: 'idle' }
  const connectionState = CONNECTION_LABEL[connection.state] ? connection.state : 'idle'
  const lastEventAt = typeof snapshot.lastEventAt === 'string' ? snapshot.lastEventAt : ''
  // A run that stops emitting while the stream stays open must not look
  // healthy forever: after 15s the connection is still live, the run is not.
  const stale = running && connectionState === 'live' && lastEventAt !== '' && Number.isFinite(Date.parse(lastEventAt)) && now - Date.parse(lastEventAt) > 15000
  const connectionLabel = t(stale ? 'liveStale' : CONNECTION_LABEL[connectionState])
  const pillClass = stale || connectionState === 'offline' || connectionState === 'reconnecting' ? 'is-warn' : (connectionState === 'live' ? 'is-live' : '')

  const clearUndo = () => {
    if (undoTimerRef.current !== null) {
      clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
  }
  useEffect(() => clearUndo, [])

  const onClear = async () => {
    setClearError('')
    clearUndo()
    setUndo(null)
    const projectId = getLiveProjectId()
    const removed = clearLive(sessionId, { allSessions, projectId })
    if (removed.length === 0) return
    try {
      await api.clearLive({ projectId, sessionId: allSessions ? '' : sessionId })
      setUndo({ items: removed })
      undoTimerRef.current = setTimeout(() => {
        setUndo(null)
        undoTimerRef.current = null
      }, 8000)
    } catch {
      restoreLive(removed)
      setClearError(t('liveClearFailed'))
    }
  }

  const onUndo = async () => {
    if (undo === null) return
    setClearError('')
    try {
      await api.undoClearLive({ projectId: getLiveProjectId(), sessionId: allSessions ? '' : sessionId })
      restoreLive(undo.items)
      clearUndo()
      setUndo(null)
    } catch {
      setClearError(t('liveUndoFailed'))
    }
  }

  const onExport = async () => {
    try {
      const data = await api.evidence(projectId, allSessions ? '' : sessionId, 500)
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        showNotice(t('liveExportFailed'))
        return
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const safe = (value) => String(value || 'all').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 60)
      link.href = url
      link.download = 'api-console-evidence-' + safe(projectId) + '-' + safe(allSessions ? 'all' : sessionId) + '.json'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      const count = (data && data.counts && Number(data.counts.history) || 0) + (data && data.counts && Number(data.counts.runs) || 0)
      showNotice(t('liveExported', { n: count }))
    } catch {
      showNotice(t('liveExportFailed'))
    }
  }

  const onRefresh = () => setHistoryReload((value) => value + 1)

  const onReplay = async (entry) => {
    if (replaying) return
    setReplaying(true)
    try {
      const out = await api.replay(entry.id, { sessionId: allSessions ? '' : sessionId })
      const replayStatus = out && out.result && out.result.response ? out.result.response.status : undefined
      const status = replayStatus !== undefined && replayStatus !== null ? String(replayStatus) : '—'
      const suffix = out && out.replay && out.replay.snapshot === true ? ' · ' + t('liveReplaySnapshot') : ''
      showNotice(t('liveReplayed', { status }) + suffix)
      setDetail(null)
      onRefresh()
    } catch (error) {
      showNotice(t('liveReplayFailed') + (error && error.message ? ': ' + error.message : ''))
    } finally {
      setReplaying(false)
    }
  }

  const onPromote = async (entry) => {
    if (promoting) return
    setPromoting(true)
    try {
      const name = entry && entry.request && typeof entry.request.name === 'string' ? entry.request.name : ''
      const out = await api.promote(entry.id, name)
      const saved = out && out.request ? out.request.name : ''
      showNotice(t('livePromoted', { name: saved || name || entry.id }))
      setDetail(null)
      onRefresh()
    } catch (error) {
      showNotice(t('livePromoteFailed') + (error && error.message ? ': ' + error.message : ''))
    } finally {
      setPromoting(false)
    }
  }

  const onCreateCase = async (entry) => {
    if (creatingCase) return
    setCreatingCase(true)
    try {
      const name = entry && entry.request && typeof entry.request.name === 'string' && entry.request.name !== ''
        ? entry.request.name
        : 'Evidence ' + String(entry && entry.id ? entry.id : '')
      const out = await api.createCase({ name, requestId: entry.requestId })
      showNotice(t('liveCaseCreated', { name: out && out.case ? out.case.name : name }))
      setDetail(null)
      onRefresh()
    } catch (error) {
      showNotice(t('liveCaseFailed') + (error && error.message ? ': ' + error.message : ''))
    } finally {
      setCreatingCase(false)
    }
  }

  const switchTab = (next) => {
    setTab(next)
    setDetail(null)
    setNotice('')
  }

  const header = h('div', { className: 'hv-live-bar' },
    h('span', { className: 'hv-live-brand', title: t('liveActivity') },
      h('span', { className: 'hv-live-brand-icon' }, h(Icon, { name: 'layers', size: 12 })),
      h('span', { className: 'hv-live-tabs', role: 'tablist' },
        h('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': tab === 'live',
          className: 'hv-live-tab' + (tab === 'live' ? ' is-active' : ''),
          onClick: () => switchTab('live'),
        }, t('liveTabLive')),
        h('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': tab === 'history',
          className: 'hv-live-tab' + (tab === 'history' ? ' is-active' : ''),
          onClick: () => switchTab('history'),
        }, t('liveTabHistory')),
      ),
    ),
    h('button', {
      type: 'button',
      className: 'hv-live-scope' + (allSessions ? ' is-all' : ''),
      title: t(allSessions ? 'liveScopeAllHint' : 'liveScopeSessionHint'),
      'aria-pressed': allSessions,
      onClick: () => setScope(allSessions ? 'session' : 'all'),
    }, allSessions ? t('liveAllSessions') : t('liveThisSession')),
    tab !== 'live' ? null : h('span', {
      className: 'hv-live-live ' + pillClass,
      title: stale ? t('liveStaleHint') : t('liveConnectionHint', { state: connectionLabel }),
    },
      h('span', { className: 'hv-live-dot' }),
      connectionLabel,
    ),
    tab === 'live' && running ? h('span', { className: 'hv-live-running' }, t('liveRunning')) : null,
    h('span', { className: 'hv-live-actions' },
      h('span', { className: 'hv-live-count' },
        tab === 'live'
          ? t('liveNodeCount', { n: items.length })
          : t('liveHistoryCount', { n: history.total || history.entries.length })),
      h('button', {
        type: 'button',
        className: 'hv-live-icon-btn',
        title: t('liveExport'),
        'aria-label': t('liveExport'),
        onClick: onExport,
      }, h(Icon, { name: 'download', size: 13 })),
      tab === 'live'
        ? h('button', {
            type: 'button',
            className: 'hv-live-icon-btn',
            title: t('liveClear'),
            'aria-label': t('liveClear'),
            disabled: items.length === 0,
            onClick: onClear,
          }, h(Icon, { name: 'trash', size: 13 }))
        : h('button', {
            type: 'button',
            className: 'hv-live-icon-btn',
            title: t('liveHistoryRefresh'),
            'aria-label': t('liveHistoryRefresh'),
            disabled: history.loading,
            onClick: onRefresh,
          }, h(Icon, { name: 'refresh', size: 13 })),
    ),
    props.onCollapse ? h('button', {
      type: 'button',
      className: 'hv-live-icon-btn',
      title: t('liveCollapse'),
      'aria-label': t('liveCollapse'),
      onClick: props.onCollapse,
    }, h(Icon, { name: 'chevronRight', size: 14 })) : null,
  )

  const nowBar = tab !== 'live' || activeNode === null ? null : h('div', { className: 'hv-live-now' },
    h('span', { className: 'hv-live-now-label' }, t('liveNow')),
    activeRun !== null && activeIndex >= 0 ? h('span', { className: 'hv-live-now-step' }, '#' + String(activeIndex + 1) + '/' + String(activeRun.total || activeRun.steps.length)) : null,
    h(Method, { method: activeNode.method }),
    h('span', { className: 'hv-live-now-name', title: activeNode.name }, activeNode.name || activeNode.url || 'HTTP'),
    h('span', { className: 'hv-live-now-ms' }, elapsedText(activeNode, now)),
  )

  const empty = h('div', { className: 'hv-live-empty' },
    h('span', { className: 'hv-live-empty-icon' }, h(Icon, { name: 'terminal', size: 18 })),
    h('div', { className: 'hv-live-empty-title' }, others > 0 ? t('liveOtherEmpty') : t('liveEmpty')),
    h('div', { className: 'hv-live-empty-hint' }, others > 0 ? t('liveOtherEmptyHint', { n: others }) : t('liveEmptyHint')),
    others > 0 ? h('button', { type: 'button', className: 'hv-live-empty-action', onClick: () => setScope('all') }, t('liveSeeAll', { n: others })) : null,
    connectionState === 'offline' || connectionState === 'reconnecting'
      ? h('div', { className: 'hv-live-empty-warn' }, t('liveOfflineHint'))
      : (stale ? h('div', { className: 'hv-live-empty-warn' }, t('liveStaleHint')) : null),
  )

  const feed = h('div', { className: 'hv-live-feed' },
    h('div', { className: 'hv-live-section' }, h('span', null, t('liveRecent'))),
    h('ol', { className: 'hv-live-list' }, items.map((item) => {
      if (item.kind === 'run') {
        return h(RunRow, {
          key: 'run-' + item.runId,
          run: item,
          onOpen: () => setDetail({ type: 'live', item }),
        })
      }
      return h(RequestRow, {
        key: item.key || 'request-' + item.id,
        node: item,
        now,
        showScope: allSessions,
        onOpen: () => setDetail({ type: 'live', item }),
      })
    })),
    h('div', { className: 'hv-live-end' },
      h('span', { className: 'hv-live-end-dot' }),
      h('span', null, t('liveWaiting')),
    ),
  )

  const historyBar = tab !== 'history' ? null : h('div', { className: 'hv-live-history-bar' },
    h(Icon, { name: 'search', size: 11 }),
    h('input', {
      type: 'search',
      className: 'hv-live-history-input',
      value: historyQuery,
      placeholder: t('liveHistoryFilter'),
      'aria-label': t('liveHistoryFilter'),
      onChange: (event) => setHistoryQuery(event.target.value),
    }),
    history.loading ? h('span', { className: 'hv-live-history-state' }, t('liveHistoryLoading')) : null,
    !history.loading && history.hasMore
      ? h('span', { className: 'hv-live-history-state', title: t('liveHistoryMore', { n: historyRows.length, total: history.total }) }, t('liveHistoryMore', { n: historyRows.length, total: history.total }))
      : null,
  )

  const historyEmpty = h('div', { className: 'hv-live-empty' },
    h('span', { className: 'hv-live-empty-icon' }, h(Icon, { name: 'history', size: 18 })),
    h('div', { className: 'hv-live-empty-title' }, history.error ? t('liveHistoryError') : t('liveHistoryEmpty')),
    h('div', { className: 'hv-live-empty-hint' }, history.error || t('liveHistoryEmptyHint')),
    history.error ? h('button', { type: 'button', className: 'hv-live-empty-action', onClick: onRefresh }, t('liveHistoryRefresh')) : null,
  )

  const historyNoMatch = h('div', { className: 'hv-live-empty' },
    h('span', { className: 'hv-live-empty-icon' }, h(Icon, { name: 'search', size: 18 })),
    h('div', { className: 'hv-live-empty-title' }, t('liveHistoryNoMatch')),
    h('div', { className: 'hv-live-empty-hint' }, t('liveHistoryNoMatchHint')),
    h('button', { type: 'button', className: 'hv-live-empty-action', onClick: () => setHistoryQuery('') }, t('liveHistoryClearFilter')),
  )

  const historyFeed = h('div', { className: 'hv-live-feed' },
    h('div', { className: 'hv-live-section' }, h('span', null, t('liveHistoryRecent'))),
    history.error ? h('div', { className: 'hv-live-history-error' },
      h('span', null, history.error),
      h('button', { type: 'button', className: 'hv-live-empty-action', onClick: onRefresh }, t('liveHistoryRefresh')),
    ) : null,
    h('ol', { className: 'hv-live-list' }, historyRows.map((entry) => h(RequestRow, {
      key: entry.id,
      node: historyNode(entry),
      now,
      showScope: allSessions,
      onOpen: () => setDetail({ type: 'history', item: entry }),
    }))),
    h('div', { className: 'hv-live-end' },
      h('span', { className: 'hv-live-end-dot' }),
      h('span', null, history.hasMore ? t('liveHistoryMore', { n: historyRows.length, total: history.total }) : t('liveHistoryEnd')),
    ),
  )

  const historyBody = history.loading && history.entries.length === 0
    ? h('div', { className: 'hv-live-empty' },
        h('span', { className: 'hv-live-empty-icon' }, h(Icon, { name: 'history', size: 18 })),
        h('div', { className: 'hv-live-empty-title' }, t('liveHistoryLoading')),
      )
    : (history.entries.length === 0
        ? historyEmpty
        : (historyRows.length === 0 ? historyNoMatch : historyFeed))

  return h('section', { className: 'hv-live' },
    header,
    historyBar,
    nowBar,
    h('div', { className: 'hv-live-body', ref: bodyRef, onScroll: onBodyScroll },
      tab === 'live' ? (items.length === 0 ? empty : feed) : historyBody),
    tab !== 'live' ? null : h('div', { className: 'hv-live-sr', role: 'status', 'aria-live': 'polite' }, activeNode === null ? '' : t('liveNowAnnounce', { name: activeNode.name || activeNode.url || '' })),
    tab !== 'live' || undo === null ? null : h('div', { className: 'hv-live-undo' },
      h('span', { className: 'hv-live-undo-text' }, t('liveClearedCount', { n: undo.items.length })),
      h('button', { type: 'button', className: 'hv-live-undo-btn', onClick: onUndo }, t('liveUndo')),
    ),
    h('div', { className: 'hv-live-footer' },
      h('span', { className: 'hv-live-footer-note' }, t('liveFooterNote')),
      tab === 'live'
        ? (lastEventAt ? h('span', { className: 'hv-live-last', title: lastEventAt }, t('liveLastActivity', { at: relativeTime(lastEventAt) }) + (clockText(lastEventAt) === '' ? '' : ' · ' + clockText(lastEventAt))) : null)
        : (history.at ? h('span', { className: 'hv-live-last', title: history.at }, t('liveHistoryLoaded', { at: clockText(history.at) })) : null),
    ),
    tab !== 'live' || clearError === '' ? null : h('div', { className: 'hv-live-clear-error' }, clearError),
    notice ? h('div', { className: 'hv-live-notice', role: 'status' }, notice) : null,
    detail === null ? null : h(LiveDetail, {
      detail,
      projectId,
      onClose: closeDetail,
      onReplay: detail.type === 'history' ? () => onReplay(detail.item) : null,
      onPromote: detail.type === 'history' ? () => onPromote(detail.item) : null,
      onCreateCase: detail.type === 'history' && detail.item && typeof detail.item.requestId === 'string' && detail.item.requestId !== '' ? () => onCreateCase(detail.item) : null,
      replaying,
      promoting,
      creatingCase,
    }),
  )
}
