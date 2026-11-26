import React, { useEffect, useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Select, TextInput, Empty, Field } from './ui.jsx'
import { requestLabel, statusOptions, ContextBar, MemoryNotes, VariablesEditor, MetaFields, TestRunPanel, RecentRuns } from './TestAsset.jsx'
import { emptyFlowStep, formatTags, parseTags, relativeTime } from '../model.js'
import { api } from '../api.js'

const h = React.createElement

function stepTarget(step) {
  if (step.caseId) return 'case:' + step.caseId
  if (step.requestId) return 'request:' + step.requestId
  return ''
}

export function SuitesView({ app }) {
  const draft = app.suiteDraft
  const [tagsText, setTagsText] = useState('')
  const [runTag, setRunTag] = useState('')
  const [runCaseId, setRunCaseId] = useState('')
  const [historyRun, setHistoryRun] = useState(null)

  useEffect(() => {
    setTagsText(formatTags(draft && draft.tags))
    setRunTag('')
    setRunCaseId('')
    setHistoryRun(null)
  }, [app.suiteId])

  if (!app.projectId) {
    return h(Empty, { icon: 'layers', title: t('selectProject'), text: t('noProjectsHint') })
  }
  if (!draft) {
    return h(Empty, { icon: 'layers', title: t('noSuites'), text: t('noSuitesHint') },
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: app.actions.newSuite }, h(Icon, { name: 'plus', size: 14 }), t('newSuite')))
  }

  const patch = (value) => app.actions.updateSuiteDraft(value)
  const cases = app.cases || []
  const requests = app.requests || []
  const targetOptions = [{ value: '', label: t('suiteStepRequest') }]
    .concat(cases.map((item) => ({ value: 'case:' + item.id, label: t('targetCase') + ' · ' + item.name })))
    .concat(requests.map((item) => ({ value: 'request:' + item.id, label: t('suiteStepRequest') + ' · ' + requestLabel(item) })))
  const liveRun = app.activeRun && app.activeRun.targetKind === 'suite' && app.activeRun.flowId === draft.id ? app.activeRun : null
  const shownRun = liveRun || historyRun
  const runs = (app.testRuns || []).filter((run) => run.targetKind === 'suite')
  const caseIds = []
  for (const step of draft.steps || []) {
    if (step.caseId && !caseIds.includes(step.caseId)) caseIds.push(step.caseId)
  }
  const caseRunOptions = [{ value: '', label: t('suiteSelectCase') }]
  for (const id of caseIds) {
    const found = cases.find((item) => item.id === id)
    caseRunOptions.push({ value: id, label: found ? found.name : id })
  }

  const openRun = async (runId) => {
    try {
      const out = await api.getRun(runId)
      setHistoryRun(out.run || out)
    } catch (err) {
      app.actions.notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
  }

  const setSteps = (steps) => patch({ steps })
  const changeTarget = (index, value) => {
    const next = (draft.steps || []).map((step, position) => {
      if (position !== index) return step
      if (value.startsWith('case:')) {
        const id = value.slice(5)
        const found = cases.find((item) => item.id === id)
        return { ...step, caseId: id, requestId: null, name: found ? found.name : step.name }
      }
      if (value.startsWith('request:')) {
        const id = value.slice(8)
        const found = requests.find((item) => item.id === id)
        return { ...step, caseId: null, requestId: id, name: found ? found.name : step.name }
      }
      return { ...step, caseId: null, requestId: null }
    })
    setSteps(next)
  }
  const addStep = (kind) => {
    const base = emptyFlowStep()
    if (kind === 'case' && cases[0]) {
      base.caseId = cases[0].id
      base.name = cases[0].name
    } else if (requests[0]) {
      base.requestId = requests[0].id
      base.name = requests[0].name
    }
    setSteps((draft.steps || []).concat([base]))
  }

  return h(
    'div',
    { className: 'hv-test-view' },
    h(ContextBar, { summary: app.contextSummary }),
    h(
      'div',
      { className: 'hv-flow-head hv-test-head' },
      h('div', { className: 'hv-test-title' },
        h(Icon, { name: 'layers', size: 15 }),
        h(TextInput, {
          className: 'hv-flow-name-input',
          value: draft.name || '',
          placeholder: t('suiteName'),
          onChange: (event) => patch({ name: event.target.value }),
        }),
        h('span', { className: 'hv-hint' }, draft.id || t('unsaved'))),
      h('div', { className: 'hv-test-head-fields' },
        h(TextInput, { className: 'hv-input hv-test-key', value: draft.key || '', placeholder: t('suiteKey'), onChange: (event) => patch({ key: event.target.value }) }),
        h(Select, { value: draft.status || 'active', options: statusOptions(), onChange: (event) => patch({ status: event.target.value }) }),
        h('label', { className: 'hv-test-check' },
          h('input', { type: 'checkbox', checked: draft.stopOnFailure !== false, onChange: (event) => patch({ stopOnFailure: event.target.checked }) }),
          t('stopOnFailure'))),
      h('div', { className: 'hv-flow-head-actions' },
        h('button', { type: 'button', className: 'hv-primary-btn', onClick: app.actions.saveSuite, disabled: app.running }, h(Icon, { name: 'save', size: 14 }), t('saveSuite')),
        h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => app.actions.runSuite({ select: 'all' }), disabled: app.running || !draft.id }, h(Icon, { name: 'play', size: 14 }), t('runSuite')),
        h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => app.actions.runSuite({ select: 'failed' }), disabled: app.running || !draft.id }, t('failedOnly')),
        h('button', { type: 'button', className: 'hv-iconbtn hv-danger', title: t('delete'), disabled: !draft.id, onClick: () => { if (window.confirm(t('deleteSuiteConfirm'))) app.actions.removeSuite(draft.id) } }, h(Icon, { name: 'trash', size: 15 }))),
    ),
    h(
      'div',
      { className: 'hv-test-body' },
      h('div', { className: 'hv-test-grid' },
        h(Field, { label: t('caseTags'), hint: t('tagsHint') },
          h(TextInput, {
            value: tagsText,
            placeholder: 'regression, smoke',
            onChange: (event) => { setTagsText(event.target.value); patch({ tags: parseTags(event.target.value) }) },
          })),
        h(Field, { label: t('suiteLastRun') },
          h('span', { className: 'hv-test-verified' }, draft.lastRun && draft.lastRun.startedAt ? relativeTime(draft.lastRun.startedAt) : t('neverVerified'))),
        h(Field, { label: t('suiteDescription') },
          h(TextInput, { value: draft.description || '', onChange: (event) => patch({ description: event.target.value }) }))),
      h(
        'div',
        { className: 'hv-test-section' },
        h('div', { className: 'hv-step-section-head' }, h(Icon, { name: 'layers', size: 13 }), t('suiteSteps'), h('span', { className: 'hv-hint' }, t('suiteRunHint'))),
        (draft.steps || []).length === 0
          ? h('div', { className: 'hv-rows-empty' }, t('suiteEmptyHint'))
          : (draft.steps || []).map((step, index) => h(
            'div',
            { key: step.id || String(index), className: 'hv-suite-step' },
            h('span', { className: 'hv-step-index' }, String(index + 1)),
            h(Select, { value: stepTarget(step), options: targetOptions, onChange: (event) => changeTarget(index, event.target.value) }),
            h(TextInput, { value: step.name || '', placeholder: t('stepName'), onChange: (event) => setSteps((draft.steps || []).map((item, position) => position === index ? { ...item, name: event.target.value } : item)) }),
            h('label', { className: 'hv-test-check' },
              h('input', { type: 'checkbox', checked: step.enabled !== false, onChange: (event) => setSteps((draft.steps || []).map((item, position) => position === index ? { ...item, enabled: event.target.checked } : item)) }),
              t('stepEnabled')),
            step.enabled === false ? h('span', { className: 'hv-hint hv-step-disabled' }, t('stepDisabledHint')) : null,
            h(TextInput, { className: 'hv-delay-input', type: 'number', min: 0, value: step.delayMs || 0, onChange: (event) => setSteps((draft.steps || []).map((item, position) => position === index ? { ...item, delayMs: Number(event.target.value) || 0 } : item)) }),
            h('button', { type: 'button', className: 'hv-iconbtn', title: t('removeStep'), onClick: () => setSteps((draft.steps || []).filter((item, position) => position !== index)) }, h(Icon, { name: 'trash', size: 14 })),
          )),
        h('div', { className: 'hv-suite-add' },
          h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => addStep('case'), disabled: cases.length === 0 }, h(Icon, { name: 'plus', size: 14 }), t('addSuiteStep')),
          h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => addStep('request'), disabled: requests.length === 0 }, h(Icon, { name: 'plus', size: 14 }), t('addCaseStep'))),
        h('div', { className: 'hv-suite-tag-run' },
          h(TextInput, { value: runTag, placeholder: 'smoke', onChange: (event) => setRunTag(event.target.value) }),
          h('button', { type: 'button', className: 'hv-ghost-btn', disabled: app.running || !draft.id || runTag.trim() === '', onClick: () => app.actions.runSuite({ select: 'tag', tag: runTag.trim() }) }, t('selectByTag'))),
        h('div', { className: 'hv-suite-tag-run' },
          h(Select, { value: runCaseId, options: caseRunOptions, onChange: (event) => setRunCaseId(event.target.value) }),
          h('button', { type: 'button', className: 'hv-ghost-btn', disabled: app.running || !draft.id || runCaseId === '', onClick: () => app.actions.runSuite({ select: 'case', caseId: runCaseId }) }, t('runSelectedCase'))),
      ),
      h(VariablesEditor, { rows: draft.variables || [], onChange: (rows) => patch({ variables: rows }) }),
      h(MemoryNotes, { rows: draft.notes || [], onChange: (rows) => patch({ notes: rows }) }),
      h(TestRunPanel, { run: shownRun, hint: liveRun && (liveRun.status === 'running' || liveRun.status === 'cancelling') ? t('suiteRunning') : t('suiteRunHint') }),
      h(RecentRuns, { runs, onOpen: openRun }),
    ),
  )
}
