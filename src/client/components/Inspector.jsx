import React from 'react'
import { t } from '../i18n.js'
import { formatBytes, formatMs, prettyBody } from '../model.js'
import { stepIndexForRequest, stepIndexForStepId } from '../graph/model.js'
import { extractEntries } from '../run.js'
import { Empty, Icon, MethodBadge, StatusBadge } from './ui.jsx'

const h = React.createElement

function rows(headers, emptyText) {
  if (!Array.isArray(headers) || headers.length === 0) return h('div', { className: 'hv-inspector-muted' }, emptyText)
  return h('div', { className: 'hv-inspector-rows' }, headers.map((row, index) => h(
    'div',
    { key: index, className: 'hv-inspector-row' },
    h('code', null, row.key),
    h('span', null, String(row.value)),
  )))
}

function runStepFor(app, index) {
  if (!app.activeRun || !Array.isArray(app.activeRun.steps)) return null
  return app.activeRun.steps.find((step) => step.index === index) || null
}

export function Inspector({ app }) {
  const request = app.selectedGraphRequest
  if (!request) {
    return h('aside', { className: 'hv-inspector' },
      h(Empty, { icon: 'info', title: t('graphInspectorEmpty'), text: t('graphInspectorHint') }))
  }
  const flow = app.flowDraft || app.selectedFlow
  const stepIndexById = stepIndexForStepId(flow, app.graphStepId)
  const stepIndex = stepIndexById >= 0 ? stepIndexById : stepIndexForRequest(flow, request.id)
  const step = stepIndex >= 0 && flow && Array.isArray(flow.steps) ? flow.steps[stepIndex] : null
  const stepId = step && step.id ? step.id : ''
  const runStep = stepIndex >= 0 ? runStepFor(app, stepIndex) : null
  const edges = app.graphMeta && app.graphMeta.annotations && Array.isArray(app.graphMeta.annotations.edges)
    ? app.graphMeta.annotations.edges.filter((edge) => edge.from === request.id || edge.to === request.id || (stepId !== '' && (edge.from === stepId || edge.to === stepId)))
    : []

  return h('aside', { className: 'hv-inspector' },
    h('div', { className: 'hv-inspector-head' },
      h('div', { className: 'hv-inspector-title' },
        h(MethodBadge, { method: request.method }),
        h('span', null, request.name)),
      h('code', { className: 'hv-inspector-url' }, request.url)),
    h('div', { className: 'hv-inspector-actions' },
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: () => app.actions.selectRequest(request.id) }, h(Icon, { name: 'edit', size: 13 }), t('openRequest')),
      stepIndex >= 0
        ? h(React.Fragment, null,
          h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => app.actions.moveFlowStep(stepIndex, -1), disabled: stepIndex === 0 }, h(Icon, { name: 'chevronUp', size: 13 }), t('moveUp')),
          h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => app.actions.moveFlowStep(stepIndex, 1), disabled: !flow || stepIndex >= flow.steps.length - 1 }, h(Icon, { name: 'chevronDown', size: 13 }), t('moveDown')),
          h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => app.actions.patchFlowStep(stepIndex, { enabled: step.enabled === false }) }, h(Icon, { name: step.enabled === false ? 'check' : 'close', size: 13 }), step.enabled === false ? t('enableStep') : t('disableStep')),
          h('button', {
            type: 'button',
            className: 'hv-ghost-btn hv-danger-text',
            onClick: () => { if (window.confirm(t('removeStepConfirm'))) app.actions.removeFlowStep(stepIndex) },
          }, h(Icon, { name: 'trash', size: 13 }), t('removeStep')))
        : flow
          ? h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => app.actions.appendFlowStep(request.id) }, h(Icon, { name: 'plus', size: 13 }), t('addToFlow'))
          : h('span', { className: 'hv-inspector-muted' }, t('graphPickFlow'))),
    h('div', { className: 'hv-inspector-section' },
      h('div', { className: 'hv-inspector-label' }, t('purpose')),
      h('div', { className: 'hv-inspector-text' }, request.purpose || t('noPurpose')),
      request.expectation ? h('div', { className: 'hv-inspector-muted' }, request.expectation) : null),
    h('div', { className: 'hv-inspector-section' },
      h('div', { className: 'hv-inspector-label' }, t('flowStep')),
      step
        ? h('div', { className: 'hv-inspector-step' },
          h('span', { className: 'hv-badge hv-badge-soft' }, t('stepNumber', { n: stepIndex + 1 })),
          h('span', { className: 'hv-inspector-muted' }, t('stepCount', { n: flow.steps.length })),
          step.enabled === false ? h('span', { className: 'hv-badge hv-badge-warn' }, t('disabled')) : null,
          step.delayMs ? h('span', { className: 'hv-inspector-muted' }, t('stepDelay') + ': ' + formatMs(step.delayMs)) : null)
        : h('div', { className: 'hv-inspector-muted' }, flow ? t('notInFlow') : t('graphPickFlow'))),
    runStep
      ? h('div', { className: 'hv-inspector-section hv-inspector-run' },
        h('div', { className: 'hv-inspector-label' }, t('lastRunStep')),
        h('div', { className: 'hv-inspector-step' },
          runStep.skipped ? h('span', { className: 'hv-badge hv-badge-warn' }, t('stepSkipped')) : null,
          runStep.notRun ? h('span', { className: 'hv-badge hv-badge-warn' }, t('stepNotRun')) : null,
          runStep.cancelled ? h('span', { className: 'hv-badge hv-badge-warn' }, t('stepCancelled')) : null,
          runStep.response && runStep.response.status ? h(StatusBadge, { status: runStep.response.status }) : null,
          h('span', { className: 'hv-inspector-muted' }, formatMs(runStep.ms || 0)),
          runStep.response ? h('span', { className: 'hv-inspector-muted' }, formatBytes(runStep.response.size || 0)) : null),
        h('div', { className: 'hv-inspector-label' }, t('requestInput')),
        h('div', { className: 'hv-inspector-kv' },
          h('code', null, runStep.request ? runStep.request.method : request.method),
          h('code', { className: 'hv-inspector-url-inline' }, runStep.request ? runStep.request.url : request.url)),
        rows(runStep.request && runStep.request.headers, t('noHeaders')),
        runStep.request && runStep.request.bodyPreview
          ? h('pre', { className: 'hv-inspector-pre' }, prettyBody(runStep.request.bodyPreview, runStep.request.contentType))
          : h('div', { className: 'hv-inspector-muted' }, t('requestBodyEmpty')),
        h('div', { className: 'hv-inspector-label' }, t('responseOutput')),
        runStep.response
          ? h(React.Fragment, null,
            rows(runStep.response.headers, t('noHeaders')),
            runStep.response.bodyText
              ? h('pre', { className: 'hv-inspector-pre' }, prettyBody(runStep.response.bodyText, runStep.response.contentType))
              : h('div', { className: 'hv-inspector-muted' }, runStep.response.binary ? t('binaryBody') : t('responseBodyEmpty')))
          : h('div', { className: 'hv-inspector-muted' }, runStep.error ? (runStep.error.message || runStep.error.code) : t('noRunYet')),
        runStep.assertions && runStep.assertions.results && runStep.assertions.results.length > 0
          ? h('div', { className: 'hv-inspector-section' },
            h('div', { className: 'hv-inspector-label' }, t('assertions')),
            runStep.assertions.results.map((item, index) => h('div', { key: index, className: 'hv-assert' },
              h(Icon, { name: item.passed ? 'check' : 'close', size: 12 }),
              h('span', { className: 'hv-assert-type' }, item.type),
              h('span', { className: 'hv-assert-expr' }, [item.path, item.op, item.expected].filter(Boolean).join(' ')))))
          : null,
        extractEntries(runStep).length > 0
          ? h('div', { className: 'hv-inspector-section' },
            h('div', { className: 'hv-inspector-label' }, t('extracted')),
            extractEntries(runStep).map((item, index) => h('div', { key: index, className: 'hv-inspector-extract' },
              h('span', { className: 'hv-badge hv-badge-soft' }, item.variable),
              item.error
                ? h('span', { className: 'hv-node-run-bad' }, item.error)
                : h('code', null, String(item.value === undefined ? '' : item.value)))))
          : null)
      : null,
    edges.length > 0
      ? h('div', { className: 'hv-inspector-section' },
        h('div', { className: 'hv-inspector-label' }, t('manualEdges')),
        edges.map((edge) => h('div', { key: edge.id, className: 'hv-inspector-edge' },
          h('span', null, ((edge.from === request.id || edge.from === stepId) ? '→ ' : '← ') + (edge.label || t('manualEdge'))),
          h('button', {
            type: 'button',
            className: 'hv-iconbtn hv-iconbtn-danger',
            title: t('delete'),
            onClick: () => app.actions.deleteGraphAnnotation(edge.id),
          }, h(Icon, { name: 'trash', size: 12 })))))
      : null,
  )
}
