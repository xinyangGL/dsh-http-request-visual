// Client bridge between the host live feed and DSH's native right sidebar.
// The bridge is deliberately independent from the React page: it can open the
// companion tab before the plugin main panel is ever visited.

import { api } from './api.js'
import { getStreamStatus, subscribeEvents, subscribeStreamStatus } from './eventStream.js'
import { ingestLive, setLiveConnection, setLiveProject } from './liveStore.js'

// The full page owns a topbar entry, while the bridge owns the actual DSH
// sidebar handle. This module-level registry lets the page open the pane even
// when the sidebar tab itself has never been mounted.
const panelListeners = new Set()
let panelOpener = null

function notifyPanel() {
  for (const listener of panelListeners) {
    try {
      listener()
    } catch {
      /* a stale page listener must not break the bridge */
    }
  }
}

export function isLivePanelAvailable() {
  return panelOpener !== null
}

export function subscribeLivePanel(listener) {
  panelListeners.add(listener)
  try {
    listener()
  } catch {
    /* ignore the first synchronous call of a broken listener */
  }
  return () => panelListeners.delete(listener)
}

export function openLivePanel(projectId = '') {
  if (panelOpener === null) return false
  try {
    panelOpener(typeof projectId === 'string' ? projectId : '')
    return true
  } catch {
    return false
  }
}

function registerLivePanel(opener) {
  panelOpener = opener
  notifyPanel()
  return () => {
    if (panelOpener !== opener) return
    panelOpener = null
    notifyPanel()
  }
}

function parseEvent(event) {
  try {
    return JSON.parse(event.data)
  } catch {
    return null
  }
}

function runSource(event) {
  return event && event.run && typeof event.run === 'object' ? event.run.source : ''
}

function isStartEvent(event) {
  if (event === null || typeof event !== 'object') return false
  if (event.kind === 'request' && event.phase === 'start') return true
  return event.type === 'run.start' && runSource(event) === 'agent'
}

function eventSession(event) {
  if (event === null || typeof event !== 'object') return ''
  if (event.type === 'run.start') {
    return (event.run && event.run.sessionId) || event.sessionId || ''
  }
  return event.sessionId || ''
}

