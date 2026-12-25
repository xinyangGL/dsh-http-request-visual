import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import { emptyFlow, emptyFlowStep, fromServerFlow, emptyRequest, fromServer, toServer, flowSignature, activeRunForFlow, emptyCase, fromServerCase, emptySuite, fromServerSuite, preferredProject } from './model.js'
import { t } from './i18n.js'
import { STORAGE } from './constants.js'
import { getLiveProjectId } from './liveStore.js'
import { getStreamStatus, subscribeEvents } from './eventStream.js'

export function useApp() {
  const [booting, setBooting] = useState(true)
  const [error, setError] = useState(null)
  const [store, setStore] = useState(null)
  const [revision, setRevision] = useState(0)
  const revisionRef = useRef(0)
  const [projectId, setProjectId] = useState('')
  const projectRef = useRef('')
  const [requestId, setRequestId] = useState('')
  const [draft, setDraft] = useState(() => emptyRequest(''))
  const [dirty, setDirty] = useState(false)
  const [response, setResponse] = useState(null)
  const [history, setHistory] = useState([])
  const [sending, setSending] = useState(false)
  const [mode, setMode] = useState('requests')
  const [flowId, setFlowId] = useState('')
  const [flowDraft, setFlowDraft] = useState(null)
  const [flowRuns, setFlowRuns] = useState([])
  const [activeRun, setActiveRun] = useState(null)
  const [running, setRunning] = useState(false)
  const [contextSummary, setContextSummary] = useState(null)
  const [caseId, setCaseId] = useState('')
  const [caseDraft, setCaseDraft] = useState(null)
  const [suiteId, setSuiteId] = useState('')
  const [suiteDraft, setSuiteDraft] = useState(null)
  const [testRuns, setTestRuns] = useState([])
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  const requestIdRef = useRef('')
  requestIdRef.current = requestId
  const draftCacheRef = useRef(new Map())
  const sendAbortRef = useRef(null)
  const flowIdRef = useRef('')
  flowIdRef.current = flowId
  const modeRef = useRef('requests')
  modeRef.current = mode
  const storeRef = useRef(null)
  storeRef.current = store

  const notify = useCallback((message, tone = 'info') => {
    setToast({ id: Date.now(), message, tone })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 4200)
  }, [])

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
  }, [])

  useEffect(() => {
    const onBeforeUnload = (event) => {
      if (!dirtyRef.current) return
      event.preventDefault()
      event.returnValue = ''
      return ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const applySnapshot = useCallback((nextState, nextRevision) => {
    setStore(nextState)
    setRevision(nextRevision)
    revisionRef.current = nextRevision
  }, [])

  const loadHistory = useCallback(async (pid) => {
    if (!pid) {
      setHistory([])
      return
    }
    try {
      const data = await api.history(pid, 100)
      setHistory(Array.isArray(data.history) ? data.history : [])
    } catch {
      /* history is best effort */
    }
  }, [])

  const loadFlowRuns = useCallback(async (fid) => {
    if (!fid) {
      setFlowRuns([])
      return
    }
    try {
      const data = await api.flowRuns(fid, 20)
      setFlowRuns(Array.isArray(data.runs) ? data.runs : [])
    } catch {
      /* runs are best effort */
    }
  }, [])

  const loadContext = useCallback(async (pid) => {
    if (!pid) {
      setContextSummary(null)
      return
    }
    try {
      const data = await api.context(pid)
      setContextSummary(data && data.context ? data.context : data)
    } catch {
      setContextSummary(null)
    }
  }, [])

  const loadTestRuns = useCallback(async (pid) => {
    if (!pid) {
      setTestRuns([])
      return
    }
    try {
      const data = await api.runs(pid, { limit: 50 })
      setTestRuns(Array.isArray(data.runs) ? data.runs : [])
    } catch {
      /* run history is best effort */
    }
  }, [])


  const refresh = useCallback(async () => {
    try {
      const data = await api.state(revisionRef.current)
      if (data && data.notModified === true) return
      if (data && data.state) applySnapshot(data.state, data.revision)
    } catch (err) {
      if (err && (err.status === 403 || err.status === 401)) setError(err.message || t('errorGeneric'))
    }
  }, [applySnapshot])

  useEffect(() => {
    setCaseId('')
    setCaseDraft(null)
    setSuiteId('')
    setSuiteDraft(null)
    setTestRuns([])
    if (projectId) {
      loadContext(projectId)
      loadTestRuns(projectId)
    } else {
      setContextSummary(null)
    }
  }, [projectId, loadContext, loadTestRuns])

  const handleRunEvent = useCallback((event) => {
    if (!event || !event.runId) return
    if (event.projectId && projectRef.current && event.projectId !== projectRef.current) return
    if (event.flowId && flowIdRef.current && modeRef.current === 'flows' && event.flowId !== flowIdRef.current) return
    if (event.type === 'run.start') {
      if (event.run) setActiveRun(event.run)
      setRunning(true)
      return
    }
    if (event.type === 'run.step.start' || event.type === 'run.step') {
      setActiveRun((current) => {
        const base = current && current.id === event.runId ? current : (event.run || { id: event.runId, steps: [] })
        const steps = Array.isArray(base.steps) ? base.steps.slice() : []
        if (event.step && Number.isInteger(event.step.index)) steps[event.step.index] = event.step
        return { ...base, id: event.runId, steps, variables: event.variables || base.variables || {} }
      })
      setRunning(true)
      return
    }
    if (event.type === 'run.cancel') {
      setActiveRun((current) => (current && current.id === event.runId ? { ...current, status: 'cancelling' } : current))
      return
    }
    if (event.type === 'run.end') {
      if (event.run) setActiveRun(event.run)
      setRunning(false)
      if (event.run && event.run.flowId === flowIdRef.current) loadFlowRuns(event.run.flowId)
      refresh()
      loadTestRuns(projectRef.current)
      loadContext(projectRef.current)
      if (event.run && event.run.targetKind === 'case') {
        setCaseDraft((current) => (current && current.id === event.run.flowId
          ? {
            ...current,
            lastVerifiedAt: event.run.status === 'passed' ? event.run.finishedAt : current.lastVerifiedAt,
            lastRun: { id: event.run.id, status: event.run.status, startedAt: event.run.startedAt, finishedAt: event.run.finishedAt, ms: event.run.ms },
          }
          : current))
      }
      if (event.run && event.run.targetKind === 'flow') {
        const status = event.run.status
        const passed = status === 'passed'
        const message = passed
          ? t('flowRunPassed')
          : status === 'cancelled'
            ? t('flowRunCancelled')
            : status === 'interrupted'
              ? t('flowRunInterrupted')
              : t('flowRunFailed')
        notify(message, passed ? 'info' : 'warn')
      }
      if (event.run && event.run.targetKind === 'suite') {
        setSuiteDraft((current) => (current && current.id === event.run.suiteId
          ? {
            ...current,
            lastVerifiedAt: event.run.status === 'passed' && (!event.run.suiteSelection || event.run.suiteSelection === 'all')
              ? event.run.finishedAt
              : current.lastVerifiedAt,
            lastRun: { id: event.run.id, status: event.run.status, startedAt: event.run.startedAt, finishedAt: event.run.finishedAt, ms: event.run.ms },
          }
          : current))
      }
    }
  }, [loadFlowRuns, loadTestRuns, loadContext, refresh, notify])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const cwd = await api.sessionCwd()
        const boot = await api.bootstrap(cwd, cwd !== '')
        if (!alive) return
        applySnapshot(boot.state, boot.revision)
        if (boot.ensured && boot.ensured.created && boot.ensured.project) {
          notify(t('autoProjectCreated', { name: boot.ensured.project.name }), 'info')
        }
        let stored = ''
        try {
          stored = window.localStorage.getItem(STORAGE.project) || ''
        } catch {
          stored = ''
        }
        const projects = boot.state.projects || []
        const chosen = preferredProject(projects, stored, getLiveProjectId())
        const pid = chosen ? chosen.id : ''
        projectRef.current = pid
        setProjectId(pid)
        if (pid) await loadHistory(pid)
        if (Array.isArray(boot.notices) && boot.notices.length > 0) {
          const notice = boot.notices[0]
          notify(typeof notice === 'string' ? notice : String(notice.message || notice.code || ''), 'warn')
        } else if (cwd === '' && !(boot.ensured && boot.ensured.project)) {
          // The gateway's session API is best-effort. If it failed, say so
          // instead of silently leaving the user in an unrelated space.
          notify(t('autoProjectUnavailable'), 'warn')
        }
      } catch (err) {
        if (alive) setError(err && err.message ? err.message : t('errorGeneric'))
      } finally {
        if (alive) setBooting(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [applySnapshot, loadHistory, notify])

  useEffect(() => {
    projectRef.current = projectId
    if (projectId === '') return
    try {
      window.localStorage.setItem(STORAGE.project, projectId)
    } catch {
      /* storage may be unavailable */
    }
    loadHistory(projectId)
    const snapshot = storeRef.current
    const requests = snapshot && Array.isArray(snapshot.requests)
      ? snapshot.requests.filter((item) => item.projectId === projectId)
      : []
    const firstRequest = requests[0] || null
    if (firstRequest) {
      setRequestId(firstRequest.id)
      setDraft(fromServer(firstRequest))
    } else {
      setRequestId('')
      setDraft(emptyRequest(projectId))
    }
    setDirty(false)
    setResponse(null)
    const flows = snapshot && Array.isArray(snapshot.flows)
      ? snapshot.flows.filter((item) => item.projectId === projectId)
      : []
    const firstFlow = flows[0] || null
    if (firstFlow) {
      setFlowId(firstFlow.id)
      setFlowDraft(fromServerFlow(firstFlow))
      loadFlowRuns(firstFlow.id)
    } else {
      setFlowId('')
      setFlowDraft(null)
      setFlowRuns([])
    }
    setActiveRun(null)
    setRunning(false)
  }, [projectId, loadHistory, loadFlowRuns])


  useEffect(() => {
    let alive = true
    let timer = null
    const schedule = () => {
      if (!alive) return
      const delay = getStreamStatus().state === 'live' ? 15000 : 5000
      timer = setTimeout(async () => {
        if (!alive) return
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          await Promise.resolve(refresh())
            .then(() => loadHistory(projectRef.current))
            .catch(() => {})
        }
        schedule()
      }, delay)
      if (typeof timer.unref === 'function') timer.unref()
    }
    schedule()
    const unsubscribeState = subscribeEvents('state', () => {
      Promise.resolve(refresh())
        .then(() => loadHistory(projectRef.current))
        .catch(() => {})
    })
    const unsubscribeRun = subscribeEvents('run', (payload) => {
      try {
        handleRunEvent(payload)
      } catch {
        /* ignore malformed run events */
      }
    })
    const unsubscribeResync = subscribeEvents('resync', () => {
      Promise.resolve(refresh())
        .then(() => loadHistory(projectRef.current))
        .catch(() => {})
    })
    return () => {
      alive = false
      if (timer !== null) clearTimeout(timer)
      unsubscribeState()
      unsubscribeRun()
      unsubscribeResync()
    }
  }, [refresh, loadHistory, handleRunEvent])

  useEffect(() => {
    const run = activeRun
    if (!run || (run.status !== 'running' && run.status !== 'cancelling')) return undefined
    let alive = true
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      try {
        const data = await api.activeRuns(projectRef.current)
        if (!alive) return
        const live = (data && Array.isArray(data.runs) ? data.runs : []).find((item) => item.id === run.id)
        if (live) {
          setActiveRun(live)
          setRunning(true)
          return
        }
        const out = await api.getRun(run.id)
        if (!alive) return
        const final = out && out.run ? out.run : null
        if (final && final.status !== 'running') {
          handleRunEvent({ type: 'run.end', runId: final.id, projectId: final.projectId, run: final })
        }
      } catch {
        /* keep polling; the next tick retries */
      }
    }
    const timer = setInterval(tick, 2500)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [activeRun && activeRun.id, activeRun && activeRun.status, handleRunEvent])

  useEffect(() => {
    if (!projectId) return undefined
    let alive = true
    api.activeRuns(projectId).then((data) => {
      if (!alive) return
      const runs = Array.isArray(data && data.runs) ? data.runs : []
      const run = runs.find((item) => item.flowId === flowIdRef.current) || runs[0] || null
      if (!run) return
      setActiveRun(run)
      setRunning(run.status === 'running')
      if (run.flowId) {
        const flows = storeRef.current && Array.isArray(storeRef.current.flows) ? storeRef.current.flows : []
        const flow = flows.find((item) => item.id === run.flowId)
        if (flow) {
          setFlowId(flow.id)
          setFlowDraft(fromServerFlow(flow))
          loadFlowRuns(flow.id)
        }
      }
    }).catch(() => undefined)
    return () => {
      alive = false
    }
  }, [projectId, loadFlowRuns])

  const projects = useMemo(() => (store && Array.isArray(store.projects) ? store.projects : []), [store])
  const project = useMemo(() => projects.find((item) => item.id === projectId) || null, [projects, projectId])
  const requests = useMemo(() => {
    if (!store) return []
    return (store.requests || []).filter((item) => item.projectId === projectId)
  }, [store, projectId])
  const selectedRequest = useMemo(() => requests.find((item) => item.id === requestId) || null, [requests, requestId])
  const flows = useMemo(() => {
    if (!store) return []
    return (store.flows || []).filter((item) => item.projectId === projectId)
  }, [store, projectId])
  const selectedFlow = useMemo(() => flows.find((item) => item.id === flowId) || null, [flows, flowId])
  const cases = useMemo(() => {
    if (!store) return []
    return (store.cases || []).filter((item) => item.projectId === projectId)
  }, [store, projectId])
  const selectedCase = useMemo(() => cases.find((item) => item.id === caseId) || null, [cases, caseId])
  const suites = useMemo(() => {
    if (!store) return []
    return (store.suites || []).filter((item) => item.projectId === projectId)
  }, [store, projectId])
  const selectedSuite = useMemo(() => suites.find((item) => item.id === suiteId) || null, [suites, suiteId])
  const environments = useMemo(() => {
    if (!store) return []
    return (store.environments || []).filter((item) => item.projectId === null || item.projectId === projectId)
  }, [store, projectId])
  const activeEnvironmentId = useMemo(() => {
    if (!store || !store.settings) return ''
    return (store.settings.activeEnvironmentByProject || {})[projectId] || ''
  }, [store, projectId])
  const activeEnvironment = useMemo(() => environments.find((item) => item.id === activeEnvironmentId) || null, [environments, activeEnvironmentId])
  const flowDirty = useMemo(() => {
    if (!flowDraft) return false
    if (!selectedFlow) return true
    return flowSignature(flowDraft) !== flowSignature(selectedFlow)
  }, [flowDraft, selectedFlow])

  const selectProject = useCallback((id) => {
    if (id === projectRef.current) return
    setProjectId(id)
  }, [])

  const selectRequest = useCallback((id) => {
    if (!store) return
    const found = (store.requests || []).find((item) => item.id === id)
    if (!found) return
    // Keep an unsaved draft per request instead of silently overwriting it.
    if (requestIdRef.current && dirtyRef.current) draftCacheRef.current.set(requestIdRef.current, draft)
    const cached = draftCacheRef.current.get(id)
    setMode('requests')
    setRequestId(id)
    setDraft(cached || fromServer(found))
    setDirty(cached !== undefined)
    setResponse(null)
  }, [store, draft])

  const loadFromHistory = useCallback((entry) => {
    const request = fromServer(entry.request || { projectId: entry.projectId })
    request.name = request.name || entry.method + ' ' + entry.url
    setMode('requests')
    setRequestId('')
    setDraft({ ...request, projectId: entry.projectId })
    setDirty(false)
    setResponse({
      request: entry.request || null,
      response: entry.response || null,
      assertions: entry.assertions || { passed: 0, total: 0, results: [] },
      timing: { ms: entry.ms || 0 },
      warnings: [],
      ok: entry.ok === true,
      code: entry.error ? (entry.error.code || 'http_error') : null,
      message: entry.error ? entry.error.message || '' : '',
    })
  }, [])

  const newRequest = useCallback(() => {
    setMode('requests')
    setRequestId('')
    setDraft(emptyRequest(projectRef.current))
    setDirty(true)
    setResponse(null)
  }, [])

  const updateDraft = useCallback((patch) => {
    setDraft((current) => ({ ...current, ...patch }))
    setDirty(true)
  }, [])

  const send = useCallback(async () => {
    if (!draft.url || String(draft.url).trim() === '') {
      notify(t('methodAndUrlRequired'), 'warn')
      return
    }
    setSending(true)
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    sendAbortRef.current = controller
    try {
      const payload = requestId
        ? {
            requestId,
            projectId: projectRef.current || undefined,
            cwd: project && project.path ? project.path : undefined,
            request: toServer(draft),
          }
        : { projectId: projectRef.current || undefined, cwd: project && project.path ? project.path : undefined, request: toServer(draft) }
      let out
      try {
        out = await api.send(payload, controller ? { signal: controller.signal } : {})
      } catch (sendError) {
        if (!sendError || sendError.code !== 'store_busy') throw sendError
        // The store is briefly locked by another writer; one retry rides it out.
        notify(t('storeBusyRetry'), 'warn')
        await new Promise((resolve) => setTimeout(resolve, 800))
        out = await api.send(payload, controller ? { signal: controller.signal } : {})
      }
      setResponse(out.result)
      if (out.savedRequest) {
        setRequestId(out.savedRequest.id)
        setDraft(fromServer(out.savedRequest))
        setDirty(false)
      }
      await refresh()
      await loadHistory(projectRef.current)
      if (out.result && out.result.ok === false && out.result.code) {
        notify(String(out.result.message || out.result.code), 'warn')
      }
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) notify(t('sendCancelled'), 'info')
      else notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    } finally {
      if (sendAbortRef.current === controller) sendAbortRef.current = null
      setSending(false)
    }
  }, [draft, requestId, project, refresh, loadHistory, notify])

  const cancelSend = useCallback(() => {
    if (sendAbortRef.current) sendAbortRef.current.abort()
  }, [])

  const save = useCallback(async () => {
    if (!draft.url || String(draft.url).trim() === '') {
      notify(t('methodAndUrlRequired'), 'warn')
      return null
    }
    try {
      const input = toServer(draft)
      if (requestId && selectedRequest) {
        const updated = await api.updateRequest(requestId, { ...input, baseRev: selectedRequest.rev })
        draftCacheRef.current.delete(requestId)
        setDraft(fromServer(updated.request))
        setDirty(false)
        notify(t('updated'))
        await refresh()
        return updated.request
      }
      const created = await api.createRequest({ ...input, projectId: projectRef.current })
      setRequestId(created.request.id)
      setDraft(fromServer(created.request))
      setDirty(false)
      notify(t('requestSaved'))
      await refresh()
      return created.request
    } catch (err) {
      if (err && err.code === 'duplicate_name') notify(t('duplicateName'), 'warn')
      else if (err && err.code === 'conflict') notify(t('conflict'), 'warn')
      else notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      return null
    }
  }, [draft, requestId, selectedRequest, refresh, notify])

  const removeRequest = useCallback(async (id) => {
    try {
      await api.deleteRequest(id)
      if (id === requestId) {
        setRequestId('')
        setDraft(emptyRequest(projectRef.current))
        setResponse(null)
        setDirty(false)
      }
      notify(t('deleted'))
      await refresh()
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [requestId, refresh, notify])

  const duplicateRequest = useCallback(async (id) => {
    try {
      const created = await api.duplicateRequest(id)
      notify(t('savedAs'))
      await refresh()
      setRequestId(created.request.id)
      setDraft(fromServer(created.request))
      setDirty(false)
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [refresh, notify])

  const promote = useCallback(async (historyId) => {
    const entry = history.find((item) => item.id === historyId)
    const fallback = entry ? entry.method + ' ' + entry.url : ''
    let name = fallback
    try {
      const answer = window.prompt(t('promoteName'), fallback)
      if (answer === null) return
      if (String(answer).trim() !== '') name = String(answer).trim()
    } catch {
      /* prompt unavailable */
    }
    try {
      const created = await api.promote(historyId, { name })
      notify(t('requestSaved'))
      await refresh()
      setRequestId(created.request.id)
      setDraft(fromServer(created.request))
      setDirty(false)
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [history, refresh, notify])

  const clearHistory = useCallback(async () => {
    if (!projectRef.current) return
    try {
      await api.clearHistory(projectRef.current)
      setHistory([])
      notify(t('historyCleared'))
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [notify])

  const createProject = useCallback(async (path, name) => {
    try {
      const created = await api.createProject(path, name)
      notify(t('created') + ': ' + created.project.name)
      await refresh()
      setProjectId(created.project.id)
      return created.project
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      return null
    }
  }, [refresh, notify])

  const renameProject = useCallback(async (id, name) => {
    try {
      await api.renameProject(id, name)
      await refresh()
      notify(t('updated'))
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [refresh, notify])

  const deleteProject = useCallback(async (id) => {
    try {
      await api.deleteProject(id)
      notify(t('deleted'))
      if (id === projectRef.current) {
        setProjectId('')
        setRequestId('')
        setDraft(emptyRequest(''))
        setDirty(false)
        setResponse(null)
        setHistory([])
      }
      await refresh()
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [refresh, notify])

  const createEnvironment = useCallback(async (input) => {
    try {
      const created = await api.createEnvironment(projectRef.current, input)
      await refresh()
      notify(t('created'))
      return created.environment
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      return null
    }
  }, [refresh, notify])

  const updateEnvironment = useCallback(async (id, input) => {
    try {
      await api.updateEnvironment(id, input)
      await refresh()
      notify(t('updated'))
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [refresh, notify])

  const deleteEnvironment = useCallback(async (id) => {
    try {
      await api.deleteEnvironment(id)
      await refresh()
      notify(t('deleted'))
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [refresh, notify])

  const activateEnvironment = useCallback(async (id) => {
    if (!projectRef.current) return
    try {
      if (id) await api.activateEnvironment(id, projectRef.current)
      else await api.clearActiveEnvironment(projectRef.current)
      await refresh()
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [refresh, notify])

  const selectMode = useCallback((next) => {
    const normalized = ['flows', 'history', 'cases', 'suites', 'reports', 'review'].includes(next) ? next : 'requests'
    setMode(normalized)
    if (normalized === 'cases' || normalized === 'suites' || normalized === 'reports') loadTestRuns(projectRef.current)
    if (normalized === 'flows' && mode !== 'flows') {
      const snapshot = storeRef.current
      const flows = snapshot && Array.isArray(snapshot.flows)
        ? snapshot.flows.filter((item) => item.projectId === projectRef.current)
        : []
      const target = flows.find((item) => item.id === flowId) || flows[0]
      if (target) {
        if (target.id !== flowId) {
          setFlowId(target.id)
          setFlowDraft(fromServerFlow(target))
        }
        if (!activeRunForFlow(activeRun, target.id)) setActiveRun(null)
        loadFlowRuns(target.id)
      }
    }
  }, [mode, flowId, loadFlowRuns, loadTestRuns, activeRun])


  const selectFlow = useCallback((id) => {
    if (!store) return
    const found = (store.flows || []).find((item) => item.id === id)
    if (!found) return
    setMode('flows')
    setFlowId(id)
    setFlowDraft(fromServerFlow(found))
    if (!activeRunForFlow(activeRun, id)) setActiveRun(null)
    loadFlowRuns(id)
  }, [store, loadFlowRuns, activeRun])

  const newFlow = useCallback(() => {
    setMode('flows')
    setFlowId('')
    setFlowDraft(emptyFlow(projectRef.current))
    setActiveRun(null)
    setFlowRuns([])
  }, [])

  const updateFlowDraft = useCallback((patch) => {
    setFlowDraft((current) => (current ? { ...current, ...patch } : current))
  }, [])

  const setFlowSteps = useCallback((steps) => {
    setFlowDraft((current) => (current ? { ...current, steps: Array.isArray(steps) ? steps : [] } : current))
  }, [])

  const saveFlow = useCallback(async () => {
    const current = flowDraft
    if (!current) return null
    if (projectRef.current === '') {
      notify(t('selectProjectFirst'), 'warn')
      return null
    }
    if (!current.name || String(current.name).trim() === '') {
      notify(t('flowNameRequired'), 'warn')
      return null
    }
    if (!Array.isArray(current.steps) || current.steps.length === 0) {
      notify(t('stepsEmpty'), 'warn')
      return null
    }
    const payload = {
      projectId: projectRef.current,
      name: String(current.name).trim(),
      description: current.description || '',
      stopOnFailure: current.stopOnFailure !== false,
      steps: current.steps,
      baseRev: Number.isInteger(current.rev) ? current.rev : undefined,
    }
    try {
      const out = flowId ? await api.updateFlow(flowId, payload) : await api.createFlow(payload)
      setFlowId(out.flow.id)
      setFlowDraft(fromServerFlow(out.flow))
      notify(t('flowSaved'))
      await refresh()
      await loadFlowRuns(out.flow.id)
      return out.flow
    } catch (err) {
      if (err && err.code === 'flow_rev_conflict') notify(t('flowRevConflict'), 'warn')
      else notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      await refresh()
      return null
    }
  }, [flowDraft, flowId, refresh, loadFlowRuns, notify])

  const runFlow = useCallback(async () => {
    let targetId = flowId
    if (!targetId || flowDirty) {
      const saved = await saveFlow()
      if (!saved) return null
      targetId = saved.id
    }
    setRunning(true)
    setActiveRun(null)
    try {
      const out = await api.startFlowRun(targetId, {
        variables: {},
        environment: activeEnvironmentId || undefined,
        stopOnFailure: flowDraft ? flowDraft.stopOnFailure !== false : true,
      })
      setActiveRun((current) => (current && out.run && current.id === out.run.id ? current : (out.run || null)))
      await refresh()
      await loadFlowRuns(targetId)
      return out.run || null
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      setRunning(false)
      return null
    }
  }, [flowId, flowDirty, flowDraft, activeEnvironmentId, refresh, loadFlowRuns, saveFlow, notify])

  const cancelRun = useCallback(async (runId) => {
    const id = (typeof runId === 'string' && runId) || (activeRun && activeRun.id) || ''
    if (!id) return false
    try {
      const out = await api.cancelRun(id)
      const status = out && out.status ? out.status : 'cancelling'
      setActiveRun((current) => (current && current.id === id ? { ...current, status } : current))
      notify(t('runCancelling'), 'warn')
      return true
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      return false
    }
  }, [activeRun, notify])

  const removeFlow = useCallback(async (id) => {
    try {
      await api.deleteFlow(id)
      if (id === flowId) {
        setFlowId('')
        setFlowDraft(null)
        setActiveRun(null)
        setFlowRuns([])
      }
      notify(t('flowDeleted'))
      await refresh()
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [flowId, refresh, notify])

  const loadRun = useCallback(async (runId) => {
    try {
      const data = await api.getRun(runId)
      setActiveRun(data.run || null)
      setMode('flows')
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [notify])

  const clearFlowRuns = useCallback(async () => {
    if (!flowId) return
    try {
      await api.clearFlowRuns(flowId)
      setFlowRuns([])
      setActiveRun(null)
      notify(t('historyCleared'))
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [flowId, notify])

  const persistFlowSteps = useCallback(async (nextSteps) => {
    const current = flowDraft
    if (!current) return null
    if (!flowId) {
      notify(t('saveFirst'), 'warn')
      return null
    }
    const payload = {
      projectId: projectRef.current,
      name: current.name,
      description: current.description || '',
      stopOnFailure: current.stopOnFailure !== false,
      steps: nextSteps,
      baseRev: Number.isInteger(current.rev) ? current.rev : undefined,
    }
    setFlowDraft({ ...current, steps: nextSteps })
    try {
      const out = await api.updateFlow(flowId, payload)
      setFlowDraft(fromServerFlow(out.flow))
      await refresh()
      await loadFlowRuns(flowId)
      return out.flow
    } catch (err) {
      setFlowDraft(fromServerFlow(current))
      if (err && err.code === 'flow_rev_conflict') notify(t('flowRevConflict'), 'warn')
      else notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      await refresh()
      return null
    }
  }, [flowDraft, flowId, refresh, loadFlowRuns, notify])

  const appendFlowStep = useCallback(async (requestId) => {
    if (!flowDraft) {
      notify(t('selectFlowFirst'), 'warn')
      return null
    }
    return persistFlowSteps([...(flowDraft.steps || []), emptyFlowStep(requestId)])
  }, [flowDraft, persistFlowSteps, notify])

  const patchFlowStep = useCallback(async (index, patch) => {
    if (!flowDraft) return null
    const steps = (flowDraft.steps || []).map((step, i) => (i === index ? { ...step, ...patch } : step))
    return persistFlowSteps(steps)
  }, [flowDraft, persistFlowSteps])

  const moveFlowStep = useCallback(async (index, delta) => {
    if (!flowDraft) return null
    const steps = (flowDraft.steps || []).slice()
    const target = index + delta
    if (target < 0 || target >= steps.length) return null
    const [item] = steps.splice(index, 1)
    steps.splice(target, 0, item)
    return persistFlowSteps(steps)
  }, [flowDraft, persistFlowSteps])

  const removeFlowStep = useCallback(async (index) => {
    if (!flowDraft) return null
    return persistFlowSteps((flowDraft.steps || []).filter((step, i) => i !== index))
  }, [flowDraft, persistFlowSteps])

  const selectCase = useCallback((id) => {
    if (!store) return
    const found = (store.cases || []).find((item) => item.id === id)
    if (!found) return
    setMode('cases')
    setCaseId(id)
    setCaseDraft(fromServerCase(found))
    loadTestRuns(projectRef.current)
  }, [store, loadTestRuns])

  const newCase = useCallback(() => {
    setMode('cases')
    setCaseId('')
    setCaseDraft(emptyCase(projectRef.current))
    loadTestRuns(projectRef.current)
  }, [loadTestRuns])

  const updateCaseDraft = useCallback((patch) => {
    setCaseDraft((current) => (current ? { ...current, ...patch } : current))
  }, [])

  const saveCase = useCallback(async () => {
    const current = caseDraft
    if (!current) return null
    if (projectRef.current === '') {
      notify(t('selectProjectFirst'), 'warn')
      return null
    }
    if (String(current.name || '').trim() === '') {
      notify(t('caseNameRequired'), 'warn')
      return null
    }
    if (!current.requestId) {
      notify(t('caseRequestRequired'), 'warn')
      return null
    }
    const payload = {
      projectId: projectRef.current,
      key: current.key || '',
      name: String(current.name).trim(),
      requestId: current.requestId,
      tags: Array.isArray(current.tags) ? current.tags : [],
      status: current.status || 'active',
      assertions: current.assertions || [],
      extract: current.extract || [],
      variables: current.variables || [],
      rows: current.rows || [],
      notes: current.notes || [],
      purpose: current.purpose || '',
      expectation: current.expectation || '',
      description: current.description || '',
      baseRev: Number.isInteger(current.rev) ? current.rev : undefined,
    }
    try {
      const out = caseId ? await api.updateCase(caseId, payload) : await api.createCase(payload)
      const saved = out.case
      setCaseId(saved.id)
      setCaseDraft(fromServerCase(saved))
      notify(t('caseSaved'))
      await refresh()
      await loadContext(projectRef.current)
      return saved
    } catch (err) {
      if (err && err.code === 'duplicate_key') notify(t('duplicateKey'), 'warn')
      else if (err && err.code === 'conflict') notify(t('conflict'), 'warn')
      else notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      return null
    }
  }, [caseDraft, caseId, refresh, loadContext, notify])

  const removeCase = useCallback(async (id) => {
    try {
      const out = await api.deleteCase(id)
      if (id === caseId) {
        setCaseId('')
        setCaseDraft(null)
      }
      const affected = Array.isArray(out && out.affectedSuites) ? out.affectedSuites : []
      if (affected.length > 0) {
        const names = affected.map((item) => item.name || item.id).join(t('listSeparator'))
        const count = affected.reduce((total, item) => total + (Array.isArray(item.steps) ? item.steps.filter((step) => step.disabled === true).length : 0), 0)
        notify(t('caseDeletedAffected', { suites: names, count }), 'warn')
      } else {
        notify(t('deleted'))
      }
      await refresh()
      await loadContext(projectRef.current)
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [caseId, refresh, loadContext, notify])

  const runCase = useCallback(async () => {
    const saved = await saveCase()
    if (!saved) return null
    setRunning(true)
    setActiveRun(null)
    try {
      const out = await api.runCase(saved.id, { environment: activeEnvironmentId || undefined })
      setActiveRun((current) => (current && out.run && current.id === out.run.id ? current : (out.run || null)))
      await loadTestRuns(projectRef.current)
      notify(t('caseRunning'), 'info')
      return out.run || null
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      setRunning(false)
      return null
    }
  }, [saveCase, activeEnvironmentId, loadTestRuns, notify])

  const selectSuite = useCallback((id) => {
    if (!store) return
    const found = (store.suites || []).find((item) => item.id === id)
    if (!found) return
    setMode('suites')
    setSuiteId(id)
    setSuiteDraft(fromServerSuite(found))
    loadTestRuns(projectRef.current)
  }, [store, loadTestRuns])

  const newSuite = useCallback(() => {
    setMode('suites')
    setSuiteId('')
    setSuiteDraft(emptySuite(projectRef.current))
    loadTestRuns(projectRef.current)
  }, [loadTestRuns])

  const updateSuiteDraft = useCallback((patch) => {
    setSuiteDraft((current) => (current ? { ...current, ...patch } : current))
  }, [])

  const saveSuite = useCallback(async () => {
    const current = suiteDraft
    if (!current) return null
    if (projectRef.current === '') {
      notify(t('selectProjectFirst'), 'warn')
      return null
    }
    if (String(current.name || '').trim() === '') {
      notify(t('suiteNameRequired'), 'warn')
      return null
    }
    const payload = {
      projectId: projectRef.current,
      key: current.key || '',
      name: String(current.name).trim(),
      description: current.description || '',
      tags: Array.isArray(current.tags) ? current.tags : [],
      status: current.status || 'active',
      variables: current.variables || [],
      notes: current.notes || [],
      stopOnFailure: current.stopOnFailure !== false,
      steps: current.steps || [],
      baseRev: Number.isInteger(current.rev) ? current.rev : undefined,
    }
    try {
      const out = suiteId ? await api.updateSuite(suiteId, payload) : await api.createSuite(payload)
      const saved = out.suite
      setSuiteId(saved.id)
      setSuiteDraft(fromServerSuite(saved))
      notify(t('suiteSaved'))
      await refresh()
      await loadContext(projectRef.current)
      return saved
    } catch (err) {
      if (err && err.code === 'duplicate_key') notify(t('duplicateKey'), 'warn')
      else if (err && err.code === 'conflict') notify(t('conflict'), 'warn')
      else if (err && err.code === 'case_not_found') notify(t('caseMissing'), 'warn')
      else if (err && err.code === 'request_not_found') notify(t('requestMissingHint'), 'warn')
      else notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      return null
    }
  }, [suiteDraft, suiteId, refresh, loadContext, notify])

  const removeSuite = useCallback(async (id) => {
    try {
      await api.deleteSuite(id)
      if (id === suiteId) {
        setSuiteId('')
        setSuiteDraft(null)
      }
      notify(t('deleted'))
      await refresh()
      await loadContext(projectRef.current)
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }, [suiteId, refresh, loadContext, notify])

  const runSuite = useCallback(async (options = {}) => {
    const saved = await saveSuite()
    if (!saved) return null
    if (!Array.isArray(saved.steps) || saved.steps.length === 0) {
      notify(t('suiteEmpty'), 'warn')
      return null
    }
    setRunning(true)
    setActiveRun(null)
    try {
      const out = await api.runSuite(saved.id, {
        environment: activeEnvironmentId || undefined,
        stopOnFailure: suiteDraft ? suiteDraft.stopOnFailure !== false : true,
        select: options.select || undefined,
        tag: options.tag || undefined,
        caseId: options.caseId || options.case || undefined,
      })
      setActiveRun((current) => (current && out.run && current.id === out.run.id ? current : (out.run || null)))
      await loadTestRuns(projectRef.current)
      notify(t('suiteRunning'), 'info')
      return out.run || null
    } catch (err) {
      notify(err && err.message ? err.message : t('errorGeneric'), 'error')
      setRunning(false)
      return null
    }
  }, [saveSuite, suiteDraft, activeEnvironmentId, loadTestRuns, notify])

  return {
    booting,
    error,
    store,
    revision,
    projects,
    project,
    projectId,
    requests,
    requestId,
    selectedRequest,
    draft,
    dirty,
    response,
    history,
    sending,
    toast,
    environments,
    activeEnvironmentId,
    activeEnvironment,
    mode,
    flows,
    flowId,
    selectedFlow,
    flowDraft,
    flowRuns,
    cases,
    caseId,
    selectedCase,
    caseDraft,
    suites,
    suiteId,
    selectedSuite,
    suiteDraft,
    testRuns,
    contextSummary,
    activeRun,
    running,
    flowDirty,
    actions: {
      notify,
      refresh,
      selectProject,
      selectRequest,
      loadFromHistory,
      newRequest,
      updateDraft,
      send,
      cancelSend,
      save,
      removeRequest,
      duplicateRequest,
      promote,
      clearHistory,
      createProject,
      renameProject,
      deleteProject,
      createEnvironment,
      updateEnvironment,
      deleteEnvironment,
      activateEnvironment,
      selectMode,
      selectFlow,
      newFlow,
      updateFlowDraft,
      setFlowSteps,
      saveFlow,
      runFlow,
      cancelRun,
      removeFlow,
      selectCase,
      newCase,
      updateCaseDraft,
      saveCase,
      removeCase,
      runCase,
      selectSuite,
      newSuite,
      updateSuiteDraft,
      saveSuite,
      removeSuite,
      runSuite,
      loadContext,
      loadTestRuns,
      loadRun,
      clearFlowRuns,
      appendFlowStep,
      patchFlowStep,
      moveFlowStep,
      removeFlowStep,
    },
  }
}
