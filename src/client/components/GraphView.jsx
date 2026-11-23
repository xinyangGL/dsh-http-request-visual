import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react'
import { t } from '../i18n.js'
import { buildGraph } from '../graph/model.js'
import { layoutGraph } from '../graph/layout.js'
import { formatMs } from '../model.js'
import { extractEntries } from '../run.js'
import { Empty, Icon, MethodBadge, Select, StatusBadge } from './ui.jsx'

const h = React.createElement

function RequestNode({ data, selected }) {
  const request = data.request
  const run = data.runStep
  const failed = run && run.ok === false && run.skipped !== true && run.cancelled !== true && run.notRun !== true
  const skipped = run && (run.skipped === true || run.cancelled === true || run.notRun === true)
  const live = run && (run.queued === true || run.phase === 'queued' || run.phase === 'sending' || run.phase === 'delaying')
  const classes = [
    'hv-node',
    selected ? 'hv-node-selected' : '',
    data.orphan ? 'hv-node-orphan' : '',
    failed ? 'hv-node-fail' : '',
    skipped ? 'hv-node-skip' : '',
    live ? 'hv-node-run' : '',
  ].filter(Boolean).join(' ')
  const status = run && run.response && run.response.status ? run.response.status : (run && run.status ? run.status : null)
  return h(
    'div',
    { className: classes, title: request ? request.url : '' },
    h(Handle, { type: 'target', position: Position.Left, className: 'hv-node-handle' }),
    h(
      'div',
      { className: 'hv-node-head' },
      request ? h(MethodBadge, { method: request.method }) : h('span', { className: 'hv-badge hv-badge-soft' }, t('ghostNode')),
      data.stepIndex > 0 ? h('span', { className: 'hv-node-step' }, '#' + data.stepIndex) : null,
      data.duplicates ? h('span', { className: 'hv-node-dup', title: t('duplicateStep') }, '×' + (data.duplicates + 1)) : null,
      data.orphan ? h('span', { className: 'hv-node-flag' }, t('graphUnplanned')) : null,
      status ? h(StatusBadge, { status }) : null,
    ),
    h('div', { className: 'hv-node-name' }, request ? request.name : (data.step && data.step.name) || t('requestNotFound')),
    h('div', { className: 'hv-node-url' }, request ? request.url : t('requestMissingHint')),
    h(
      'div',
      { className: 'hv-node-foot' },
      run
        ? h('span', { className: live ? 'hv-node-run-live' : (run.ok === false ? 'hv-node-run-bad' : 'hv-node-run-ok') },
          run.queued === true || run.phase === 'queued'
            ? t('stepQueued')
            : (run.phase === 'sending' || run.phase === 'delaying'
              ? t('stepRunning')
              : (run.cancelled === true ? t('stepCancelled') : (run.notRun === true ? t('stepNotRun') : (skipped ? t('stepSkipped') : formatMs(run.ms))))))
        : h('span', null, data.flowName || ''),
      extractEntries(run).length > 0
        ? h('span', { className: 'hv-node-vars' }, extractEntries(run).map((item) => item.variable).join(', '))
        : null,
    ),
    h(Handle, { type: 'source', position: Position.Right, className: 'hv-node-handle' }),
  )
}

const nodeTypes = { request: RequestNode }

