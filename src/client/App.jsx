import React, { useState } from 'react'
import { t } from './i18n.js'
import { useApp } from './state.js'
import { api } from './api.js'
import { Sidebar } from './components/Sidebar.jsx'
import { RequestEditor } from './components/RequestEditor.jsx'
import { ResponsePanel } from './components/ResponsePanel.jsx'
import { FlowEditor } from './components/FlowEditor.jsx'
import { FlowRunPanel } from './components/FlowRunPanel.jsx'
import { GraphWorkspace } from './components/GraphWorkspace.jsx'
import { SuggestionsModal } from './components/SuggestionsModal.jsx'
import { CasesView } from './components/CasesView.jsx'
import { SuitesView } from './components/SuitesView.jsx'
import { ReportsView } from './components/ReportsView.jsx'
import { EnvironmentModal } from './components/EnvironmentModal.jsx'
import { Icon, Modal, Field, TextInput, Select, Toast, Spinner } from './components/ui.jsx'
import { fromServer } from './model.js'

const h = React.createElement

export function App() {
  const app = useApp()
  const [envOpen, setEnvOpen] = useState(false)
  const [projectOpen, setProjectOpen] = useState(false)
  const [curlOpen, setCurlOpen] = useState(false)
  const [postmanOpen, setPostmanOpen] = useState(false)
  const [suggestOpen, setSuggestOpen] = useState(false)

  if (app.booting) {
    return h('div', { className: 'hv-app hv-app-center' }, h(Spinner, { label: t('loading') }))
  }

  const projectOptions = app.projects.map((project) => {
    const status = project.status === 'unbound'
      ? t('spaceUnbound')
      : project.status === 'missing'
        ? t('spaceMissing')
        : project.status === 'conflict'
          ? t('spaceConflict')
          : ''
    return { value: project.id, label: status === '' ? project.name : project.name + ' · ' + status }
  })
  const environmentOptions = (app.environments || []).map((environment) => ({ value: environment.id, label: environment.name }))

  return h(
    'div',
    { className: 'hv-app' },
    h(
      'header',
      { className: 'hv-topbar' },
      h('div', { className: 'hv-brand' }, h(Icon, { name: 'server', size: 18 }), h('span', null, t('title'))),
      h('div', { className: 'hv-project' },
        h(Select, {
          className: 'hv-project-select',
          value: app.projectId || '',
          options: [{ value: '', label: t('spaceSelect') }].concat(projectOptions),
          onChange: (event) => app.actions.selectProject(event.target.value),
        }),
        h('button', { type: 'button', className: 'hv-iconbtn', title: t('createProject'), onClick: () => setProjectOpen(true) }, h(Icon, { name: 'plus', size: 14 })),
        h('button', {
          type: 'button',
          className: 'hv-iconbtn hv-iconbtn-danger',
          title: t('deleteSpace'),
          disabled: !app.projectId,
          onClick: () => {
            if (!app.projectId) return
            if (window.confirm(t('deleteProjectConfirm'))) app.actions.deleteProject(app.projectId)
          },
        }, h(Icon, { name: 'trash', size: 14 })),
      ),
      h('div', { className: 'hv-topbar-spacer' }),
      h('div', { className: 'hv-env' },
        h(Select, {
          className: 'hv-env-select',
          value: app.activeEnvironmentId || '',
          options: [{ value: '', label: t('environment') }].concat(environmentOptions),
          onChange: (event) => { if (event.target.value) app.actions.activateEnvironment(event.target.value) },
        }),
        h('button', { type: 'button', className: 'hv-iconbtn', title: t('environments'), onClick: () => setEnvOpen(true) }, h(Icon, { name: 'settings', size: 14 })),
      ),
      h('div', { className: 'hv-topbar-actions' },
        h('button', {
          type: 'button',
          className: 'hv-ghost-btn',
          disabled: !app.projectId,
          title: t('suggestionsHint'),
          onClick: () => setSuggestOpen(true),
        }, h(Icon, { name: 'info', size: 13 }), t('suggestions')),
        h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => setCurlOpen(true) }, h(Icon, { name: 'terminal', size: 13 }), t('curlImport')),
        h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => setPostmanOpen(true) }, h(Icon, { name: 'upload', size: 13 }), t('importPostman')),
        h('button', { type: 'button', className: 'hv-iconbtn', title: t('refresh'), onClick: app.actions.refresh }, h(Icon, { name: 'refresh', size: 14 })),
      ),
    ),
    app.error
      ? h('div', { className: 'hv-error-bar' }, h(Icon, { name: 'alert', size: 14 }), String(app.error),
        h('button', { type: 'button', className: 'hv-link-btn', onClick: app.actions.refresh }, t('retry')))
      : null,
    h(
      'div',
      { className: 'hv-body' },
      h(Sidebar, { app, onManageEnvironments: () => setEnvOpen(true), onCreateProject: () => setProjectOpen(true) }),
      h('div', { className: 'hv-main' },
        app.mode === 'cases'
          ? h('div', { className: 'hv-test-main' }, h(CasesView, { app }))
          : app.mode === 'suites'
            ? h('div', { className: 'hv-test-main' }, h(SuitesView, { app }))
            : app.mode === 'reports'
              ? h('div', { className: 'hv-test-main' }, h(ReportsView, { app }))
              : app.mode === 'graph'
          ? h(GraphWorkspace, { app })
          : app.mode === 'flows'
            ? [
              h('div', { key: 'upper', className: 'hv-main-upper hv-flow-upper' }, h(FlowEditor, { app })),
              h('div', { key: 'lower', className: 'hv-main-lower hv-flow-lower' }, h(FlowRunPanel, { app, key: app.activeRun ? app.activeRun.id : 'no-run' })),
            ]
            : [
              h('div', { key: 'upper', className: 'hv-main-upper' }, h(RequestEditor, { app })),
              h('div', { key: 'lower', className: 'hv-main-lower' }, h(ResponsePanel, { app })),
            ],
      ),
    ),
    h(EnvironmentModal, { app, open: envOpen, onClose: () => setEnvOpen(false) }),
    h(ProjectModal, { app, open: projectOpen, onClose: () => setProjectOpen(false) }),
    h(CurlModal, { app, open: curlOpen, onClose: () => setCurlOpen(false) }),
    h(PostmanModal, { app, open: postmanOpen, onClose: () => setPostmanOpen(false) }),
    h(SuggestionsModal, { app, open: suggestOpen, onClose: () => setSuggestOpen(false) }),
    h(Toast, { toast: app.toast }),
  )
}

