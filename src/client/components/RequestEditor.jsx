import React, { useEffect, useMemo, useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Select, TextInput, Tabs, RowsEditor, Field, Empty } from './ui.jsx'
import { METHODS, BODY_TYPES, AUTH_TYPES, ASSERTION_TYPES, ASSERTION_OPS, methodTone, formatTags, parseTags, relativeTime } from '../model.js'
import { MemoryNotes, statusOptions, OP_LABELS } from './TestAsset.jsx'

const h = React.createElement

const BODY_LABELS = { none: 'none', json: 'json', text: 'text', xml: 'xml', urlencoded: 'urlencoded', formdata: 'formdata', binary: 'binary' }
const ASSERTION_LABELS = { status: 'assertionStatus', json: 'assertionJson', body: 'assertionBody', header: 'assertionHeader', time: 'assertionTime' }
function optionsOf(values, labels, fallback) {
  return values.map((value) => ({ value, label: labels[value] ? t(labels[value]) : String(value).toUpperCase() }))
}

export function RequestEditor({ app }) {
  const [tab, setTab] = useState('params')
  const [showMeta, setShowMeta] = useState(false)
  const [tagsText, setTagsText] = useState('')
  const draft = app.draft
  const actions = app.actions

  useEffect(() => {
    setTagsText(formatTags(draft && draft.tags))
  }, [app.requestId])

  const bodyOptions = useMemo(() => BODY_TYPES.map((value) => ({ value, label: t(BODY_LABELS[value] || value) })), [])
  const assertionTypeOptions = useMemo(() => ASSERTION_TYPES.map((value) => ({ value, label: t(ASSERTION_LABELS[value]) })), [])
  const opOptions = useMemo(() => ASSERTION_OPS.map((value) => ({ value, label: t(OP_LABELS[value] || value) })), [])
  const authOptions = useMemo(() => AUTH_TYPES.map((value) => ({ value, label: value === 'none' ? t('none') : value === 'bearer' ? t('bearer') : value === 'basic' ? t('basic') : t('apiKey') })), [])
  const collections = (app.store && app.store.collections ? app.store.collections : []).filter((item) => item.projectId === app.projectId)
  const collectionOptions = [{ value: '', label: t('all') }].concat(collections.map((item) => ({ value: item.id, label: item.name })))

  const setRows = (key, rows) => actions.updateDraft({ [key]: rows })
  const setBody = (patch) => actions.updateDraft({ body: { ...draft.body, ...patch } })
  const setAuth = (patch) => actions.updateDraft({ auth: { ...draft.auth, ...patch } })

  const enabled = (rows) => (Array.isArray(rows) ? rows.filter((row) => row.enabled !== false && String(row.key || '').trim() !== '').length : 0)

  const tabs = [
    { key: 'params', label: t('params'), count: enabled(draft.params) },
    { key: 'headers', label: t('headers'), count: enabled(draft.headers) },
    { key: 'body', label: t('body'), count: draft.body.type !== 'none' ? 1 : 0 },
    { key: 'auth', label: t('auth'), count: draft.auth.type !== 'none' ? 1 : 0 },
    { key: 'variables', label: t('variables'), count: enabled(draft.variables) },
    { key: 'assertions', label: t('assertions'), count: enabled(draft.assertions) },
  ]

  const blank = app.requestId === '' && app.dirty !== true && !app.response
    && String(draft.url || '').trim() === '' && String(draft.name || '').trim() === ''

  if (blank) {
    return h('section', { className: 'hv-editor hv-editor-empty' },
      h(Empty, { icon: 'layers', title: t('noRequestSelected'), text: t('noRequestSelectedHint') },
        h('button', { type: 'button', className: 'hv-primary-btn', onClick: actions.newRequest },
          h(Icon, { name: 'plus', size: 14 }), t('newRequest'))))
  }

  return h(
    'section',
    { className: 'hv-editor' },
    h(
      'div',
      { className: 'hv-sendbar' },
      h('span', { className: methodTone(draft.method) + ' hv-method-select-wrap' },
        h(Select, {
          className: 'hv-method-select',
          value: draft.method,
          options: METHODS.map((method) => ({ value: method, label: method })),
          onChange: (event) => actions.updateDraft({ method: event.target.value }),
        })),
      h('div', { className: 'hv-url' },
        h(TextInput, {
          value: draft.url,
          placeholder: t('urlPlaceholder'),
          spellCheck: false,
          onChange: (event) => actions.updateDraft({ url: event.target.value }),
          onKeyDown: (event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || event.altKey)) actions.send()
          },
        })),
      h('button', {
        type: 'button',
        className: 'hv-primary-btn hv-send-btn' + (app.sending ? ' hv-send-cancel' : ''),
        title: app.sending ? t('cancelSend') : (String(draft.url).trim() === '' ? t('urlRequiredHint') : ''),
        disabled: !app.sending && String(draft.url).trim() === '',
        onClick: app.sending ? actions.cancelSend : actions.send,
      }, h(Icon, { name: app.sending ? 'close' : 'send', size: 14 }), app.sending ? t('cancelSend') : t('send')),
      h('button', { type: 'button', className: 'hv-secondary-btn', disabled: app.sending || String(draft.url).trim() === '', onClick: actions.save }, h(Icon, { name: 'save', size: 14 }), t('save')),
    ),
    String(draft.url).trim() === ''
      ? h('div', { className: 'hv-send-hint' }, t('urlRequiredHint'))
      : null,
    h(
      'div',
      { className: 'hv-metabar' },
      h(TextInput, {
        className: 'hv-name-input',
        value: draft.name,
        placeholder: t('namePlaceholder'),
        onChange: (event) => actions.updateDraft({ name: event.target.value }),
      }),
      draft.visibility === 'shared' ? h('span', { className: 'hv-badge hv-badge-soft' }, t('shared')) : null,
      collectionOptions.length > 1
        ? h(Select, {
          className: 'hv-collection-select',
          value: draft.collectionId || '',
          options: collectionOptions,
          onChange: (event) => actions.updateDraft({ collectionId: event.target.value === '' ? null : event.target.value }),
        })
        : null,
      app.dirty ? h('span', { className: 'hv-badge hv-badge-dirty' }, t('unsaved')) : null,
      h('button', { type: 'button', className: 'hv-ghost-btn hv-meta-toggle', onClick: () => setShowMeta(!showMeta) },
        h(Icon, { name: showMeta ? 'chevronDown' : 'chevronRight', size: 12 }), t('metaDoc')),
    ),
    showMeta
      ? h(
        'div',
        { className: 'hv-metafields' },
        h(Field, { label: t('purpose') }, h(TextInput, { value: draft.purpose || '', onChange: (event) => actions.updateDraft({ purpose: event.target.value }) })),
        h(Field, { label: t('expectation') }, h(TextInput, { value: draft.expectation || '', onChange: (event) => actions.updateDraft({ expectation: event.target.value }) })),
        h(Field, { label: t('visibility') }, h(Select, {
          value: draft.visibility || 'private',
          options: [{ value: 'private', label: t('private') }, { value: 'shared', label: t('shared') }],
          onChange: (event) => actions.updateDraft({ visibility: event.target.value }),
        })),
        h(Field, { label: t('description') }, h(TextInput, { value: draft.description || '', onChange: (event) => actions.updateDraft({ description: event.target.value }) })),
        h(Field, { label: t('caseKey') }, h(TextInput, { value: draft.key || '', placeholder: 'login', onChange: (event) => actions.updateDraft({ key: event.target.value }) })),
        h(Field, { label: t('caseTags'), hint: t('tagsHint') }, h(TextInput, {
          value: tagsText,
          placeholder: 'auth, smoke',
          onChange: (event) => { setTagsText(event.target.value); actions.updateDraft({ tags: parseTags(event.target.value) }) },
        })),
        h(Field, { label: t('caseStatus') }, h(Select, {
          value: draft.status || 'active',
          options: statusOptions(),
          onChange: (event) => actions.updateDraft({ status: event.target.value }),
        })),
        h(Field, { label: t('caseLastVerified') }, h('span', { className: 'hv-test-verified' }, draft.lastVerifiedAt ? relativeTime(draft.lastVerifiedAt) : t('neverVerified'))),
        h(Field, { label: t('testRuns') }, h('span', { className: 'hv-hint' }, draft.stats && draft.stats.runs > 0
          ? String(draft.stats.runs) + ' · p95 ' + String(draft.stats.p95Ms || 0) + ' ms' + (draft.stats.failed > 0 ? ' · ' + t('runFailedCount', { n: draft.stats.failed }) : '')
          : t('noTestRuns'))),
        h(Field, { label: t('contract'), hint: t('contractHint'), wide: true }, h('textarea', {
          className: 'hv-textarea',
          rows: 8,
          maxLength: 20000,
          spellCheck: false,
          value: draft.contract || '',
          placeholder: t('contractPlaceholder'),
          onChange: (event) => actions.updateDraft({ contract: event.target.value }),
        })),
        h('div', { className: 'hv-field-wide' }, h(MemoryNotes, { rows: draft.notes || [], onChange: (rows) => actions.updateDraft({ notes: rows }) })),
      )
      : null,
    h(Tabs, { tabs, value: tab, onChange: setTab }),
    h(
      'div',
      { className: 'hv-tabpane' },
      tab === 'params'
        ? h(RowsEditor, {
          rows: draft.params,
          onChange: (rows) => setRows('params', rows),
          addLabel: t('add'),
          emptyText: t('params') + ' — ?key=value',
          columns: [
            { key: 'enabled', header: '', width: '32px', type: 'checkbox', default: true },
            { key: 'key', header: t('key'), placeholder: 'key' },
            { key: 'value', header: t('value'), placeholder: 'value', wide: true },
          ],
        })
        : null,
      tab === 'headers'
        ? h('div', null,
          h(RowsEditor, {
            rows: draft.headers,
            onChange: (rows) => setRows('headers', rows),
            addLabel: t('add'),
            emptyText: 'Content-Type, Authorization …',
            columns: [
              { key: 'enabled', header: '', width: '32px', type: 'checkbox', default: true },
              { key: 'key', header: t('key'), placeholder: 'Content-Type' },
              { key: 'value', header: t('value'), placeholder: 'application/json', wide: true },
            ],
          }),
          h('div', { className: 'hv-hint' }, t('variablesHint')))
        : null,
      tab === 'body' ? renderBody(draft, bodyOptions, setBody, actions.notify) : null,
      tab === 'auth' ? renderAuth(draft, authOptions, setAuth) : null,
      tab === 'variables'
        ? h('div', null,
          h(RowsEditor, {
            rows: draft.variables,
            onChange: (rows) => setRows('variables', rows),
            addLabel: t('add'),
            emptyText: '{{baseUrl}}',
            columns: [
              { key: 'enabled', header: '', width: '32px', type: 'checkbox', default: true },
              { key: 'key', header: t('key'), placeholder: 'baseUrl' },
              { key: 'value', header: t('value'), placeholder: 'https://api.example.com', wide: true },
              { key: 'secret', header: t('secret'), width: '64px', type: 'checkbox', default: false },
            ],
          }),
          h('div', { className: 'hv-hint' }, t('variablesHint')))
        : null,
      tab === 'assertions'
        ? h('div', null,
          h(RowsEditor, {
            rows: draft.assertions,
            onChange: (rows) => setRows('assertions', rows),
            addLabel: t('add'),
            emptyText: t('assertionsEmpty'),
            columns: [
              { key: 'type', header: t('type'), width: '110px', type: 'select', options: assertionTypeOptions },
              { key: 'op', header: '', width: '96px', type: 'select', options: opOptions },
              { key: 'path', header: 'JSON path', placeholder: '$.data.id' },
              { key: 'header', header: 'Header', placeholder: 'content-type' },
              { key: 'expected', header: t('expected'), placeholder: '200', wide: true },
              { key: 'enabled', header: t('stepEnabled'), width: '56px', type: 'checkbox', default: true },
            ],
          }),
          h('div', { className: 'hv-hint' }, t('assertionsHint')))
        : null,
    ),
  )
}

