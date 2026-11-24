import React, { useCallback, useEffect, useMemo, useRef } from 'react'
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

function shortValue(value, limit = 14) {
  const text = String(value === undefined || value === null ? '' : value)
  return text.length > limit ? text.slice(0, limit) + '…' : text
}

function stepLabel(data) {
  const indexes = Array.isArray(data.stepIndexes) && data.stepIndexes.length > 0
    ? data.stepIndexes
    : (data.stepIndex > 0 ? [data.stepIndex] : [])
  if (indexes.length === 0) return ''
  if (indexes.length === 1) return '#' + indexes[0]
  const contiguous = indexes.every((value, index) => index === 0 || value === indexes[index - 1] + 1)
  if (contiguous) return '#' + indexes[0] + '–' + indexes[indexes.length - 1]
  return indexes.map((value) => '#' + value).join(', ')
}

function RequestNode({ data, selected }) {
  const request = data.request
  const run = data.runStep
  const aggregate = data.aggregate === true && run && Number(run.count) > 0
  const failed = run && (aggregate ? Number(run.failed) > 0 : (run.ok === false && run.skipped !== true && run.cancelled !== true && run.notRun !== true))
  const cancelled = run && aggregate && Number(run.cancelled) > 0
  const notRun = run && aggregate && (Number(run.notRun) > 0 || run.phase === 'notRun')
  const inactive = run && (aggregate
    ? (cancelled || notRun || Number(run.skipped) > 0)
    : (run.skipped === true || run.cancelled === true || run.notRun === true))
  const live = run && (run.queued === true || run.phase === 'queued' || run.phase === 'running' || run.phase === 'sending' || run.phase === 'delaying' || Number(run.queued) > 0)
  const classes = [
    'hv-node',
    selected ? 'hv-node-selected' : '',
    data.orphan ? 'hv-node-orphan' : '',
    failed ? 'hv-node-fail' : '',
    inactive ? 'hv-node-skip' : '',
    live ? 'hv-node-run' : '',
  ].filter(Boolean).join(' ')
  const status = run && run.response && run.response.status
    ? run.response.status
    : (run && Number.isInteger(run.status) && run.status > 0 ? run.status : null)
  const entries = extractEntries(run)
  let foot = ''
  if (run) {
    if (aggregate) {
      const phaseText = cancelled
        ? t('stepCancelled')
        : (notRun ? t('stepNotRun') : (Number(run.skipped) > 0 ? t('stepSkipped') : ''))
      foot = (phaseText !== '' ? phaseText + ' · ' : '')
        + t('stepProgress', { done: run.executed, total: run.count }) + ' · ' + formatMs(run.ms)
    } else if (run.queued === true || run.phase === 'queued') {
      foot = t('stepQueued')
    } else if (run.phase === 'sending' || run.phase === 'delaying') {
      foot = t('stepRunning')
    } else if (run.cancelled === true) {
      foot = t('stepCancelled')
    } else if (run.notRun === true) {
      foot = t('stepNotRun')
    } else if (run.skipped === true) {
      foot = t('stepSkipped')
    } else {
      foot = formatMs(run.ms)
    }
  } else {
    foot = data.flowName || ''
  }
  return h(
    'div',
    { className: classes, title: request ? request.url : '' },
    h(Handle, { type: 'target', position: Position.Left, className: 'hv-node-handle' }),
    h(
      'div',
      { className: 'hv-node-head' },
      request ? h(MethodBadge, { method: request.method }) : h('span', { className: 'hv-badge hv-badge-soft' }, t('ghostNode')),
      stepLabel(data) !== '' ? h('span', { className: 'hv-node-step' }, stepLabel(data)) : null,
      data.duplicates ? h('span', { className: 'hv-node-dup', title: t('duplicateStep') }, '×' + (data.duplicates + 1)) : null,
      aggregate ? h('span', { className: 'hv-node-agg' }, t('aggregateSteps', { n: run.count })) : null,
      data.orphan ? h('span', { className: 'hv-node-flag' }, t('graphUnplanned')) : null,
      status ? h(StatusBadge, { status }) : null,
    ),
    h('div', { className: 'hv-node-name' }, request ? request.name : (data.step && data.step.name) || t('requestNotFound')),
    h('div', { className: 'hv-node-url' }, request ? request.url : t('requestMissingHint')),
    h(
      'div',
      { className: 'hv-node-foot' },
      h('span', { className: live ? 'hv-node-run-live' : (failed ? 'hv-node-run-bad' : (inactive ? 'hv-node-run-skip' : 'hv-node-run-ok')) }, foot),
      entries.length > 0
        ? h('span', {
          className: 'hv-node-vars',
          title: entries.map((item) => item.variable + '=' + String(item.value)).join('\n'),
        }, entries.slice(0, 2).map((item) => item.variable + '=' + shortValue(item.value)).join(', ') + (entries.length > 2 ? ' +' + (entries.length - 2) : ''))
        : null,
    ),
    h(Handle, { type: 'source', position: Position.Right, className: 'hv-node-handle' }),
  )
}

