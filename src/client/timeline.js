// Shared run timeline math. Live runs, scrubbed replays and the request-level
// canvas all read the same cursor semantics: null means "follow the live run",
// a number means "show the first N executed steps".
import { extractValues } from './run.js'

export function isRunLive(run) {
  if (!run) return false
  return run.status === 'running' || run.status === 'cancelling'
}

export function runStepTotal(run) {
  if (!run || !Array.isArray(run.steps)) return 0
  return run.steps.length
}

export function clampCursor(cursor, total) {
  const max = Math.max(0, Number(total) || 0)
  if (cursor === null || cursor === undefined || cursor === '') return null
  const value = Number(cursor)
  if (!Number.isFinite(value)) return null
  return Math.max(0, Math.min(max, Math.floor(value)))
}

export function runViewAt(run, cursor) {
  if (!run) return null
  const limit = clampCursor(cursor, runStepTotal(run))
  if (limit === null) return run
  return { ...run, steps: (Array.isArray(run.steps) ? run.steps : []).slice(0, limit) }
}

export function nextCursor(cursor, total) {
  const limit = clampCursor(cursor, total)
  if (limit === null) return null
  return Math.min(Math.max(0, Number(total) || 0), limit + 1)
}

function stepDone(step) {
  return step && step.phase !== 'queued' && step.notRun !== true && step.skipped !== true
}

function stepFailed(step) {
  if (!step) return false
  if (step.cancelled === true || step.notRun === true || step.skipped === true) return false
  if (step.phase === 'cancelled' || step.phase === 'notRun' || step.phase === 'skipped') return false
  return step.ok === false || step.phase === 'failed' || step.status === 'failed'
}

export function aggregateRunSteps(steps, total) {
  const list = (Array.isArray(steps) ? steps : []).filter(Boolean)
  if (list.length === 0) return null
  const expected = Number.isFinite(Number(total)) && Number(total) >= 0
    ? Math.max(list.length, Math.floor(Number(total)))
    : list.length
  const done = list.filter(stepDone)
  const failed = done.filter(stepFailed)
  const cancelled = list.filter((step) => step.cancelled === true || step.phase === 'cancelled')
  const skipped = list.filter((step) => step.skipped === true)
  const notRun = list.filter((step) => step.notRun === true || step.phase === 'notRun')
  const queued = list.filter((step) => step.phase === 'queued' && step.notRun !== true)
  const running = list.filter((step) => step.phase === 'delaying' || step.phase === 'sending')
  const ms = done.reduce((sum, step) => sum + (Number(step.ms) || 0), 0)
  const last = done.length > 0 ? done[done.length - 1] : list[list.length - 1]
  const entries = []
  for (const step of done) for (const entry of extractValues(step)) entries.push({ ...entry, stepIndex: step.index })
  let phase = 'passed'
  if (failed.length > 0) phase = 'failed'
  else if (cancelled.length > 0) phase = 'cancelled'
  else if (running.length > 0) phase = 'running'
  else if (queued.length > 0) phase = 'queued'
  else if (skipped.length > 0) phase = 'skipped'
  else if (done.length === 0 && notRun.length > 0) phase = 'notRun'
  const status = last && last.response && Number.isInteger(last.response.status)
    ? last.response.status
    : (last && Number.isInteger(last.status) ? last.status : 0)
  return {
    count: expected,
    executed: done.length,
    failed: failed.length,
    skipped: skipped.length,
    cancelled: cancelled.length,
    notRun: notRun.length,
    queued: queued.length,
    ms,
    phase,
    ok: failed.length === 0 && cancelled.length === 0 && running.length === 0 && queued.length === 0
      && skipped.length === 0 && notRun.length === 0 && done.length > 0,
    status,
    entries,
    extract: entries.reduce((acc, entry) => {
      acc[entry.variable] = { ok: true, value: entry.value, from: entry.from, path: entry.path, header: entry.header, regex: entry.regex }
      return acc
    }, {}),
  }
}