function renderBody(draft, bodyOptions, setBody, notify) {
  const body = draft.body
  return h(
    'div',
    { className: 'hv-body' },
    h('div', { className: 'hv-body-head' },
      h('span', { className: 'hv-field-label' }, t('bodyType')),
      h(Select, { value: body.type, options: bodyOptions, onChange: (event) => setBody({ type: event.target.value }) }),
      body.type === 'binary' ? h('span', { className: 'hv-hint' }, 'base64') : null),
    body.type === 'none'
      ? h('div', { className: 'hv-hint hv-body-none' }, t('none'))
      : body.type === 'urlencoded' || body.type === 'formdata'
        ? h(RowsEditor, {
          rows: body.type === 'urlencoded' ? body.urlencoded : body.formdata,
          onChange: (rows) => setBody(body.type === 'urlencoded' ? { urlencoded: rows } : { formdata: rows }),
          addLabel: t('add'),
          emptyText: t('form'),
          columns: [
            { key: 'enabled', header: '', width: '32px', type: 'checkbox', default: true },
            { key: 'key', header: t('key'), placeholder: 'key' },
            { key: 'value', header: t('value'), placeholder: 'value', wide: true },
          ],
        })
        : h('textarea', {
          className: 'hv-textarea hv-mono',
          rows: 12,
          spellCheck: false,
          placeholder: body.type === 'json' ? '{"key": "value"}' : body.type === 'xml' ? '<root />' : '',
          value: body.type === 'binary' ? body.binaryBase64 || '' : body.raw || '',
          onChange: (event) => setBody(body.type === 'binary' ? { binaryBase64: event.target.value } : { raw: event.target.value }),
        }),
    body.type === 'json'
      ? h('button', {
        type: 'button',
        className: 'hv-ghost-btn hv-format-btn',
        onClick: () => {
          try {
            setBody({ raw: JSON.stringify(JSON.parse(body.raw || '{}'), null, 2) })
          } catch {
            notify(t('invalidJson'), 'warn')
          }
        },
      }, t('pretty'))
      : null,
  )
}

