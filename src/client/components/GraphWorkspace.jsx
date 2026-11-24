import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import { t } from '../i18n.js'
import { formatMs, relativeTime } from '../model.js'
import { GraphView } from './GraphView.jsx'
import { Inspector } from './Inspector.jsx'
import { RunDrawer } from './RunDrawer.jsx'
import { clampCursor, isRunLive, nextCursor, runStepTotal, runViewAt } from '../timeline.js'

const h = React.createElement

function replayInterval(total) {
  if (total > 12) return 40
  if (total > 6) return 120
  return 260
}

function runHistoryLabel(run) {
  if (!run) return ''
  const status = run.status === 'passed' ? t('flowRunPassed')
    : run.status === 'failed' ? t('flowRunFailed')
      : run.status === 'cancelled' ? t('flowRunCancelled')
        : run.status === 'interrupted' ? t('flowRunInterrupted')
          : run.status === 'running' ? t('runningFlow')
            : run.status === 'cancelling' ? t('runCancelling')
              : run.status
  return [relativeTime(run.startedAt), status, formatMs(run.ms)].filter(Boolean).join(' · ')
}

export function GraphWorkspace({ app }) {
  const activeRun = app.activeRun
  const flowId = app.flowId || ''
  const [historyId, setHistoryId] = useState('')
  const [historyRun, setHistoryRun] = useState(null)
  const [historyRuns, setHistoryRuns] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyRunLoading, setHistoryRunLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const run = historyId !== '' ? historyRun : activeRun
  const runId = run && run.id ? run.id : ''
  const total = runStepTotal(run)
  const live = historyId === '' && isRunLive(activeRun)
  const [view, setView] = useState('steps')
  const [cursor, setCursor] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [paused, setPaused] = useState(false)
  const initialized = useRef('')
  const wasLive = useRef(false)

  useEffect(() => {
    setHistoryId('')
    setHistoryRun(null)
    setHistoryError('')
    setCursor(null)
    setPlaying(false)
    setPaused(false)
  }, [flowId])

  useEffect(() => {
    let alive = true
    if (!app.projectId || flowId === '') {
      setHistoryRuns([])
      return undefined
    }
    setHistoryLoading(true)
    setHistoryError('')
    api.runs(app.projectId, { flowId, limit: 20 })
      .then((data) => {
        if (!alive) return
        setHistoryRuns(Array.isArray(data && data.runs) ? data.runs : [])
      })
      .catch((error) => {
        if (!alive) return
        setHistoryRuns([])
        setHistoryError(error && error.message ? error.message : String(error))
      })
      .finally(() => {
        if (alive) setHistoryLoading(false)
      })
    return () => { alive = false }
  }, [app.projectId, flowId, app.running])

  useEffect(() => {
    let alive = true
    if (historyId === '') {
      setHistoryRun(null)
      return undefined
    }
    setHistoryRunLoading(true)
    api.getRun(historyId)
      .then((data) => {
        if (!alive) return
        const next = data && data.run ? data.run : data
        if (!next || !next.id) throw new Error(t('runHistoryMissing'))
        setHistoryRun(next)
        setHistoryError('')
        setCursor(0)
        setPlaying(true)
        setPaused(false)
      })
      .catch((error) => {
        if (!alive) return
        setHistoryError(error && error.message ? error.message : String(error))
        setHistoryId('')
        setHistoryRun(null)
      })
      .finally(() => {
        if (alive) setHistoryRunLoading(false)
      })
    return () => { alive = false }
  }, [historyId])

  useEffect(() => {
    if (runId === '') {
      initialized.current = ''
      wasLive.current = false
      setCursor(null)
      setPlaying(false)
      setPaused(false)
      return
    }
    if (initialized.current !== runId) {
      initialized.current = runId
      wasLive.current = live
      setCursor(live ? null : 0)
      setPlaying(!live)
      setPaused(false)
      return
    }
    if (wasLive.current && !live) {
      wasLive.current = false
      setCursor(0)
      setPlaying(true)
      setPaused(false)
      return
    }
    if (!wasLive.current && live) {
      wasLive.current = true
      setCursor(null)
      setPlaying(false)
      setPaused(false)
    }
  }, [runId, live])

  useEffect(() => {
    if (!playing || runId === '' || total === 0 || live) return undefined
    const timer = setInterval(() => {
      setCursor((current) => {
        const next = nextCursor(current === null ? 0 : current, total)
        if (next !== null && next >= total) setPlaying(false)
        return next
      })
    }, replayInterval(total))
    return () => clearInterval(timer)
  }, [playing, runId, total, live])

  const effectiveCursor = useMemo(() => {
    if (live && !paused) return null
    if (cursor === null) return total
    return clampCursor(cursor, total)
  }, [live, paused, cursor, total])

  const runView = useMemo(() => runViewAt(run, effectiveCursor), [run, effectiveCursor])

  const historyOptions = useMemo(() => {
    const options = [{ value: '', label: t('runLatest') }]
    historyRuns.forEach((item) => {
      if (item && item.id) options.push({ value: item.id, label: runHistoryLabel(item) })
    })
    return options
  }, [historyRuns])

  const selectHistory = (value) => {
    const nextId = String(value || '')
    if (nextId === historyId) return
    setHistoryError('')
    setHistoryId(nextId)
    setHistoryRun(null)
    if (nextId === '') {
      const nextLive = isRunLive(activeRun)
      setCursor(nextLive ? null : 0)
      setPlaying(!nextLive)
      setPaused(false)
    } else {
      setCursor(0)
      setPlaying(false)
      setPaused(false)
    }
  }

  const pause = () => {
    const steps = run && Array.isArray(run.steps) ? run.steps : []
    const started = steps.filter((step) => step && step.queued !== true && step.phase !== 'queued').length
    setPaused(true)
    setPlaying(false)
    setCursor((current) => (current === null ? (live ? Math.min(total, started) : total) : current))
  }
  const followLive = () => {
    setPaused(false)
    setCursor(null)
    setPlaying(false)
  }
  const scrub = (value) => {
    setPaused(true)
    setPlaying(false)
    setCursor(clampCursor(value, total))
  }
  const play = () => {
    if (live && !paused) {
      pause()
      return
    }
    if (live && paused) {
      followLive()
      return
    }
    if (playing) {
      setPlaying(false)
      return
    }
    if (effectiveCursor >= total) setCursor(0)
    setPaused(false)
    setPlaying(true)
  }

  return h('div', { className: 'hv-graph-layout' },
    h('div', { className: 'hv-graph-cell hv-graph-canvas-cell' },
      h(GraphView, {
        app,
        run: runView,
        view,
        onView: setView,
        cursor: effectiveCursor,
        total,
        live,
        runs: historyOptions,
        historyId,
        onHistory: selectHistory,
        historyLoading: historyLoading || historyRunLoading,
        historyError,
      })),
    h('div', { className: 'hv-graph-cell hv-graph-inspector-cell' },
      h(Inspector, { app, run: runView })),
    h('div', { className: 'hv-graph-cell hv-graph-drawer-cell' },
      h(RunDrawer, {
        app,
        run: runView,
        allSteps: run && Array.isArray(run.steps) ? run.steps : [],
        cursor: effectiveCursor,
        total,
        live,
        paused,
        playing,
        onScrub: scrub,
        onPlay: play,
        onPause: pause,
        onLive: followLive,
      })))
}
