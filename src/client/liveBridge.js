// Client bridge between the host live feed and DSH's native right sidebar.
// The bridge is deliberately independent from the React page: it can open the
// companion tab before the plugin main panel is ever visited.

import { api } from './api.js'
import { ingestLive } from './liveStore.js'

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

export function startLiveBridge(injected, kind) {
  const right = injected && (injected.sidebarRight || (typeof injected.get === 'function' ? injected.get('sidebarRight') : null))
  if (!right || typeof right.openTab !== 'function') return () => {}
  let closed = false
  let source = null
  let projectId = ''
  let unsubscribeMounted = null
  let retryTimer = null
  let retryCount = 0
  let lastFocusAt = 0
  const agentRuns = new Set()

  function mountedId() {
    const mounted = right.mounted
    if (!mounted || typeof mounted.getSnapshot !== 'function') return null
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

  function clearRetry() {
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  function scheduleRetry() {
    if (closed || retryTimer !== null || retryCount >= 10) return
    retryCount += 1
    retryTimer = setTimeout(() => {
      retryTimer = null
      open()
    }, 400)
  }

  function open() {
    if (closed) return
    if (!canOpen()) {
      if (unsubscribeMounted !== null) return
      const mounted = right.mounted
      if (!mounted || typeof mounted.subscribe !== 'function') return
      try {
        unsubscribeMounted = mounted.subscribe(() => {
          if (closed) return
          if (canOpen()) {
            clearMounted()
            open()
          }
        })
      } catch {
        unsubscribeMounted = null
      }
      return
    }
    try {
      const params = projectId === '' ? {} : { projectId }
      right.openTab(kind, { params, revealIfOpened: true })
      lastFocusAt = Date.now()
      retryCount = 0
      clearRetry()
    } catch {
      // The observable can report a session before its pane surface is
      // mounted, especially on a fresh page load. Retry briefly instead of
      // dropping the first agent call.
      scheduleRetry()
    }
  }

  function reveal(payload, force) {
    if (payload && typeof payload.projectId === 'string' && payload.projectId !== '') projectId = payload.projectId
    ingestLive(payload)
    // A burst of step events must not steal focus again from the user.
    if (force || Date.now() - lastFocusAt > 1200) open()
  }

  function onLive(payload) {
    if (closed || payload === null || typeof payload !== 'object') return
    if (Array.isArray(payload.events) && payload.events.length === 0) return
    reveal(payload, false)
  }

  function onRun(event) {
    if (closed || event === null || typeof event !== 'object') return
    const runId = typeof event.runId === 'string' ? event.runId : ''
    if (event.type === 'run.start') {
      if (runSource(event) !== 'agent' || runId === '') return
      agentRuns.add(runId)
      reveal(event, true)
      return
    }
    if (runId === '' || !agentRuns.has(runId)) return
    reveal(event, false)
    if (event.type === 'run.end') agentRuns.delete(runId)
  }

  if (typeof EventSource !== 'undefined') {
    try {
      source = new EventSource(api.eventsUrl())
      source.addEventListener('live', (event) => onLive(parseEvent(event)))
      source.addEventListener('run', (event) => onRun(parseEvent(event)))
    } catch {
      source = null
    }
  }

  // The SSE stream only carries new events; pull the small recent snapshot so a
  // page reload can still show an agent call that started moments ago.
  try {
    api.live().then((data) => {
      if (closed || !data || !Array.isArray(data.events) || data.events.length === 0) return
      reveal({ events: data.events }, true)
    }).catch(() => {})
  } catch {
    /* the host may be an older build without /live */
  }

  return () => {
    if (closed) return
    closed = true
    clearRetry()
    clearMounted()
    if (source !== null) {
      try {
        source.close()
      } catch {
        /* already closed */
      }
      source = null
    }
  }
}
