import React from 'react'
import { t } from '../i18n.js'
import { Icon, Select, TextInput, RowsEditor, Field } from './ui.jsx'
import { ASSERTION_TYPES, ASSERTION_OPS, formatMs, relativeTime } from '../model.js'
import { extractEntries } from '../run.js'

const h = React.createElement

export const OP_LABELS = {
  eq: 'opEq', ne: 'opNe', neq: 'opNe', contains: 'opContains', not_contains: 'opNotContains',
  matches: 'opMatches', not_matches: 'opNotMatches', gt: 'opGt', gte: 'opGte', lt: 'opLt', lte: 'opLte',
  exists: 'opExists', type: 'opType', length: 'opLength', in: 'opIn',
}

export const CASE_STATUSES = ['active', 'draft', 'deprecated']
export const NOTE_KINDS = ['gotcha', 'convention', 'fixture', 'deprecation']

export function statusOptions() {
  return CASE_STATUSES.map((value) => ({ value, label: t('status' + value.charAt(0).toUpperCase() + value.slice(1)) }))
}

export function noteKindOptions() {
  return NOTE_KINDS.map((value) => ({ value, label: t('note' + value.charAt(0).toUpperCase() + value.slice(1)) }))
}

export function assertionTypeOptions() {
  return ASSERTION_TYPES.map((value) => ({ value, label: t('assertion' + value.charAt(0).toUpperCase() + value.slice(1)) }))
}

export function assertionOpOptions() {
  return ASSERTION_OPS.map((value) => ({ value, label: t(OP_LABELS[value] || value) }))
}

export function extractFromOptions() {
  return [
    { value: 'json', label: t('fromJson') },
    { value: 'header', label: t('fromHeader') },
    { value: 'status', label: t('fromStatus') },
    { value: 'body', label: t('fromBody') },
  ]
}

export function requestLabel(request) {
  return String(request.method || 'GET') + ' ' + String(request.name || request.url || '')
}

export function ContextBar({ summary }) {
  if (!summary) return null
  const counts = summary.counts || {}
  const stale = Array.isArray(summary.stale) ? summary.stale.length : 0
  const failures = Array.isArray(summary.recentFailures) ? summary.recentFailures : []
  return h(
    'div',
    { className: 'hv-context-bar' },
    h('div', { className: 'hv-context-title' }, h(Icon, { name: 'info', size: 13 }), t('contextTitle')),
    h('span', { className: 'hv-badge hv-badge-soft' }, t('contextRequests') + ' ' + (counts.requests || 0)),
    h('span', { className: 'hv-badge hv-badge-soft' }, t('contextCases') + ' ' + (counts.cases || 0)),
    h('span', { className: 'hv-badge hv-badge-soft' }, t('contextSuites') + ' ' + (counts.suites || 0)),
    h('span', { className: 'hv-badge hv-badge-soft' }, t('contextStale') + ' ' + stale),
    failures.length > 0
      ? h('span', { className: 'hv-context-fail', title: failures.map((item) => item.name + ' · ' + item.status).join('\n') }, t('contextFailures') + ' ' + failures.length)
      : h('span', { className: 'hv-hint' }, t('contextNoFailures')),
    Array.isArray(summary.recommended) && summary.recommended.length > 0
      ? h('span', { className: 'hv-context-next' }, summary.recommended[0])
      : null,
  )
}

export function MemoryNotes({ rows, onChange }) {
  return h(
    'div',
    { className: 'hv-test-section' },
    h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'info', size: 13 }), t('caseNotes'), h('span', { className: 'hv-hint' }, t('memoryHint'))),
    h(RowsEditor, {
      rows: rows || [],
      emptyText: t('memoryHint'),
      addLabel: t('add'),
      columns: [
        { key: 'kind', header: t('noteKind'), type: 'select', options: noteKindOptions(), width: '1fr' },
        { key: 'text', header: t('noteText'), placeholder: t('memoryHint'), wide: true },
      ],
      onChange,
    }),
  )
}

