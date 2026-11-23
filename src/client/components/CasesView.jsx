import React, { useEffect, useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Select, TextInput, Empty, Field, StatusBadge } from './ui.jsx'
import { requestLabel, statusOptions, ContextBar, MemoryNotes, AssertionsEditor, ExtractEditor, VariablesEditor, CaseRowsEditor, MetaFields, TestRunPanel, RecentRuns } from './TestAsset.jsx'
import { formatTags, parseTags, relativeTime } from '../model.js'
import { api } from '../api.js'

const h = React.createElement

export function CasesView({ app }) {
  const draft = app.caseDraft
  const [tagsText, setTagsText] = useState('')
  const [historyRun, setHistoryRun] = useState(null)

  useEffect(() => {
    setTagsText(formatTags(draft && draft.tags))
    setHistoryRun(null)
  }, [app.caseId])

  if (!app.projectId) {
    return h(Empty, { icon: 'layers', title: t('selectProject'), text: t('noProjectsHint') })
  }
  if (!draft) {
    return h(Empty, { icon: 'layers', title: t('noCases'), text: t('noCasesHint') },
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: app.actions.newCase }, h(Icon, { name: 'plus', size: 14 }), t('newCase')))
  }

  const patch = (value) => app.actions.updateCaseDraft(value)
  const requestOptions = [{ value: '', label: t('caseRequest') }].concat(
    (app.requests || []).map((request) => ({ value: request.id, label: requestLabel(request) })),
  )
  const liveRun = app.activeRun && app.activeRun.targetKind === 'case' && app.activeRun.flowId === draft.id ? app.activeRun : null
  const shownRun = liveRun || historyRun
  const runs = (app.testRuns || []).filter((run) => run.targetKind === 'case')

  const openRun = async (runId) => {
    try {
      const out = await api.getRun(runId)
      setHistoryRun(out.run || out)
    } catch (err) {
      app.actions.notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    }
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
          placeholder: t('caseName'),
          onChange: (event) => patch({ name: event.target.value }),
        }),
        h('span', { className: 'hv-hint' }, draft.id || t('unsaved'))),
      h('div', { className: 'hv-test-head-fields' },
        h(TextInput, { className: 'hv-input hv-test-key', value: draft.key || '', placeholder: t('caseKey'), onChange: (event) => patch({ key: event.target.value }) }),
        h(Select, { value: draft.status || 'active', options: statusOptions(), onChange: (event) => patch({ status: event.target.value }) }),
        h(Select, { value: draft.requestId || '', options: requestOptions, onChange: (event) => patch({ requestId: event.target.value }) })),
      h('div', { className: 'hv-flow-head-actions' },
        h('button', { type: 'button', className: 'hv-primary-btn', onClick: app.actions.saveCase, disabled: app.running }, h(Icon, { name: 'save', size: 14 }), t('saveCase')),
        h('button', { type: 'button', className: 'hv-ghost-btn', onClick: app.actions.runCase, disabled: app.running || !draft.id }, h(Icon, { name: 'play', size: 14 }), t('runCase')),
        h('button', { type: 'button', className: 'hv-iconbtn hv-danger', title: t('delete'), disabled: !draft.id, onClick: () => { if (window.confirm(t('deleteCaseConfirm'))) app.actions.removeCase(draft.id) } }, h(Icon, { name: 'trash', size: 15 }))),
    ),
    h(
      'div',
      { className: 'hv-test-body' },
      h('div', { className: 'hv-test-grid' },
        h(Field, { label: t('caseTags'), hint: t('tagsHint') },
          h(TextInput, {
            value: tagsText,
            placeholder: 'auth, smoke',
            onChange: (event) => { setTagsText(event.target.value); patch({ tags: parseTags(event.target.value) }) },
          })),
        h(Field, { label: t('caseLastVerified') },
          h('span', { className: 'hv-test-verified' }, draft.lastVerifiedAt ? relativeTime(draft.lastVerifiedAt) : t('neverVerified'))),
        h(Field, { label: t('caseRequest') },
          h('span', { className: 'hv-test-request' }, (app.requests || []).find((request) => request.id === draft.requestId) ? requestLabel((app.requests || []).find((request) => request.id === draft.requestId)) : t('caseRequestRequired')))),
      h(MetaFields, { draft, onPatch: patch }),
      h(AssertionsEditor, { rows: draft.assertions || [], onChange: (rows) => patch({ assertions: rows }) }),
      h(ExtractEditor, { rows: draft.extract || [], onChange: (rows) => patch({ extract: rows }) }),
      h(VariablesEditor, { rows: draft.variables || [], onChange: (rows) => patch({ variables: rows }) }),
      h(CaseRowsEditor, { rows: draft.rows || [], onChange: (rows) => patch({ rows }) }),
      h(MemoryNotes, { rows: draft.notes || [], onChange: (rows) => patch({ notes: rows }) }),
      h(TestRunPanel, { run: shownRun, hint: liveRun && (liveRun.status === 'running' || liveRun.status === 'cancelling') ? t('caseRunning') : t('caseRunHint') }),
      h(RecentRuns, { runs, onOpen: openRun }),
    ),
  )
}
