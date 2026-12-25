import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { t } from '../i18n.js'
import { relativeTime } from '../model.js'
import { ContextBar } from './TestAsset.jsx'
import { Empty, Icon, Select, Spinner } from './ui.jsx'

const h = React.createElement

function runName(run) {
  if (!run) return ''
  if (run.targetKind === 'suite') return run.suiteName || run.flowName || run.suiteId || t('targetSuite')
  if (run.targetKind === 'case') return run.flowName || t('targetCase')
  return run.flowName || t('targetFlow')
}

function kindLabel(kind) {
  if (kind === 'suite') return t('targetSuite')
  if (kind === 'case') return t('targetCase')
  return t('targetFlow')
}

function formatMs(value) {
  const n = Number(value) || 0
  return n < 1000 ? n + ' ms' : (n / 1000).toFixed(2) + ' s'
}

function signedMs(value) {
  const n = Number(value) || 0
  if (n === 0) return '0 ms'
  return (n > 0 ? '+' : '') + formatMs(Math.abs(n))
}

function stepSkipped(step) {
  return step.skipped === true
}

function stepNotRun(step) {
  return step.notRun === true
}

function stepCancelled(step) {
  return step.cancelled === true
}

function stepQueued(step) {
  return step.queued === true
}

function stepIdle(step) {
  return stepNotRun(step) || stepCancelled(step) || stepQueued(step)
}

function stepFailed(step) {
  return step.ok === false && !stepSkipped(step) && !stepIdle(step)
}

function stepLabel(step) {
  if (step.cancelled) return t('flowRunCancelled')
  if (step.notRun) return t('stepNotRun')
  if (step.queued) return t('stepQueued')
  if (step.skipped) return t('stepSkipped')
  return step.phase || (step.ok ? 'passed' : 'failed')
}

function changeTone(change) {
  if (change === 'regressed' || change === 'still-failing') return 'hv-change-bad'
  if (change === 'fixed') return 'hv-change-good'
  if (change === 'new') return 'hv-change-new'
  return 'hv-change-flat'
}

function flakeTone(state) {
  if (state === 'flaky') return 'hv-flake-warn'
  if (state === 'failing') return 'hv-flake-bad'
  if (state === 'stable') return 'hv-flake-good'
  return 'hv-flake-soft'
}

function changeLabel(change) {
  const map = {
    'new': 'reportChangeNew',
    fixed: 'reportChangeFixed',
    'still-failing': 'reportChangeStillFailing',
    regressed: 'reportChangeRegressed',
    changed: 'reportChangeChanged',
    unchanged: 'reportChangeUnchanged',
  }
  return t(map[change] || 'reportChangeUnchanged')
}

function flakeLabel(state) {
  if (state === 'flaky') return t('reportFlakeFlaky')
  if (state === 'failing') return t('reportFlakeFailing')
  if (state === 'stable') return t('reportFlakeStable')
  return t('reportFlakeNew')
}

