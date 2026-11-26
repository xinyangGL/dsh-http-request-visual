// One EventSource per page.
//
// The full page and the native right sidebar both need state/run/live events.
// Opening one stream per surface doubles the host's SSE connections and makes
// reconnect behavior inconsistent. This module owns the single connection and
// fans events out to subscribers; the last unsubscribe closes it.

import { api } from './api.js'

const EVENT_TYPES = ['state', 'runs', 'live', 'run', 'resync']
const listeners = new Map()
const statusListeners = new Set()
let source = null
let refs = 0
let retryTimer = null
let retryCount = 0
let status = { state: 'idle', at: new Date().toISOString() }

function setStatus(state) {
  if (status.state === state) return
  status = { state, at: new Date().toISOString() }
  for (const listener of statusListeners) {
    try {
      listener({ ...status })
    } catch {
      /* a status listener must not break the stream */
    }
  }
}

function parseEvent(event) {
  try {
    return JSON.parse(event.data)
  } catch {
    return null
  }
}

function dispatch(type, event) {
  const payload = parseEvent(event)
  if (payload === null) return
  const set = listeners.get(type)
  if (!set) return
  for (const listener of set) {
    try {
      listener(payload)
    } catch {
      /* one subscriber must not break the others */
    }
  }
}

function closeSource() {
  if (source === null) return
  try {
    source.close()
  } catch {
    /* already closed */
  }
  source = null
}

function scheduleReconnect() {
  if (retryTimer !== null || refs === 0) return
  const delay = Math.min(1000 * (2 ** retryCount), 10000)
  retryCount += 1
  retryTimer = setTimeout(() => {
    retryTimer = null
    ensureSource()
  }, delay)
  if (typeof retryTimer.unref === 'function') retryTimer.unref()
}

function ensureSource() {
  if (source !== null || refs === 0) return
  if (typeof EventSource === 'undefined') {
    setStatus('offline')
    return
  }
  setStatus('connecting')
  try {
    source = new EventSource(api.eventsUrl())
    for (const type of EVENT_TYPES) {
      source.addEventListener(type, (event) => dispatch(type, event))
    }
    source.onopen = () => {
      retryCount = 0
      setStatus('live')
    }
    source.onerror = () => {
      if (source === null) return
      const closed = source.readyState === 2
      if (!closed) {
        setStatus('reconnecting')
        return
      }
      closeSource()
      setStatus('offline')
      scheduleReconnect()
    }
  } catch {
    source = null
    setStatus('offline')
    scheduleReconnect()
  }
}

export function subscribeEvents(type, listener) {
  if (typeof listener !== 'function') return () => {}
  let set = listeners.get(type)
  if (!set) {
    set = new Set()
    listeners.set(type, set)
  }
  set.add(listener)
  refs += 1
  if (refs === 1) ensureSource()
  let active = true
  return () => {
    if (!active) return
    active = false
    const current = listeners.get(type)
    if (current) current.delete(listener)
    refs = Math.max(0, refs - 1)
    if (refs === 0) {
      closeSource()
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      retryCount = 0
      setStatus('idle')
    }
  }
}

export function subscribeStreamStatus(listener) {
  if (typeof listener !== 'function') return () => {}
  statusListeners.add(listener)
  try {
    listener({ ...status })
  } catch {
    /* ignore the first synchronous call of a broken listener */
  }
  return () => statusListeners.delete(listener)
}

export function getStreamStatus() {
  return { ...status }
}

export function closeEventStream() {
  refs = 0
  listeners.clear()
  closeSource()
  if (retryTimer !== null) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  retryCount = 0
  setStatus('idle')
  statusListeners.clear()
}
