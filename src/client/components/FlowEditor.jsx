import React, { useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Select, TextInput, RowsEditor, Field, Empty } from './ui.jsx'
import { emptyFlowStep, ASSERTION_TYPES, ASSERTION_OPS } from '../model.js'

const h = React.createElement

function assertionTypeOptions() {
  return ASSERTION_TYPES.map((value) => ({ value, label: t('assertion' + value.charAt(0).toUpperCase() + value.slice(1)) }))
}

function assertionOpOptions() {
  return ASSERTION_OPS.map((value) => ({ value, label: t('op' + value.charAt(0).toUpperCase() + value.slice(1)) }))
}

function extractFromOptions() {
  return [
    { value: 'json', label: t('fromJson') },
    { value: 'header', label: t('fromHeader') },
    { value: 'status', label: t('fromStatus') },
    { value: 'body', label: t('fromBody') },
  ]
}

function requestLabel(request) {
  return String(request.method || 'GET') + ' ' + String(request.name || request.url || '')
}

export function FlowEditor({ app }) {
  const flow = app.flowDraft
  const requests = app.requests || []
  const [expanded, setExpanded] = useState({})
  const [busy, setBusy] = useState(false)

  if (!flow) {
    return app.flows.length === 0
      ? h(Empty, { icon: 'layers', title: t('noFlows'), text: t('noFlowsHint') })
      : h(Empty, { icon: 'layers', title: t('noFlowSelected'), text: t('noFlowSelectedHint') })
  }

  const steps = Array.isArray(flow.steps) ? flow.steps : []
  const patchFlow = (patch) => app.actions.updateFlowDraft(patch)
  const setSteps = (next) => app.actions.setFlowSteps(next)
  const patchStep = (index, patch) => setSteps(steps.map((step, position) => (position === index ? { ...step, ...patch } : step)))
  const removeStep = (index) => setSteps(steps.filter((step, position) => position !== index))
  const moveStep = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= steps.length) return
    const next = steps.slice()
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    setSteps(next)
  }
  const addStep = () => {
    const first = requests[0]
    setSteps(steps.concat([emptyFlowStep(first ? first.id : null)]))
  }
  const toggle = (index) => setExpanded((current) => ({ ...current, [index]: !current[index] }))
  const requestOptions = [{ value: '', label: t('pickRequest') }].concat(requests.map((request) => ({ value: request.id, label: requestLabel(request) })))

  const save = async () => {
    setBusy(true)
    try {
      await app.actions.saveFlow()
    } finally {
      setBusy(false)
    }
  }
  const run = async () => {
    setBusy(true)
    try {
      await app.actions.runFlow()
    } finally {
      setBusy(false)
    }
  }

  return h(
    'div',
    { className: 'hv-flow-editor' },
    h(
      'div',
      { className: 'hv-flow-head' },
      h('div', { className: 'hv-flow-title' }, h(Icon, { name: 'layers', size: 15 }), t('flow')),
      h(TextInput, { className: 'hv-flow-name-input', value: flow.name || '', placeholder: t('flowName'), onChange: (event) => patchFlow({ name: event.target.value }) }),
      h(TextInput, { className: 'hv-flow-desc-input', value: flow.description || '', placeholder: t('flowDescription'), onChange: (event) => patchFlow({ description: event.target.value }) }),
      h('label', { className: 'hv-check hv-flow-stop' },
        h('input', { type: 'checkbox', checked: flow.stopOnFailure !== false, onChange: (event) => patchFlow({ stopOnFailure: event.target.checked }) }),
        t('stopOnFailure')),
      h('div', { className: 'hv-spacer' }),
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: addStep }, h(Icon, { name: 'plus', size: 14 }), t('addStep')),
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: save, disabled: busy }, h(Icon, { name: 'save', size: 14 }), t('saveFlow')),
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: run, disabled: busy || app.running || steps.length === 0 }, h(Icon, { name: 'play', size: 14 }), app.running ? t('runningFlow') : t('runFlow')),
      app.running && app.activeRun && app.activeRun.status !== 'cancelled'
        ? h('button', {
          type: 'button',
          className: 'hv-secondary-btn hv-danger-text',
          onClick: () => app.actions.cancelRun(app.activeRun.id),
        }, h(Icon, { name: 'close', size: 14 }), t('cancelRun'))
        : null,
    ),
    flow.id === ''
      ? h('div', { className: 'hv-hint' }, t('saveFirst') + ' · ' + t('flowRunAutoSave'))
      : null,
    h(
      'div',
      { className: 'hv-flow-steps' },
      steps.length === 0
        ? h(Empty, { icon: 'layers', title: t('stepsEmpty'), text: t('flowHint') },
          h('button', { type: 'button', className: 'hv-primary-btn', onClick: addStep }, h(Icon, { name: 'plus', size: 14 }), t('addStep')))
        : steps.map((step, index) => {
          const open = expanded[index] === true
          const selected = requests.find((request) => request.id === step.requestId) || null
          const extract = Array.isArray(step.extract) ? step.extract : []
          const variables = Array.isArray(step.variables) ? step.variables : []
          const assertions = Array.isArray(step.assertions) ? step.assertions : []
          return h(
            'div',
            { key: step.id || 'step-' + index, className: 'hv-step' + (step.enabled === false ? ' hv-step-disabled' : '') },
            h(
              'div',
              { className: 'hv-step-head' },
              h('span', { className: 'hv-step-index' }, String(index + 1)),
              h(Select, {
                className: 'hv-step-request',
                value: step.requestId || '',
                options: requestOptions,
                onChange: (event) => patchStep(index, { requestId: event.target.value === '' ? null : event.target.value }),
              }),
              h(TextInput, {
                className: 'hv-step-name',
                value: step.name || '',
                placeholder: selected ? selected.name : t('name'),
                onChange: (event) => patchStep(index, { name: event.target.value }),
              }),
              h('label', { className: 'hv-check' },
                h('input', { type: 'checkbox', checked: step.enabled !== false, onChange: (event) => patchStep(index, { enabled: event.target.checked }) }),
                t('stepEnabled')),
              h('label', { className: 'hv-step-delay' },
                h('span', null, t('stepDelay')),
                h('input', {
                  type: 'number',
                  className: 'hv-input hv-delay-input',
                  min: 0,
                  max: 10000,
                  step: 100,
                  value: step.delayMs || 0,
                  onChange: (event) => patchStep(index, { delayMs: Number(event.target.value) || 0 }),
                })),
              h('div', { className: 'hv-step-tools' },
                h('button', { type: 'button', className: 'hv-iconbtn', title: t('moveUp'), onClick: () => moveStep(index, -1), disabled: index === 0 }, h(Icon, { name: 'chevronUp', size: 13 })),
                h('button', { type: 'button', className: 'hv-iconbtn', title: t('moveDown'), onClick: () => moveStep(index, 1), disabled: index === steps.length - 1 }, h(Icon, { name: 'chevronDown', size: 13 })),
                h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => toggle(index) }, open ? t('close') : t('extractVars')),
                h('button', { type: 'button', className: 'hv-iconbtn hv-iconbtn-danger', title: t('removeStep'), onClick: () => removeStep(index) }, h(Icon, { name: 'trash', size: 13 }))),
            ),
            extract.length > 0 || variables.length > 0 || assertions.length > 0
              ? h('div', { className: 'hv-step-summary' },
                extract.length > 0 ? h('span', { className: 'hv-badge hv-badge-soft' }, t('extractVars') + ': ' + extract.map((item) => item.variable).filter(Boolean).join(', ')) : null,
                variables.length > 0 ? h('span', { className: 'hv-badge hv-badge-soft' }, t('stepVars') + ': ' + String(variables.length)) : null,
                assertions.length > 0 ? h('span', { className: 'hv-badge hv-badge-soft' }, t('stepAssertions') + ': ' + String(assertions.length)) : null)
              : null,
            open
              ? h(
                'div',
                { className: 'hv-step-body' },
                h('div', { className: 'hv-step-section' },
                  h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'download', size: 13 }), t('extractVars'), h('span', { className: 'hv-hint' }, t('extractHint'))),
                  h('div', { className: 'hv-extract-grid' },
                    h(RowsEditor, {
                      rows: extract,
                      emptyText: t('extractHint'),
                      addLabel: t('addExtract'),
                      columns: [
                        { key: 'variable', header: t('variableName'), width: '1.1fr' },
                        { key: 'from', header: t('type'), type: 'select', options: extractFromOptions(), width: '1.1fr' },
                        { key: 'path', header: t('fromJson'), placeholder: t('pathPlaceholder'), width: '1.4fr' },
                        { key: 'header', header: t('fromHeader'), placeholder: t('headerPlaceholder'), width: '1fr' },
                        { key: 'regex', header: t('fromBody'), placeholder: t('regexPlaceholder'), width: '1.6fr' },
                        { key: 'required', header: t('requiredVar'), type: 'checkbox' },
                        { key: 'defaultValue', header: t('defaultValue'), width: '1fr' },
                      ],
                      onChange: (rows) => patchStep(index, { extract: rows }),
                    })),
                ),
                h('div', { className: 'hv-step-section' },
                  h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'globe', size: 13 }), t('stepVars')),
                  h(RowsEditor, {
                    rows: variables,
                    emptyText: t('stepVars'),
                    addLabel: t('add'),
                    columns: [
                      { key: 'key', header: t('key'), width: '1.2fr' },
                      { key: 'value', header: t('value'), width: '2fr' },
                      { key: 'secret', header: t('secret'), type: 'checkbox', default: false },
                      { key: 'enabled', header: t('stepEnabled'), type: 'checkbox' },
                    ],
                    onChange: (rows) => patchStep(index, { variables: rows }),
                  })),
                h('div', { className: 'hv-step-section' },
                  h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'check', size: 13 }), t('stepAssertions')),
                  h(RowsEditor, {
                    rows: assertions,
                    emptyText: t('noAssertions'),
                    addLabel: t('add'),
                    columns: [
                      { key: 'type', header: t('type'), type: 'select', options: assertionTypeOptions(), width: '1fr' },
                      { key: 'op', header: t('op'), type: 'select', options: assertionOpOptions(), width: '0.9fr' },
                      { key: 'path', header: t('assertionJson'), placeholder: '$.data.id', width: '1.4fr' },
                      { key: 'header', header: t('assertionHeader'), width: '1fr' },
                      { key: 'expected', header: t('expected'), width: '1.2fr' },
                      { key: 'enabled', header: t('stepEnabled'), type: 'checkbox' },
                    ],
                    onChange: (rows) => patchStep(index, { assertions: rows }),
                  })),
              )
              : null,
          )
        }),
    ),
  )
}
