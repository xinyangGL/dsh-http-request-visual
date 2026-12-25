import React, { useEffect, useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Modal, Field, TextInput, Select, RowsEditor } from './ui.jsx'

const h = React.createElement

function blankEnvironment(projectId) {
  return { id: '', projectId: projectId || null, name: t('addEnvironment'), variables: [] }
}

export function EnvironmentModal({ app, open, onClose }) {
  const environments = (app.store && Array.isArray(app.store.environments) ? app.store.environments : []).filter((environment) => environment.projectId === null || environment.projectId === app.projectId)
  const activeId = app.activeEnvironmentId || ''

  const [selectedId, setSelectedId] = useState(activeId)
  const [draft, setDraft] = useState(() => findEnv(environments, activeId) || blankEnvironment(app.projectId))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    const found = findEnv(environments, selectedId)
    const variables = found && Array.isArray(found.variables)
      ? found.variables.map((variable) => ({
          ...variable,
          originalKey: variable.key,
          value: variable.masked === true ? '***' : variable.value,
        }))
      : []
    setDraft(found ? { ...found, variables } : blankEnvironment(app.projectId))
  }, [open, selectedId, app.revision])

  if (!open) return null

  const select = (id) => setSelectedId(id)

  const save = async () => {
    if (String(draft.name || '').trim() === '') return
    setBusy(true)
    try {
      if (draft.id === '') {
        const created = await app.actions.createEnvironment({ name: draft.name, projectId: draft.projectId, variables: draft.variables })
        if (created && created.id) setSelectedId(created.id)
      } else {
        await app.actions.updateEnvironment(draft.id, { name: draft.name, variables: draft.variables })
      }
    } finally {
      setBusy(false)
    }
  }

  const create = () => {
    setSelectedId('')
    setDraft(blankEnvironment(app.projectId))
  }

  const remove = async () => {
    if (draft.id === '') return
    if (!window.confirm(t('deleteEnvConfirm'))) return
    await app.actions.deleteEnvironment(draft.id)
    setSelectedId('')
    setDraft(blankEnvironment(app.projectId))
  }

  const activate = async () => {
    if (draft.id === '') return
    await app.actions.activateEnvironment(draft.id)
  }

  return h(Modal, {
    title: t('environments'),
    subtitle: t('variablesHint'),
    onClose,
    width: 860,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: onClose }, t('close')),
      h('div', { className: 'hv-spacer' }),
      draft.id !== '' && draft.id === activeId ? h('span', { className: 'hv-badge hv-badge-soft' }, t('active')) : null,
      draft.id !== '' ? h('button', { type: 'button', className: 'hv-secondary-btn', onClick: activate, disabled: busy }, t('activate')) : null,
      draft.id !== '' ? h('button', { type: 'button', className: 'hv-danger-btn', onClick: remove, disabled: busy }, h(Icon, { name: 'trash', size: 13 }), t('delete')) : null,
      h('button', { type: 'button', className: 'hv-primary-btn', onClick: save, disabled: busy || String(draft.name || '').trim() === '' }, h(Icon, { name: 'save', size: 13 }), t('save'))),
  },
    h('div', { className: 'hv-env-layout' },
      h('div', { className: 'hv-env-list' },
        environments.map((environment) => h(
          'button',
          {
            key: environment.id,
            type: 'button',
            className: 'hv-env-item' + (environment.id === selectedId ? ' hv-env-item-active' : '') + (environment.id === activeId ? ' hv-env-item-current' : ''),
            onClick: () => select(environment.id),
          },
          h('span', { className: 'hv-env-name' }, environment.name),
          h('span', { className: 'hv-env-scope' }, environment.projectId === null ? t('all') : (app.project ? app.project.name : t('project'))),
        )),
        h('button', { type: 'button', className: 'hv-ghost-btn hv-env-add', onClick: create }, h(Icon, { name: 'plus', size: 13 }), t('addEnvironment'))),
      h('div', { className: 'hv-env-editor' },
        h(Field, { label: t('envName') }, h(TextInput, { value: draft.name || '', onChange: (event) => setDraft({ ...draft, name: event.target.value }) })),
        h(Field, { label: t('visibility') }, h(Select, {
          value: draft.projectId === null ? 'global' : 'project',
          options: [{ value: 'project', label: t('project') }, { value: 'global', label: t('all') }],
          onChange: (event) => setDraft({ ...draft, projectId: event.target.value === 'global' ? null : app.projectId }),
        })),
        h('div', { className: 'hv-subhead' }, t('variables')),
        h(RowsEditor, {
          rows: draft.variables || [],
          onChange: (rows) => setDraft({ ...draft, variables: rows }),
          addLabel: t('add'),
          emptyText: t('noEnvironments'),
          columns: [
            { key: 'enabled', header: '', width: '32px', type: 'checkbox', default: true },
            { key: 'key', header: t('key'), placeholder: 'baseUrl' },
            { key: 'value', header: t('value'), placeholder: 'https://api.example.com', wide: true },
            { key: 'secret', header: t('secret'), width: '64px', type: 'checkbox', default: false },
          ],
        }),
        h('div', { className: 'hv-hint' }, t('variablesHint')))
    ))
}

function findEnv(environments, id) {
  return environments.find((environment) => environment.id === id) || null
}
