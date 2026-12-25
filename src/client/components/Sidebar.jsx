import React, { useMemo, useState } from 'react'
import { t } from '../i18n.js'
import { Icon, MethodBadge, StatusBadge, Empty, TextInput } from './ui.jsx'
import { relativeTime } from '../model.js'

const h = React.createElement

export function Sidebar({ app, onManageEnvironments, onCreateProject }) {
  const mode = app.mode || 'requests'
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState({})

  const collections = app.store ? app.store.collections || [] : []
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const list = app.requests.slice().sort((a, b) => (a.collectionId || '').localeCompare(b.collectionId || '') || (a.order || 0) - (b.order || 0))
    if (needle === '') return list
    return list.filter((item) => String(item.name).toLowerCase().includes(needle) || String(item.url).toLowerCase().includes(needle) || String(item.method).toLowerCase().includes(needle))
  }, [app.requests, search])

  const history = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const list = (app.history || []).map((entry, index) => ({ entry, index }))
    if (needle === '') return list
    return list.filter(({ entry }) => String(entry.method || '').toLowerCase().includes(needle)
      || String(entry.url || '').toLowerCase().includes(needle)
      || String(entry.status === undefined || entry.status === null ? '' : entry.status).includes(needle))
  }, [app.history, search])

  const grouped = useMemo(() => {
    const map = new Map()
    map.set('__none__', [])
    for (const collection of collections) {
      if (collection.projectId === app.projectId) map.set(collection.id, [])
    }
    for (const request of filtered) {
      const key = request.collectionId && map.has(request.collectionId) ? request.collectionId : '__none__'
      map.get(key).push(request)
    }
    return map
  }, [collections, filtered, app.projectId])

  const rename = (request) => {
    let name = request.name
    try {
      const answer = window.prompt(t('renamePrompt'), request.name)
      if (answer === null) return
      if (String(answer).trim() !== '') name = String(answer).trim()
    } catch {
      return
    }
    app.actions.selectRequest(request.id)
    app.actions.updateDraft({ name })
  }

  const remove = (request) => {
    if (!window.confirm(t('deleteConfirm'))) return
    app.actions.removeRequest(request.id)
  }

  return h(
    'aside',
    { className: 'hv-sidebar' },
    h(
      'div',
      { className: 'hv-sidebar-head' },
      h(
        'div',
        { className: 'hv-segment hv-segment-six', role: 'tablist' },
        h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'requests', className: 'hv-segment-btn' + (mode === 'requests' ? ' hv-segment-active' : ''), onClick: () => app.actions.selectMode('requests') }, t('requests'), h('span', { className: 'hv-count' }, String(app.requests.length))),
        h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'flows', className: 'hv-segment-btn' + (mode === 'flows' ? ' hv-segment-active' : ''), onClick: () => app.actions.selectMode('flows') }, t('flows'), h('span', { className: 'hv-count' }, String(app.flows.length))),
        h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'cases', className: 'hv-segment-btn' + (mode === 'cases' ? ' hv-segment-active' : ''), onClick: () => app.actions.selectMode('cases') }, t('cases'), h('span', { className: 'hv-count' }, String((app.cases || []).length))),
        h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'suites', className: 'hv-segment-btn' + (mode === 'suites' ? ' hv-segment-active' : ''), onClick: () => app.actions.selectMode('suites') }, t('suites'), h('span', { className: 'hv-count' }, String((app.suites || []).length))),
        h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'reports', className: 'hv-segment-btn' + (mode === 'reports' ? ' hv-segment-active' : ''), onClick: () => app.actions.selectMode('reports') }, t('reports'), h('span', { className: 'hv-count' }, String((app.testRuns || []).length))),
        h('button', { type: 'button', role: 'tab', 'aria-selected': mode === 'history', className: 'hv-segment-btn' + (mode === 'history' ? ' hv-segment-active' : ''), onClick: () => app.actions.selectMode('history') }, t('history'), h('span', { className: 'hv-count' }, String(app.history.length))),
      ),
      h(
        'div',
        { className: 'hv-sidebar-tools' },
        mode === 'flows'
          ? h('div', { className: 'hv-hint hv-flow-tools-hint' }, t('flowHint'))
          : mode === 'cases'
            ? h('div', { className: 'hv-hint hv-flow-tools-hint' }, t('noCasesHint'))
            : mode === 'suites'
              ? h('div', { className: 'hv-hint hv-flow-tools-hint' }, t('noSuitesHint'))
              : mode === 'reports'
                ? null
                : h('div', { className: 'hv-search' }, h(Icon, { name: 'search', size: 14 }), h(TextInput, { value: search, placeholder: t('searchPlaceholder'), onChange: (event) => setSearch(event.target.value) })),
        mode === 'reports' ? null : h('button', {
          type: 'button',
          className: 'hv-iconbtn hv-iconbtn-primary',
          title: mode === 'flows' ? t('newFlow') : mode === 'cases' ? t('newCase') : mode === 'suites' ? t('newSuite') : t('newRequest'),
          onClick: mode === 'flows' ? app.actions.newFlow : mode === 'cases' ? app.actions.newCase : mode === 'suites' ? app.actions.newSuite : app.actions.newRequest,
        }, h(Icon, { name: 'plus' })),
      ),
    ),
    !app.project
      ? h(Empty, { icon: 'folder', title: t('noProject'), text: t('projectPathHint') },
        h('button', { type: 'button', className: 'hv-primary-btn', onClick: onCreateProject }, h(Icon, { name: 'plus', size: 14 }), t('createProject')))
      : mode === 'requests'
        ? h(
          'div',
          { className: 'hv-list' },
          filtered.length === 0
            ? h(Empty, { icon: 'layers', title: t('noRequests'), text: t('selectRequestHint') })
            : Array.from(grouped.entries()).map(([key, list]) => {
              if (list.length === 0) return null
              const collection = collections.find((item) => item.id === key)
              const isCollapsed = collapsed[key] === true
              return h(
                'div',
                { key, className: 'hv-group' },
                h(
                  'button',
                  { type: 'button', className: 'hv-group-head', onClick: () => setCollapsed({ ...collapsed, [key]: !isCollapsed }) },
                  h(Icon, { name: isCollapsed ? 'chevronRight' : 'chevronDown', size: 12 }),
                  h('span', { className: 'hv-group-name' }, collection ? collection.name : t('all')),
                  h('span', { className: 'hv-count' }, String(list.length)),
                ),
                isCollapsed ? null : list.map((request) => h(
                  'div',
                  {
                    key: request.id,
                    className: 'hv-request' + (request.id === app.requestId ? ' hv-request-active' : ''),
                    onClick: () => app.actions.selectRequest(request.id),
                    onKeyDown: (event) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      app.actions.selectRequest(request.id)
                    },
                    role: 'button',
                    tabIndex: 0,
                  },
                  h(MethodBadge, { method: request.method }),
                  h('div', { className: 'hv-request-main' },
                    h('div', { className: 'hv-request-name' }, request.name),
                    h('div', { className: 'hv-request-url' }, request.url)),
                  h('div', { className: 'hv-request-actions' },
                    h('button', { type: 'button', className: 'hv-iconbtn', title: t('edit'), onClick: (event) => { event.stopPropagation(); rename(request) } }, h(Icon, { name: 'edit', size: 13 })),
                    h('button', { type: 'button', className: 'hv-iconbtn', title: t('duplicate'), onClick: (event) => { event.stopPropagation(); app.actions.duplicateRequest(request.id) } }, h(Icon, { name: 'copy', size: 13 })),
                    h('button', { type: 'button', className: 'hv-iconbtn hv-iconbtn-danger', title: t('delete'), onClick: (event) => { event.stopPropagation(); remove(request) } }, h(Icon, { name: 'trash', size: 13 }))),
                )),
              )
            }),
        )
        : mode === 'flows'
          ? h(
            'div',
            { className: 'hv-list' },
            app.flows.length === 0
              ? h(Empty, { icon: 'layers', title: t('noFlows'), text: t('noFlowsHint') })
              : app.flows.map((flow) => h(
                'div',
                { key: flow.id, className: 'hv-flow' + (flow.id === app.flowId ? ' hv-flow-active' : ''), onClick: () => app.actions.selectFlow(flow.id), role: 'button', tabIndex: 0, onKeyDown: (event) => { if (event.target !== event.currentTarget) return; if (event.key !== 'Enter' && event.key !== ' ') return; event.preventDefault(); app.actions.selectFlow(flow.id) } },
                h('div', { className: 'hv-flow-top' },
                  h('span', { className: 'hv-flow-name' }, flow.name),
                  h('span', { className: 'hv-count' }, t('stepCount', { n: flow.steps.length }))),
                flow.description ? h('div', { className: 'hv-flow-desc' }, flow.description) : null,
                h('div', { className: 'hv-flow-foot' },
                  h('span', { className: 'hv-flow-flag' }, flow.stopOnFailure ? t('stopOnFailure') : ''),
                  h('button', {
                    type: 'button',
                    className: 'hv-iconbtn hv-iconbtn-danger',
                    title: t('delete'),
                    onClick: (event) => {
                      event.stopPropagation()
                      if (window.confirm(t('deleteConfirm'))) app.actions.removeFlow(flow.id)
                    },
                  }, h(Icon, { name: 'trash', size: 13 }))),
              )),
          )
          : mode === 'cases'
            ? h(
              'div',
              { className: 'hv-list' },
              (app.cases || []).length === 0
                ? h(Empty, { icon: 'layers', title: t('noCases'), text: t('noCasesHint') })
                : (app.cases || []).map((testCase) => {
                  const request = (app.requests || []).find((item) => item.id === testCase.requestId)
                  return h(
                    'div',
                    { key: testCase.id, className: 'hv-flow' + (testCase.id === app.caseId ? ' hv-flow-active' : ''), onClick: () => app.actions.selectCase(testCase.id), role: 'button', tabIndex: 0, onKeyDown: (event) => { if (event.target !== event.currentTarget) return; if (event.key !== 'Enter' && event.key !== ' ') return; event.preventDefault(); app.actions.selectCase(testCase.id) } },
                    h('div', { className: 'hv-flow-top' },
                      h('span', { className: 'hv-flow-name' }, testCase.name),
                      h('span', { className: 'hv-badge hv-badge-soft' }, t('status' + String(testCase.status || 'active').charAt(0).toUpperCase() + String(testCase.status || 'active').slice(1)))),
                    h('div', { className: 'hv-flow-desc' }, request ? request.name : t('caseRequestRequired')),
                    h('div', { className: 'hv-flow-foot' },
                      h('span', { className: 'hv-flow-flag' }, (testCase.tags || []).join(' · ')),
                      h('button', {
                        type: 'button',
                        className: 'hv-iconbtn hv-iconbtn-danger',
                        title: t('delete'),
                        onClick: (event) => {
                          event.stopPropagation()
                          if (window.confirm(t('deleteCaseConfirm'))) app.actions.removeCase(testCase.id)
                        },
                      }, h(Icon, { name: 'trash', size: 13 }))),
                  )
                }),
            )
            : mode === 'suites'
              ? h(
                'div',
                { className: 'hv-list' },
                (app.suites || []).length === 0
                  ? h(Empty, { icon: 'layers', title: t('noSuites'), text: t('noSuitesHint') })
                  : (app.suites || []).map((suite) => h(
                    'div',
                    { key: suite.id, className: 'hv-flow' + (suite.id === app.suiteId ? ' hv-flow-active' : ''), onClick: () => app.actions.selectSuite(suite.id), role: 'button', tabIndex: 0, onKeyDown: (event) => { if (event.target !== event.currentTarget) return; if (event.key !== 'Enter' && event.key !== ' ') return; event.preventDefault(); app.actions.selectSuite(suite.id) } },
                    h('div', { className: 'hv-flow-top' },
                      h('span', { className: 'hv-flow-name' }, suite.name),
                      h('span', { className: 'hv-count' }, t('stepCount', { n: (suite.steps || []).length }))),
                    suite.description ? h('div', { className: 'hv-flow-desc' }, suite.description) : null,
                    h('div', { className: 'hv-flow-foot' },
                      h('span', { className: 'hv-flow-flag' }, suite.lastRun && suite.lastRun.status ? suite.lastRun.status : ''),
                      h('button', {
                        type: 'button',
                        className: 'hv-iconbtn hv-iconbtn-danger',
                        title: t('delete'),
                        onClick: (event) => {
                          event.stopPropagation()
                          if (window.confirm(t('deleteSuiteConfirm'))) app.actions.removeSuite(suite.id)
                        },
                      }, h(Icon, { name: 'trash', size: 13 }))),
                  )),
              )
              : mode === 'reports'
                ? h(
                  'div',
                  { className: 'hv-list' },
                  h('div', { className: 'hv-hint hv-flow-tools-hint' }, t('reportHint')),
                )
                : h(
          'div',
          { className: 'hv-list' },
          app.history.length === 0
            ? h(Empty, { icon: 'history', title: t('noHistory'), text: t('historyHint') })
            : history.map(({ entry, index }) => h(
              'div',
              { key: entry.id || 'history-' + index, className: 'hv-history', onClick: () => app.actions.loadFromHistory(entry), role: 'button', tabIndex: 0, onKeyDown: (event) => { if (event.target !== event.currentTarget) return; if (event.key !== 'Enter' && event.key !== ' ') return; event.preventDefault(); app.actions.loadFromHistory(entry) } },
              h('div', { className: 'hv-history-top' },
                h(MethodBadge, { method: entry.method }),
                h(StatusBadge, { status: entry.status }),
                h('span', { className: 'hv-history-time' }, relativeTime(entry.createdAt || entry.at || '')),
                h('span', { className: 'hv-badge hv-badge-soft' }, entry.source === 'agent' ? t('agentBadge') : t('panelBadge'))),
              h('div', { className: 'hv-history-url' }, entry.url),
              h('div', { className: 'hv-history-foot' },
                h('span', null, (entry.ms || 0) + ' ms'),
                h('button', { type: 'button', className: 'hv-link-btn', onClick: (event) => { event.stopPropagation(); app.actions.promote(entry.id) } }, t('promote'))),
            )),
        ),
    h(
      'div',
      { className: 'hv-sidebar-foot' },
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: onManageEnvironments }, h(Icon, { name: 'settings', size: 14 }), t('environments')),
      mode === 'history' && app.history.length > 0
        ? h('button', { type: 'button', className: 'hv-ghost-btn hv-danger-text', onClick: () => { if (window.confirm(t('clearHistoryConfirm'))) app.actions.clearHistory() } }, t('clearHistory'))
        : mode === 'flows' && app.flowId !== '' && app.flowRuns.length > 0
          ? h('button', { type: 'button', className: 'hv-ghost-btn hv-danger-text', onClick: () => { if (window.confirm(t('clearRunsConfirm'))) app.actions.clearFlowRuns() } }, t('clearRuns'))
          : null,
    ),
  )
}
