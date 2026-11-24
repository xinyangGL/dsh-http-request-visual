import { formatMs, relativeTime } from './model.js'
import { t } from './i18n.js'

export function runHistoryStatus(run) {
  if (!run) return ''
  if (run.status === 'passed') return t('flowRunPassed')
  if (run.status === 'failed') return t('flowRunFailed')
  if (run.status === 'cancelled') return t('flowRunCancelled')
  if (run.status === 'interrupted') return t('flowRunInterrupted')
  if (run.status === 'running') return t('runningFlow')
  if (run.status === 'cancelling') return t('runCancelling')
  return run.status || ''
}

export function runHistoryLabel(run) {
  if (!run) return ''
  return [relativeTime(run.startedAt), runHistoryStatus(run), formatMs(run.ms)].filter(Boolean).join(' · ')
}

export function buildHistoryOptions(runs, latestLabel) {
  const options = [{ value: '', label: latestLabel || t('runLatest') }]
  ;(Array.isArray(runs) ? runs : []).forEach((item) => {
    if (item && item.id) options.push({ value: item.id, label: runHistoryLabel(item) })
  })
  return options
}

export function runForHistory(activeRun, historyId, historyRun) {
  return historyId !== '' && historyId !== null && historyId !== undefined ? historyRun : activeRun
}
