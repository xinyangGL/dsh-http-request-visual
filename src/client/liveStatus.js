// Visual status mapping for the live panel. Run rows use their final status,
// while request and step rows use their phase and assertion outcome.

const PHASE_LABEL = {
  queued: 'liveQueued',
  notrun: 'liveNotRun',
  skipped: 'liveSkipped',
  cancelled: 'liveCancelled',
}

export function phaseKey(node) {
  if (node && node.kind === 'run') {
    if (node.status === 'failed') return 'liveFailed'
    if (node.status === 'passed') return 'liveOk'
    if (node.status === 'cancelled' || node.status === 'interrupted') return 'liveCancelled'
    if (node.status === 'running' || node.phase === 'running') return 'liveRunning'
    if (node.phase === 'end' && node.ok === false) return 'liveFailed'
  }
  if (node && (node.phase === 'start' || node.phase === 'running')) return 'liveRunning'
  if (node && PHASE_LABEL[node.phase]) return PHASE_LABEL[node.phase]
  if (node && node.ok === false) return 'liveFailed'
  return 'liveOk'
}

export function phaseTone(node) {
  if (node && node.kind === 'run') {
    if (node.status === 'failed') return 'failed'
    if (node.status === 'passed') return 'ok'
    if (node.status === 'cancelled' || node.status === 'interrupted') return 'muted'
    if (node.status === 'running' || node.phase === 'running') return 'running'
  }
  if (node && (node.phase === 'start' || node.phase === 'running')) return 'running'
  if (node && node.phase === 'queued') return 'queued'
  if (node && (node.phase === 'notrun' || node.phase === 'skipped' || node.phase === 'cancelled')) return 'muted'
  if (node && node.expectedHttpFailure === true && node.ok !== false) return 'expected'
  if (node && node.ok === false) return 'failed'
  return 'ok'
}