export function AssertionsEditor({ rows, onChange }) {
  return h(
    'div',
    { className: 'hv-test-section' },
    h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'check', size: 13 }), t('assertions')),
    h(RowsEditor, {
      rows: rows || [],
      emptyText: t('assertionsEmpty'),
      addLabel: t('add'),
      columns: [
        { key: 'type', header: t('type'), type: 'select', options: assertionTypeOptions(), width: '1fr' },
        { key: 'op', header: t('op'), type: 'select', options: assertionOpOptions(), width: '0.9fr' },
        { key: 'path', header: t('assertionJson'), placeholder: '$.data.id', width: '1.4fr' },
        { key: 'header', header: t('assertionHeader'), width: '1fr' },
        { key: 'expected', header: t('expected'), width: '1.2fr' },
        { key: 'enabled', header: t('stepEnabled'), type: 'checkbox' },
      ],
      onChange,
    }),
  )
}

export function ExtractEditor({ rows, onChange }) {
  return h(
    'div',
    { className: 'hv-test-section' },
    h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'download', size: 13 }), t('extractVars'), h('span', { className: 'hv-hint' }, t('extractHint'))),
    h(RowsEditor, {
      rows: rows || [],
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
      onChange,
    }),
  )
}

export function VariablesEditor({ rows, onChange }) {
  return h(
    'div',
    { className: 'hv-test-section' },
    h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'globe', size: 13 }), t('variables')),
    h(RowsEditor, {
      rows: rows || [],
      emptyText: '{{baseUrl}}',
      addLabel: t('add'),
      columns: [
        { key: 'key', header: t('key'), width: '1.2fr' },
        { key: 'value', header: t('value'), width: '2fr' },
        { key: 'secret', header: t('secret'), type: 'checkbox', default: false },
        { key: 'enabled', header: t('stepEnabled'), type: 'checkbox' },
      ],
      onChange,
    }),
  )
}

export function CaseRowsEditor({ rows, onChange }) {
  const list = Array.isArray(rows) ? rows : []
  const patchRow = (index, patch) => onChange(list.map((row, at) => (at === index ? { ...row, ...patch } : row)))
  return h(
    'div',
    { className: 'hv-test-section' },
    h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'layers', size: 13 }), t('caseRows'), h('span', { className: 'hv-hint' }, t('caseRowsHint'))),
    list.map((row, index) => h(
      'div',
      { key: row.id || 'row-' + index, className: 'hv-case-row' },
      h('div', { className: 'hv-case-row-head' },
        h(TextInput, { className: 'hv-input', value: row.name || '', placeholder: t('caseRowName'), onChange: (event) => patchRow(index, { name: event.target.value }) }),
        row.id ? h('span', { className: 'hv-hint' }, row.id) : null,
        h('button', { type: 'button', className: 'hv-iconbtn hv-danger', title: t('delete'), onClick: () => onChange(list.filter((item, at) => at !== index)) }, h(Icon, { name: 'trash', size: 14 }))),
      h(RowsEditor, {
        rows: row.variables || [],
        emptyText: '{{username}}',
        addLabel: t('add'),
        columns: [
          { key: 'key', header: t('key'), width: '1.2fr' },
          { key: 'value', header: t('value'), width: '2fr' },
          { key: 'secret', header: t('secret'), type: 'checkbox', default: false },
          { key: 'enabled', header: t('stepEnabled'), type: 'checkbox' },
        ],
        onChange: (variables) => patchRow(index, { variables }),
      }),
    )),
    h('button', { type: 'button', className: 'hv-ghost-btn hv-case-row-add', onClick: () => onChange(list.concat([{ id: '', name: '', variables: [] }])) }, h(Icon, { name: 'plus', size: 14 }), t('addCaseRow')),
  )
}

export function MetaFields({ draft, onPatch }) {
  return h(
    'div',
    { className: 'hv-test-grid' },
    h(Field, { label: t('purpose') }, h(TextInput, { value: draft.purpose || '', onChange: (event) => onPatch({ purpose: event.target.value }) })),
    h(Field, { label: t('expectation') }, h(TextInput, { value: draft.expectation || '', onChange: (event) => onPatch({ expectation: event.target.value }) })),
    h(Field, { label: t('description'), wide: true }, h(TextInput, { value: draft.description || '', onChange: (event) => onPatch({ description: event.target.value }) })),
  )
}

