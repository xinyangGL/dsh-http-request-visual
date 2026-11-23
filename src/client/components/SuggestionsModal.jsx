import React, { useEffect, useState } from 'react'
import { api } from '../api.js'
import { t } from '../i18n.js'
import { Empty, Icon, Modal, Spinner } from './ui.jsx'

const h = React.createElement

function targetLabel(target) {
  if (target === 'case') return t('targetCase')
  if (target === 'suite') return t('targetSuite')
  return t('targetRequest')
}

export function SuggestionsModal({ app, open, onClose }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !app.projectId) return undefined
    let alive = true
    setLoading(true)
    setError('')
    api.suggestions(app.projectId)
      .then((out) => { if (alive) setData(out) })
      .catch((err) => { if (alive) setError(err && err.message ? err.message : t('errorGeneric')) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [open, app.projectId])

  if (!open) return null
  const suggestions = data && Array.isArray(data.suggestions) ? data.suggestions : []

  const apply = async (suggestion) => {
    setApplying(suggestion.id)
    setError('')
    try {
      await api.applySuggestion({
        projectId: app.projectId,
        target: suggestion.target,
        targetId: suggestion.targetId,
        field: suggestion.field,
        value: suggestion.value,
      })
      setData((current) => current === null
        ? current
        : { ...current, suggestions: current.suggestions.filter((item) => item.id !== suggestion.id) })
      app.actions.notify(t('suggestionApplied', { name: suggestion.targetName }), 'ok')
      await app.actions.refresh()
    } catch (err) {
      setError(err && err.message ? err.message : t('errorGeneric'))
    } finally {
      setApplying('')
    }
  }

  return h(Modal, {
    title: t('suggestions'),
    subtitle: t('suggestionsHint'),
    onClose,
    width: 720,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'hv-ghost-btn', onClick: onClose }, t('close'))),
  },
  loading
    ? h('div', { className: 'hv-suggest-loading' }, h(Spinner, { label: t('loading') }))
    : (error !== '' ? h('div', { className: 'hv-error-bar' }, h(Icon, { name: 'alert', size: 14 }), error) : null),
  !loading && suggestions.length === 0
    ? h(Empty, { icon: 'info', title: t('noSuggestions'), text: t('suggestionsEmptyHint') })
    : h('div', { className: 'hv-suggest-list' }, suggestions.map((suggestion) => h('div', { key: suggestion.id, className: 'hv-suggest-row' },
      h('div', { className: 'hv-suggest-head' },
        h('span', { className: 'hv-badge hv-badge-soft' }, targetLabel(suggestion.target)),
        h('b', null, suggestion.targetName),
        h('span', { className: 'hv-suggest-field' }, suggestion.field),
        h('span', { className: 'hv-suggest-confidence' }, suggestion.confidence)),
      h('div', { className: 'hv-suggest-value' },
        suggestion.field === 'tags' && Array.isArray(suggestion.value)
          ? suggestion.value.map((tag) => h('span', { key: tag, className: 'hv-chip' }, tag))
          : h('code', null, String(suggestion.value))),
      h('div', { className: 'hv-suggest-reason' }, suggestion.reason),
      h('div', { className: 'hv-suggest-actions' },
        h('button', {
          type: 'button',
          className: 'hv-primary-btn',
          disabled: applying === suggestion.id,
          onClick: () => apply(suggestion),
        }, h(Icon, { name: 'check', size: 13 }), applying === suggestion.id ? t('applying') : t('applySuggestion')))))) )
}