export function ReportsView({ app }) {
  const [runs, setRuns] = useState([])
  const [kind, setKind] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(false)
  const [reportLoading, setReportLoading] = useState(false)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    if (!app.projectId) {
      setRuns([])
      setSelectedId('')
      setReport(null)
      return () => { alive = false }
    }
    setLoading(true)
    api.runs(app.projectId, { limit: 50, targetKind: kind || undefined })
      .then((data) => {
        if (!alive) return
        const list = Array.isArray(data.runs) ? data.runs : []
        setRuns(list)
        setSelectedId((current) => (current !== '' && list.some((run) => run.id === current) ? current : (list.length > 0 ? list[0].id : '')))
      })
      .catch((err) => {
        if (!alive) return
        setRuns([])
        setError(err && err.message ? err.message : t('errorGeneric'))
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [app.projectId, kind, reloadKey, app.running])

  useEffect(() => {
    let alive = true
    if (selectedId === '') {
      setReport(null)
      return () => { alive = false }
    }
    setReportLoading(true)
    setError('')
    api.runReport(selectedId)
      .then((data) => { if (alive) setReport(data) })
      .catch((err) => { if (alive) setError(err && err.message ? err.message : t('errorGeneric')) })
      .finally(() => { if (alive) setReportLoading(false) })
    return () => { alive = false }
  }, [selectedId, reloadKey, app.running])

  if (!app.projectId) {
    return h('div', { className: 'hv-report-main' }, h(Empty, { icon: 'history', title: t('selectProject'), text: t('selectProjectHint') }))
  }

  const steps = report && Array.isArray(report.steps) ? report.steps : []
  const passed = steps.filter((step) => step.ok === true && !stepSkipped(step) && !stepIdle(step)).length
  const failed = steps.filter(stepFailed).length
  const skipped = steps.filter(stepSkipped).length
  const notRun = steps.filter(stepNotRun).length
  const cancelled = steps.filter(stepCancelled).length
  const queued = steps.filter(stepQueued).length
  const comparison = report ? report.comparison || {} : {}
  const flake = report ? report.flake || {} : {}
  const baseline = report ? report.baseline : null
  const run = report && report.run ? report.run : null

  return h(
    'div',
    { className: 'hv-report-main' },
    h(ContextBar, { summary: app.contextSummary }),
    h(
      'div',
      { className: 'hv-report-toolbar' },
      h('div', { className: 'hv-report-title' }, h(Icon, { name: 'chart', size: 16 }), t('reports')),
      h('div', { className: 'hv-report-filter' },
        h(Select, {
          value: kind,
          options: [
            { value: '', label: t('reportAllTargets') },
            { value: 'suite', label: t('targetSuite') },
            { value: 'case', label: t('targetCase') },
            { value: 'flow', label: t('targetFlow') },
          ],
          onChange: (event) => setKind(event.target.value),
        }),
        h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => setReloadKey((key) => key + 1) }, h(Icon, { name: 'refresh', size: 13 }), t('refresh')),
      ),
    ),
    error ? h('div', { className: 'hv-test-error' }, error) : null,
    h(
      'div',
      { className: 'hv-report-layout' },
      h(
        'aside',
        { className: 'hv-report-list' },
        h('div', { className: 'hv-report-list-head' }, h('span', null, t('testRuns')), h('span', { className: 'hv-count' }, String(runs.length))),
        loading
          ? h('div', { className: 'hv-report-loading' }, h(Spinner, { label: t('loading') }))
          : runs.length === 0
            ? h(Empty, { icon: 'history', title: t('noReportRuns'), text: t('reportHint') })
            : runs.map((run) => h(
              'button',
              {
                key: run.id,
                type: 'button',
                className: 'hv-report-run' + (run.id === selectedId ? ' hv-report-run-active' : ''),
                onClick: () => setSelectedId(run.id),
              },
              h('div', { className: 'hv-report-run-top' },
                h('span', { className: 'hv-report-run-name' }, runName(run)),
                h('span', { className: 'hv-report-status hv-report-status-' + String(run.status || '') }, run.status)),
              h('div', { className: 'hv-report-run-meta' },
                h('span', null, kindLabel(run.targetKind)),
                run.suiteSelection ? h('span', null, run.suiteSelection) : null,
                h('span', null, relativeTime(run.startedAt))),
              h('div', { className: 'hv-report-run-meta' }, h('span', { className: 'hv-mono' }, run.id), h('span', null, formatMs(run.ms)))),
            ),
      ),
      h(
        'section',
        { className: 'hv-report-detail' },
        reportLoading && !report
          ? h('div', { className: 'hv-report-loading' }, h(Spinner, { label: t('loading') }))
          : report === null || run === null
            ? h(Empty, { icon: 'chart', title: t('noReports'), text: t('reportHint') })
            : h(React.Fragment, null,
              h(
                'div',
                { className: 'hv-report-head' },
                h('div', null,
                  h('div', { className: 'hv-report-head-title' }, runName(run)),
                  h('div', { className: 'hv-report-head-meta' },
                    h('span', { className: 'hv-report-status hv-report-status-' + String(run.status || '') }, run.status),
                    h('span', null, kindLabel(run.targetKind)),
                    run.suiteSelection ? h('span', null, t('reportSelection') + ': ' + run.suiteSelection) : null,
                    h('span', null, relativeTime(run.startedAt)),
                    h('span', { className: 'hv-mono' }, run.id))),
                h('div', { className: 'hv-report-head-metrics' },
                  h('span', { className: 'hv-report-metric hv-report-metric-good' }, passed + ' ' + t('reportPassed')),
                  h('span', { className: 'hv-report-metric hv-report-metric-bad' }, failed + ' ' + t('reportFailed')),
                  skipped > 0 ? h('span', { className: 'hv-report-metric' }, skipped + ' ' + t('reportSkipped')) : null,
                  notRun > 0 ? h('span', { className: 'hv-report-metric' }, notRun + ' ' + t('reportNotRun')) : null,
                  cancelled > 0 ? h('span', { className: 'hv-report-metric' }, cancelled + ' ' + t('reportCancelled')) : null,
                  queued > 0 ? h('span', { className: 'hv-report-metric' }, queued + ' ' + t('reportQueued')) : null,
                  h('span', { className: 'hv-report-metric' }, formatMs(run.ms))),
              ),
              h(
                'div',
                { className: 'hv-report-compare' },
                h('div', { className: 'hv-report-compare-item' },
                  h('span', { className: 'hv-report-kicker' }, t('reportBaseline')),
                  baseline === null
                    ? h('span', { className: 'hv-report-muted' }, t('reportNoBaseline'))
                    : h('span', { className: 'hv-mono', title: baseline.runId }, baseline.status + ' · ' + formatMs(baseline.ms) + ' · ' + relativeTime(baseline.startedAt))),
                h('div', { className: 'hv-report-compare-item' },
                  h('span', { className: 'hv-report-kicker' }, t('reportNewFailures')),
                  h('span', { className: comparison.newFailures ? 'hv-report-value-bad' : '' }, String(comparison.newFailures || 0))),
                h('div', { className: 'hv-report-compare-item' },
                  h('span', { className: 'hv-report-kicker' }, t('reportFixed')),
                  h('span', { className: comparison.fixed ? 'hv-report-value-good' : '' }, String(comparison.fixed || 0))),
                h('div', { className: 'hv-report-compare-item' },
                  h('span', { className: 'hv-report-kicker' }, t('reportStillFailing')),
                  h('span', null, String(comparison.stillFailing || 0))),
                h('div', { className: 'hv-report-compare-item' },
                  h('span', { className: 'hv-report-kicker' }, t('reportDurationDelta')),
                  h('span', { className: comparison.durationDeltaMs > 0 ? 'hv-report-value-bad' : (comparison.durationDeltaMs < 0 ? 'hv-report-value-good' : '') }, signedMs(comparison.durationDeltaMs))),
                h('div', { className: 'hv-report-compare-item' },
                  h('span', { className: 'hv-report-kicker' }, t('reportFlake')),
                  h('span', { className: 'hv-flake-badge ' + flakeTone((flake.flakySteps || []).length > 0 ? 'flaky' : ((flake.failingSteps || 0) > 0 ? 'failing' : 'stable')) },
                    (flake.flakySteps || []).length > 0
                      ? t('reportFlakeCount', { n: (flake.flakySteps || []).length })
                      : ((flake.failingSteps || 0) > 0 ? t('reportFailingCount', { n: flake.failingSteps }) : t('reportNoFlake'))),
                  h('span', { className: 'hv-report-muted' }, t('reportHistoryCount', { n: flake.historyCount || 0 }))),
              ),
              h(
                'div',
                { className: 'hv-report-steps' },
                h('div', { className: 'hv-report-section-title' }, t('reportSteps'), h('span', { className: 'hv-count' }, String(steps.length))),
                steps.length === 0
                  ? h(Empty, { icon: 'layers', title: t('noTestRuns') })
                  : steps.map((step) => h(
                    'div',
                    { key: (step.stepId || '') + ':' + step.index, className: 'hv-report-step' + (stepFailed(step) ? ' hv-report-step-failed' : '') },
                    h('div', { className: 'hv-report-step-main' },
                      h('div', { className: 'hv-report-step-title' },
                        h('span', { className: 'hv-report-step-index' }, '#' + (step.index + 1)),
                        h('span', { className: 'hv-report-step-name' }, step.name || step.stepId || ''),
                        step.rowName ? h('span', { className: 'hv-row-badge' }, step.rowName) : null,
                        step.caseId ? h('span', { className: 'hv-badge hv-badge-soft hv-mono' }, step.caseId) : null),
                      h('div', { className: 'hv-report-step-meta' },
                        h('span', null, stepLabel(step)),
                        step.status ? h('span', null, String(step.status)) : null,
                        h('span', null, formatMs(step.ms)),
                        h('span', null, (step.assertions && step.assertions.total ? step.assertions.passed + '/' + step.assertions.total + ' ' + t('assertions') : '')),
                        h('span', { className: 'hv-change-badge ' + changeTone(step.baseline ? step.baseline.change : 'new') }, changeLabel(step.baseline ? step.baseline.change : 'new')),
                        h('span', { className: 'hv-flake-badge ' + flakeTone(step.flake ? step.flake.state : 'new') }, flakeLabel(step.flake ? step.flake.state : 'new')))),
                    step.error && step.error.message ? h('div', { className: 'hv-report-step-error' }, step.error.message) : null,
                    step.error && step.error.code ? h('div', { className: 'hv-report-step-error hv-mono' }, step.error.code) : null,
                    step.assertions && Array.isArray(step.assertions.results) && step.assertions.results.some((item) => item.passed !== true)
                      ? h('div', { className: 'hv-report-step-assertions' },
                        step.assertions.results.filter((item) => item.passed !== true).map((item, index) => h('div', { key: index, className: 'hv-report-step-error' },
                          (item.type || 'assertion') + ' ' + (item.op || '') + (item.error ? ' · ' + item.error : ''))))
                      : null,
                  )),
              ),
            ),
      ),
    ),
  )
}
