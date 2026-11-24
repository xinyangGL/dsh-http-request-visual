// In-memory activity feed for the DSH right-sidebar companion panel.
// It intentionally keeps only display metadata: no request/response bodies and
// no secret values. A restart clears the feed, which is correct for a live view.

const MAX_EVENTS = 120
const listeners = new Set()
let sequence = 0
let events = []

export function publishLive(input) {
  const event = {
    v: 1,
    seq: sequence + 1,
    at: new Date().toISOString(),
    ...input,
  }
  sequence = event.seq
  events.push(event)
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS)
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      /* one broken SSE client must not stop the others */
    }
  }
  return event
}

export function subscribeLive(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function clearLive(filter = {}) {
  const projectId = typeof filter.projectId === 'string' ? filter.projectId : ''
  const sessionId = typeof filter.sessionId === 'string' ? filter.sessionId : ''
  const before = events.length
  events = events.filter((event) => {
    if (projectId !== '' && event.projectId && event.projectId !== projectId) return true
    if (sessionId !== '' && event.sessionId && event.sessionId !== sessionId) return true
    return false
  })
  return { cleared: before - events.length, remaining: events.length }
}

export function liveSnapshot(projectId) {
  const filter = typeof projectId === 'string' ? projectId : ''
  const selected = filter === ''
    ? events
    : events.filter((event) => event.projectId === filter)
  return { events: selected.slice(-80), at: new Date().toISOString() }
}