export function startLiveBridge(injected, kind) {
  const right = injected && (injected.sidebarRight || (typeof injected.get === 'function' ? injected.get('sidebarRight') : null))
  if (!right || typeof right.openTab !== 'function') return () => {}
  let closed = false
  let pollTimer = null
  let pollDelayTimer = null
  let projectId = ''
  let unsubscribeMounted = null
  let retryTimer = null
  let retryCount = 0
  let pendingOpen = false
  const agentRuns = new Set()
  const runSessions = new Map()
  // Auto-focus is a first-call affordance, not a notification for every call.
  // Remember the session we already revealed so later requests and runs update
  // the feed without stealing focus again.
  let autoOpenedSession = null

  function mountedId() {
    const mounted = right.mounted
    if (!mounted || typeof mounted.getSnapshot !== 'function') return ''
    try {
      const value = mounted.getSnapshot()
      return typeof value === 'string' && value !== '' ? value : ''
    } catch {
      return ''
    }
  }

  function canOpen() {
    if (!right.mounted || typeof right.mounted.getSnapshot !== 'function') return true
    return mountedId() !== ''
  }

  function clearMounted() {
    if (unsubscribeMounted === null) return
    try {
      unsubscribeMounted()
    } catch {
      /* already gone */
    }
    unsubscribeMounted = null
  }

  function watchMounted() {
    if (unsubscribeMounted !== null) return
    if (!right.mounted || typeof right.mounted.subscribe !== 'function') return
    try {
      unsubscribeMounted = right.mounted.subscribe(() => {
        if (closed || !pendingOpen || !canOpen()) return
        clearMounted()
        open()
      })
    } catch {
      unsubscribeMounted = null
    }
  }

  function clearRetry() {
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  function scheduleRetry() {
    if (closed || !pendingOpen || retryTimer !== null || retryCount >= 10) return
    retryCount += 1
    retryTimer = setTimeout(() => {
      retryTimer = null
      open()
    }, 400)
  }

  function open() {
    if (closed || !pendingOpen) return
    if (!canOpen()) {
      watchMounted()
      scheduleRetry()
      return
    }
    try {
      const params = projectId === '' ? {} : { projectId }
      right.openTab(kind, { params, revealIfOpened: true })
      pendingOpen = false
      retryCount = 0
      clearRetry()
      clearMounted()
    } catch {
      // The observable can report a session before its pane surface is
      // mounted, especially on a fresh page load. Retry briefly instead of
      // dropping the first agent call.
      scheduleRetry()
    }
  }

  function focus() {
    pendingOpen = true
    retryCount = 0
    open()
  }

  // Called by the page topbar and by a future shortcut. The bridge still owns
  // retries and mounted-session checks, so this is safe before React mounts.
  const unregisterPanel = registerLivePanel((nextProject) => {
    if (typeof nextProject === 'string' && nextProject !== '') {
      projectId = nextProject
      setLiveProject(nextProject)
    }
    autoOpenedSession = mountedId() || autoOpenedSession
    pendingOpen = true
    retryCount = 0
    open()
  })

  function sessionMatches(event) {
    const active = mountedId()
    if (active === '') return true
    const session = eventSession(event)
    return session === '' || session === active
  }

  function noteScope(event) {
    if (!sessionMatches(event)) return
    const runProject = event && event.run && typeof event.run.projectId === 'string' ? event.run.projectId : ''
    const next = (event && typeof event.projectId === 'string' && event.projectId !== '') ? event.projectId : runProject
    if (next !== '') {
      projectId = next
      setLiveProject(next)
    }
  }

  function handleStart(event) {
    if (!isStartEvent(event) || !sessionMatches(event)) return
    noteScope(event)
    const session = eventSession(event) || mountedId() || 'unknown'
    if (autoOpenedSession === session) return
    autoOpenedSession = session
    focus()
  }

  function onLive(payload) {
    if (closed || payload === null || typeof payload !== 'object') return
    if (Array.isArray(payload.events)) {
      if (payload.events.length === 0) return
      for (const event of payload.events) ingestLive(event)
      const start = payload.events.find((event) => isStartEvent(event) && sessionMatches(event))
      if (start) handleStart(start)
      return
    }
    ingestLive(payload)
    handleStart(payload)
  }

  function fetchLiveSnapshot() {
    try {
      return api.live(projectId).then((data) => {
        if (closed) return
        if (getStreamStatus().state !== 'live') setLiveConnection('polling')
        if (data && Array.isArray(data.events) && data.events.length > 0) onLive({ events: data.events })
      }).catch(() => {
        if (!closed && getStreamStatus().state !== 'live') setLiveConnection('offline')
      })
    } catch {
      if (!closed && getStreamStatus().state !== 'live') setLiveConnection('offline')
      return Promise.resolve()
    }
  }

  function stopPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (pollDelayTimer !== null) {
      clearTimeout(pollDelayTimer)
      pollDelayTimer = null
    }
  }

  function startPolling() {
    if (closed || pollTimer !== null) return
    setLiveConnection('polling')
    fetchLiveSnapshot()
    pollTimer = setInterval(() => { fetchLiveSnapshot() }, 3000)
  }

  function onRun(event) {
    if (closed || event === null || typeof event !== 'object') return
    const runId = typeof event.runId === 'string' ? event.runId : ''
    if (event.type === 'run.start') {
      if (runSource(event) !== 'agent' || runId === '') return
      agentRuns.add(runId)
      runSessions.set(runId, eventSession(event))
      ingestLive(event)
      handleStart(event)
      return
    }
    if (runId === '' || !agentRuns.has(runId)) return
    ingestLive(event)
    if (event.type === 'run.end') {
      agentRuns.delete(runId)
      runSessions.delete(runId)
    }
  }

  function onStatus(next) {
    if (closed) return
    if (next.state === 'live') {
      setLiveConnection('live')
      stopPolling()
      // Reconnected after a drop: fill the gap with the tiny host snapshot.
      fetchLiveSnapshot()
      return
    }
    if (next.state === 'offline') {
      setLiveConnection('offline')
      startPolling()
      return
    }
    if (next.state === 'reconnecting') {
      setLiveConnection('reconnecting')
      if (pollDelayTimer === null) {
        pollDelayTimer = setTimeout(() => {
          pollDelayTimer = null
          if (!closed && getStreamStatus().state !== 'live') startPolling()
        }, 5000)
        if (typeof pollDelayTimer.unref === 'function') pollDelayTimer.unref()
      }
      return
    }
    setLiveConnection(next.state)
  }

  const unsubscribeLive = subscribeEvents('live', onLive)
  const unsubscribeRun = subscribeEvents('run', onRun)
  // A reconnect or a gap in the event log is repaired by pulling the bounded
  // live snapshot instead of replaying every frame into the activity store.
  const unsubscribeResync = subscribeEvents('resync', () => fetchLiveSnapshot())
  const unsubscribeStatus = subscribeStreamStatus(onStatus)

  // The SSE stream only carries new events; pull the small recent snapshot so a
  // page reload can still show an agent call that started moments ago.
  fetchLiveSnapshot()

  return () => {
    if (closed) return
    closed = true
    pendingOpen = false
    clearRetry()
    clearMounted()
    stopPolling()
    unsubscribeLive()
    unsubscribeRun()
    unsubscribeResync()
    unsubscribeStatus()
    unregisterPanel()
  }
}
