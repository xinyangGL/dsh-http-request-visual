import React, { useEffect, useMemo, useRef, useState } from 'react'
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

export function GraphWorkspace({ app }) {
  const run = app.activeRun
  const runId = run && run.id ? run.id : ''
  const total = runStepTotal(run)
  const live = isRunLive(run)
  const [view, setView] = useState('steps')
  const [cursor, setCursor] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [paused, setPaused] = useState(false)
  const initialized = useRef('')
  const wasLive = useRef(false)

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