function ProjectModal({ app, open, onClose }) {
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open) return null
  const submit = async () => {
    const target = path.trim()
    if (target === '') return
    setBusy(true)
    try {
      const created = await app.actions.createProject(target, name.trim() === '' ? undefined : name.trim())
      if (created) {
        setPath('')
        setName('')
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }
  return h(Modal, {
    title: t('createProject'),
    subtitle: t('projectPathHint'),
    onClose,
    width: 620,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: onClose }, t('cancel')),
      h('div', { className: 'hv-spacer' }),
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: submit, disabled: busy || path.trim() === '' }, t('create'))),
  },
    h(Field, { label: t('projectPath') }, h(TextInput, { value: path, placeholder: 'C:/workspace/my-api', onChange: (event) => setPath(event.target.value) })),
    h(Field, { label: t('projectName') }, h(TextInput, { value: name, placeholder: t('projectAuto'), onChange: (event) => setName(event.target.value) })))
}

function CurlModal({ app, open, onClose }) {
  const [command, setCommand] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open) return null
  const submit = async () => {
    if (command.trim() === '') return
    setBusy(true)
    try {
      const out = await api.parseCurl(command)
      const request = out.request || out
      app.actions.updateDraft({ ...fromServer({ ...request, projectId: app.projectId }), id: '', name: request.name || 'Imported' })
      app.actions.notify(t('savedAs'))
      setCommand('')
      onClose()
    } catch (err) {
      app.actions.notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    } finally {
      setBusy(false)
    }
  }
  return h(Modal, {
    title: t('curlImport'),
    onClose,
    width: 720,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: onClose }, t('cancel')),
      h('div', { className: 'hv-spacer' }),
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: submit, disabled: busy || command.trim() === '' }, t('apply'))),
  }, h('textarea', {
    className: 'hv-textarea hv-mono',
    rows: 8,
    spellCheck: false,
    placeholder: "curl -X POST 'https://api.example.com/users' -H 'Content-Type: application/json' -d '{\"name\":\"demo\"}'",
    value: command,
    onChange: (event) => setCommand(event.target.value),
  }))
}

function PostmanModal({ app, open, onClose }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  if (!open) return null
  const submit = async () => {
    if (text.trim() === '' || !app.projectId) {
      if (!app.projectId) app.actions.notify(t('selectProjectFirst'), 'warn')
      return
    }
    setBusy(true)
    try {
      const out = await api.importPostman(text, app.projectId)
      app.actions.notify(t('created') + ': ' + (out.imported || 0))
      setText('')
      await app.actions.refresh()
      onClose()
    } catch (err) {
      app.actions.notify(err && err.message ? err.message : t('errorGeneric'), 'error')
    } finally {
      setBusy(false)
    }
  }
  return h(Modal, {
    title: t('importPostman'),
    subtitle: 'Postman Collection v2 JSON',
    onClose,
    width: 720,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: onClose }, t('cancel')),
      h('div', { className: 'hv-spacer' }),
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: submit, disabled: busy || text.trim() === '' }, t('apply'))),
  }, h('textarea', {
    className: 'hv-textarea hv-mono',
    rows: 12,
    spellCheck: false,
    placeholder: '{ "info": { "name": "Demo" }, "item": [] }',
    value: text,
    onChange: (event) => setText(event.target.value),
  }))
}