function renderAuth(draft, authOptions, setAuth) {
  const auth = draft.auth
  return h(
    'div',
    { className: 'hv-auth' },
    h(Field, { label: t('auth') },
      h(Select, { value: auth.type, options: authOptions, onChange: (event) => setAuth({ type: event.target.value }) })),
    auth.type === 'none'
      ? h('div', { className: 'hv-hint' }, t('none'))
      : auth.type === 'bearer'
        ? h(Field, { label: t('token') }, h(TextInput, { type: 'password', value: auth.token || '', placeholder: '{{token}}', onChange: (event) => setAuth({ token: event.target.value }) }))
        : auth.type === 'basic'
          ? h('div', { className: 'hv-auth-grid' },
            h(Field, { label: t('username') }, h(TextInput, { value: auth.username || '', onChange: (event) => setAuth({ username: event.target.value }) })),
            h(Field, { label: t('password') }, h(TextInput, { type: 'password', value: auth.password || '', onChange: (event) => setAuth({ password: event.target.value }) })))
          : h('div', { className: 'hv-auth-grid' },
            h(Field, { label: t('key') }, h(TextInput, { value: auth.key || '', placeholder: 'X-API-Key', onChange: (event) => setAuth({ key: event.target.value }) })),
            h(Field, { label: t('value') }, h(TextInput, { type: 'password', value: auth.value || '', placeholder: '{{apiKey}}', onChange: (event) => setAuth({ value: event.target.value }) })),
            h(Field, { label: t('type') }, h(Select, {
              value: auth.in || 'header',
              options: [{ value: 'header', label: t('inHeader') }, { value: 'query', label: t('inQuery') }],
              onChange: (event) => setAuth({ in: event.target.value }),
            }))),
  )
}