function GraphCanvas({ app }) {
  const flow = app.flowDraft || app.selectedFlow
  const [replay, setReplay] = useState({ runId: '', limit: 0 })
  const [replayNonce, setReplayNonce] = useState(0)
  const runId = app.activeRun && app.activeRun.id ? app.activeRun.id : ''
  const runSteps = app.activeRun && Array.isArray(app.activeRun.steps) ? app.activeRun.steps : []
  const runTotal = runSteps.length
  const liveRun = Boolean(app.activeRun && (app.activeRun.status === 'running' || app.activeRun.status === 'cancelling'))
  const replayLimit = liveRun || runId === '' ? null : (replay.runId === runId ? replay.limit : 0)
  const replaying = !liveRun && replayLimit !== null && replayLimit < runTotal

  useEffect(() => {
    if (liveRun || runId === '' || runTotal === 0) return undefined
    setReplay({ runId, limit: 0 })
    let current = 0
    const interval = runTotal > 12 ? 40 : runTotal > 6 ? 120 : 260
    const timer = setInterval(() => {
      current += 1
      setReplay({ runId, limit: current })
      if (current >= runTotal) clearInterval(timer)
    }, interval)
    return () => clearInterval(timer)
  }, [liveRun, runId, runTotal, replayNonce])

  const runView = useMemo(() => {
    if (!app.activeRun) return null
    if (liveRun || replayLimit === null) return app.activeRun
    return { ...app.activeRun, steps: runSteps.slice(0, replayLimit) }
  }, [app.activeRun, liveRun, replayLimit, runSteps])

  const computed = useMemo(() => {
    const built = buildGraph({
      requests: app.requests,
      flow,
      graph: app.graphMeta,
      activeRun: runView,
      selectedRequestId: app.graphRequestId,
      selectedStepId: app.graphStepId,
    })
    return { ...built, nodes: layoutGraph(built.nodes, built.edges, app.graphLayout) }
  }, [app.requests, flow, app.graphMeta, runView, app.graphRequestId, app.graphStepId, app.graphLayout])
  const [nodes, setNodes, onNodesChange] = useNodesState(computed.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(computed.edges)
  const { fitView } = useReactFlow()

  useEffect(() => {
    setNodes(computed.nodes)
    setEdges(computed.edges)
  }, [computed, setNodes, setEdges])

  useEffect(() => {
    const focusId = app.graphStepId || app.graphRequestId
    if (app.graphFocusToken > 0 && focusId) {
      try {
        fitView({ nodes: [{ id: focusId }], duration: 280, padding: 2, maxZoom: 1.25 })
      } catch {
        /* node may not exist yet */
      }
    }
  }, [app.graphFocusToken, app.graphRequestId, app.graphStepId, fitView])

  const onNodeClick = useCallback((event, node) => {
    const requestId = node.data && node.data.requestId ? node.data.requestId : node.id
    const stepId = node.data && node.data.orphan ? '' : node.id
    app.actions.selectGraphRequest(requestId, stepId)
  }, [app.actions])

  const onNodeDragStop = useCallback((event, node) => {
    if (!node || String(node.id).startsWith('step_')) return
    app.actions.saveGraphLayout({ [node.id]: { x: Math.round(node.position.x), y: Math.round(node.position.y) } })
  }, [app.actions])

  const onDrop = useCallback((event) => {
    event.preventDefault()
    const requestId = event.dataTransfer.getData('application/x-hv-request') || event.dataTransfer.getData('text/plain')
    if (!requestId) return
    app.actions.appendFlowStep(requestId)
  }, [app.actions])

  const onDragOver = useCallback((event) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }, [])

  const onConnect = useCallback((connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return
    if (String(connection.source).startsWith('step_') || String(connection.target).startsWith('step_')) return
    app.actions.addGraphAnnotation({ from: connection.source, to: connection.target, label: t('manualEdge'), note: '' })
  }, [app.actions])

  const onEdgeDoubleClick = useCallback((event, edge) => {
    const kind = edge.data ? edge.data.kind : 'sequence'
    if (kind === 'manual') {
      if (window.confirm(t('deleteAnnotationConfirm'))) app.actions.deleteGraphAnnotation(edge.data.annotation.id)
      return
    }
    if (window.confirm(t('muteEdgeConfirm'))) app.actions.addGraphMute(edge.id)
  }, [app.actions])

  const flowOptions = [{ value: '', label: t('graphAllRequests') }].concat(
    (app.flows || []).map((item) => ({ value: item.id, label: item.name + ' (' + t('stepCount', { n: item.steps.length }) + ')' })),
  )

  if (app.requests.length === 0) {
    return h('div', { className: 'hv-graph-wrap hv-graph-empty' },
      h(Empty, { icon: 'layers', title: t('noRequests'), text: t('graphEmptyHint') }))
  }

  return h(
    'div',
    { className: 'hv-graph-wrap' },
    h(ReactFlow, {
      nodes,
      edges,
      nodeTypes,
      onNodesChange,
      onEdgesChange,
      onNodeClick,
      onNodeDragStop,
      onConnect,
      onEdgeDoubleClick,
      onDrop,
      onDragOver,
      fitView: true,
      fitViewOptions: { padding: 0.2 },
      minZoom: 0.2,
      maxZoom: 1.8,
      nodesConnectable: true,
      elementsSelectable: true,
      onlyRenderVisibleElements: nodes.length > 300,
      defaultEdgeOptions: {
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
        style: { strokeWidth: 1.5 },
      },
      proOptions: { hideAttribution: true },
      className: 'hv-graph-canvas',
    },
      h(Background, { variant: 'dots', gap: 18, size: 1 }),
      h(Controls, { showInteractive: false }),
      h(MiniMap, {
        pannable: true,
        zoomable: true,
        nodeColor: (node) => (node.data && node.data.orphan ? '#c7ced9' : '#8aa4d8'),
        maskColor: 'rgba(240, 244, 250, 0.7)',
      }),
      h(Panel, { position: 'top-left', className: 'hv-graph-toolbar' },
        h('div', { className: 'hv-graph-toolbar-row' },
          h(Select, {
            className: 'hv-graph-flow-select',
            value: app.flowId || '',
            options: flowOptions,
            onChange: (event) => app.actions.selectGraphFlow(event.target.value),
          }),
          h('button', {
            type: 'button',
            className: 'hv-primary-btn hv-graph-run',
            disabled: !app.flowId || app.running,
            onClick: () => app.actions.runFlow(),
          }, h(Icon, { name: app.running ? 'clock' : 'play', size: 13 }), app.running ? t('runningFlow') : t('runFlow')),
          app.activeRun && runTotal > 0 && !liveRun ? h('button', {
            type: 'button',
            className: 'hv-ghost-btn',
            onClick: () => setReplayNonce((value) => value + 1),
          }, h(Icon, { name: 'play', size: 13 }), t('replay')) : null,
          app.flowId ? h('button', {
            type: 'button',
            className: 'hv-ghost-btn',
            onClick: () => app.actions.selectFlow(app.flowId),
          }, h(Icon, { name: 'layers', size: 13 }), t('openFlow')) : null,
          app.graphMeta && Array.isArray(app.graphMeta.mutes) && app.graphMeta.mutes.length > 0
            ? h('button', {
              type: 'button',
              className: 'hv-ghost-btn',
              onClick: () => app.actions.restoreGraphMutes(),
            }, h(Icon, { name: 'history', size: 13 }), t('restoreMuted', { n: app.graphMeta.mutes.length }))
            : null,
        ),
        h('div', { className: 'hv-graph-toolbar-row hv-graph-meta' },
          h('span', { className: 'hv-graph-stat' }, t('graphRequests', { n: app.requests.length })),
          h('span', { className: 'hv-graph-stat' }, t('graphSteps', { n: computed.stepCount })),
          h('span', { className: 'hv-graph-stat' }, t('graphUnplannedCount', { n: computed.orphanCount })),
          replaying ? h('span', { className: 'hv-graph-stat hv-graph-replay' }, t('replayProgress', { done: replayLimit, total: runTotal })) : null,
        ),
        h('div', { className: 'hv-graph-legend' },
          h('span', { className: 'hv-legend-item' }, h('i', { className: 'hv-legend-line hv-legend-seq' }), t('sequenceEdge')),
          h('span', { className: 'hv-legend-item' }, h('i', { className: 'hv-legend-line hv-legend-var' }), t('variableEdge')),
          h('span', { className: 'hv-legend-item' }, h('i', { className: 'hv-legend-line hv-legend-manual' }), t('manualEdgeLegend')),
        ),
        h('div', { className: 'hv-graph-hint' }, t('graphDragHint')),
      ),
    ),
    h('div', { className: 'hv-graph-legend-note' }, t('graphNotExecution')),
  )
}

export function GraphView({ app }) {
  return h(ReactFlowProvider, null, h(GraphCanvas, { app }))
}