const nodeTypes = { request: RequestNode }

function GraphCanvas({ app, run, view, onView, cursor, total, live, runs, historyId, onHistory, historyLoading, historyError }) {
  const flow = app.flowDraft || app.selectedFlow
  const computed = useMemo(() => {
    const built = buildGraph({
      requests: app.requests,
      flow,
      graph: app.graphMeta,
      activeRun: run,
      selectedRequestId: app.graphRequestId,
      selectedStepId: app.graphStepId,
      view,
    })
    return { ...built, nodes: layoutGraph(built.nodes, built.edges, app.graphLayout) }
  }, [app.requests, flow, app.graphMeta, run, app.graphRequestId, app.graphStepId, app.graphLayout, view])
  const [nodes, setNodes, onNodesChange] = useNodesState(computed.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(computed.edges)
  const { fitView } = useReactFlow()

  useEffect(() => {
    setNodes(computed.nodes)
    setEdges(computed.edges)
  }, [computed, setNodes, setEdges])

  const lastViewRef = useRef({ view, flowId: computed.flowId })
  useEffect(() => {
    const previous = lastViewRef.current
    const next = { view, flowId: computed.flowId }
    lastViewRef.current = next
    if (previous.view === next.view && previous.flowId === next.flowId) return undefined
    const timer = setTimeout(() => {
      try {
        fitView({ padding: 0.18, duration: 220 })
      } catch {
        /* nodes may not be measured yet */
      }
    }, 80)
    return () => clearTimeout(timer)
  }, [view, computed.flowId, fitView])

  useEffect(() => {
    const focusId = (view === 'requests' ? app.graphRequestId : (app.graphStepId || app.graphRequestId))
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
    const needsStep = node.data && !node.data.orphan && !node.data.aggregate
    const stepId = needsStep ? node.id : ''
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
          h('div', { className: 'hv-view-toggle', role: 'group', 'aria-label': t('graphView') },
            h('button', {
              type: 'button',
              className: 'hv-view-btn' + (view === 'steps' ? ' hv-view-active' : ''),
              'aria-pressed': view === 'steps',
              onClick: () => onView('steps'),
            }, t('viewSteps')),
            h('button', {
              type: 'button',
              className: 'hv-view-btn' + (view === 'requests' ? ' hv-view-active' : ''),
              'aria-pressed': view === 'requests',
              onClick: () => onView('requests'),
            }, t('viewRequests'))),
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
            onClick: () => { onHistory(''); app.actions.runFlow() },
          }, h(Icon, { name: app.running ? 'clock' : 'play', size: 13 }), app.running ? t('runningFlow') : t('runFlow')),
          app.flowId ? h(Select, {
            className: 'hv-graph-run-select',
            value: historyId || '',
            options: runs || [],
            disabled: historyLoading === true,
            title: t('runHistory'),
            'aria-label': t('runHistory'),
            onChange: (event) => onHistory(event.target.value),
          }) : null,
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
          historyError
            ? h('span', { className: 'hv-graph-stat hv-graph-history-error', title: historyError }, t('runHistoryError'))
            : (historyLoading ? h('span', { className: 'hv-graph-stat' }, t('runHistoryLoading')) : null),
          cursor !== null && total > 0
            ? h('span', { className: 'hv-graph-stat hv-graph-replay' }, t('replayProgress', { done: cursor, total }))
            : (live && total > 0 ? h('span', { className: 'hv-graph-stat hv-graph-live' }, t('runLiveMeta', { n: total })) : null),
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

export function GraphView({ app, run, view, onView, cursor, total, live, runs, historyId, onHistory, historyLoading, historyError }) {
  return h(ReactFlowProvider, null, h(GraphCanvas, {
    app,
    run,
    view: view || 'steps',
    onView: onView || (() => {}),
    cursor,
    total: total || 0,
    live: live === true,
    runs: runs || [],
    historyId: historyId || '',
    onHistory: onHistory || (() => {}),
    historyLoading: historyLoading === true,
    historyError: historyError || '',
  }))
}