function runTone(status) {
  if (status === 'passed') return 'hv-test-run-pass'
  if (status === 'running' || status === 'cancelling') return 'hv-test-run-live'
  if (status === 'cancelled' || status === 'interrupted') return 'hv-test-run-warn'
  return 'hv-test-run-fail'
}

export function TestRunPanel({ run, hint }) {
  if (!run) return null
  const steps = Array.isArray(run.steps) ? run.steps : []
  const passed = steps.filter((step) => step.ok === true).length
  const failed = steps.filter((step) => step.ok === false && step.notRun !== true && step.cancelled !== true && step.skipped !== true).length
  return h(
    'div',
    { className: 'hv-test-run ' + runTone(run.status) },
    h('div', { className: 'hv-test-run-head' },
      h(Icon, { name: run.status === 'passed' ? 'check' : run.status === 'failed' ? 'alert' : 'clock', size: 14 }),
      h('span', { className: 'hv-test-run-status' }, String(run.status || '')),
      h('span', { className: 'hv-test-run-name' }, run.suiteName || run.flowName || ''),
      h('span', { className: 'hv-badge hv-badge-soft' }, t('runPassedCount', { n: passed })),
      failed > 0 ? h('span', { className: 'hv-badge hv-badge-danger' }, t('runFailedCount', { n: failed })) : null,
      h('span', { className: 'hv-hint' }, formatMs(run.ms)),
      hint ? h('span', { className: 'hv-hint' }, hint) : null),
    steps.length === 0 ? null : h('div', { className: 'hv-test-run-steps' }, steps.map((step) => h(
      'div',
      { key: String(step.index), className: 'hv-test-run-step' },
      h('span', { className: 'hv-step-index' }, String((step.index || 0) + 1)),
      h('span', { className: 'hv-test-run-step-name' }, step.name || ''),
      step.rowName ? h('span', { className: 'hv-badge hv-badge-soft hv-row-badge' }, step.rowName) : null,
      step.caseId ? h('span', { className: 'hv-badge hv-badge-soft' }, t('targetCase')) : null,
      h('span', { className: 'hv-test-run-step-state' }, step.notRun === true ? t('stepNotRun') : step.cancelled === true ? t('stepCancelled') : step.skipped === true ? t('stepSkipped') : (step.phase || (step.ok === true ? 'passed' : step.ok === false ? 'failed' : ''))),
      h('span', { className: 'hv-hint' }, formatMs(step.ms)),
      step.assertions && step.assertions.total > 0 ? h('span', { className: 'hv-hint' }, String(step.assertions.passed || 0) + '/' + String(step.assertions.total)) : null,
      step.error && step.error.message ? h('span', { className: 'hv-test-run-error' }, String(step.error.message)) : null,
    ))),
  )
}

export function RecentRuns({ runs, onOpen, emptyLabel }) {
  const list = Array.isArray(runs) ? runs : []
  if (list.length === 0) return h('div', { className: 'hv-hint hv-test-runs-empty' }, emptyLabel || t('noTestRuns'))
  return h(
    'div',
    { className: 'hv-test-runs' },
    h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'history', size: 13 }), t('testRuns')),
    list.map((run) => h(
      'button',
      {
        key: run.id,
        type: 'button',
        className: 'hv-test-run-row',
        onClick: () => onOpen && onOpen(run.id),
      },
      h('span', { className: 'hv-badge hv-badge-soft' }, run.targetKind === 'suite' ? t('targetSuite') : run.targetKind === 'case' ? t('targetCase') : t('targetFlow')),
      h('span', { className: 'hv-test-run-row-name' }, run.suiteName || run.flowName || run.id),
      h('span', { className: 'hv-test-run-row-status ' + runTone(run.status) }, String(run.status || '')),
      h('span', { className: 'hv-hint' }, formatMs(run.ms)),
      h('span', { className: 'hv-hint' }, relativeTime(run.startedAt)),
    )),
  )
}
