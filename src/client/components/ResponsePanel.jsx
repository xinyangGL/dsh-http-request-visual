import React, { useState } from 'react'
import { t } from '../i18n.js'
import { Icon, Empty, StatusBadge, Tabs, Spinner } from './ui.jsx'
import { formatBytes, formatMs, prettyBody } from '../model.js'

const h = React.createElement

export function ResponsePanel({ app }) {
  const [tab, setTab] = useState('body')
  const [formatted, setFormatted] = useState(true)
  const response = app.response

  if (app.sending && !response) {
    return h('section', { className: 'hv-response' }, h('div', { className: 'hv-response-loading' }, h(Spinner, { label: t('sending') })))
  }
  if (!response) {
    return h('section', { className: 'hv-response' },
      h(Empty, { icon: 'play', title: t('noResponse'), text: t('emptyResponseHint') }))
  }

  const res = response.response || null
  const assertions = response.assertions || { passed: 0, total: 0, results: [] }
  const warnings = Array.isArray(response.warnings) ? response.warnings : []
  const bodyText = res && res.bodyText ? (formatted ? prettyBody(res.bodyText, res.contentType) : res.bodyText) : ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(res && res.bodyText ? res.bodyText : '')
      app.actions.notify(t('copied'))
    } catch {
      app.actions.notify(t('errorGeneric'), 'error')
    }
  }

  const tabs = [
    { key: 'body', label: t('tabBody') },
    { key: 'headers', label: t('tabHeaders'), count: res && Array.isArray(res.headers) ? res.headers.length : 0 },
    { key: 'assertions', label: t('tabAssertions'), count: assertions.total },
    { key: 'request', label: t('tabRequest') },
  ]

  return h(
    'section',
    { className: 'hv-response' },
    h(
      'div',
      { className: 'hv-response-head' },
      res
        ? h('div', { className: 'hv-response-line' },
          h(StatusBadge, { status: res.status }),
          h('span', { className: 'hv-response-status' }, res.statusText || ''),
          h('span', { className: 'hv-response-method' }, response.request ? response.request.method : ''),
          h('span', { className: 'hv-response-url', title: response.request ? response.request.url : '' }, response.request ? response.request.url : ''),
          h('span', { className: 'hv-response-stat' }, h(Icon, { name: 'clock', size: 12 }), formatMs(res.ms)),
          h('span', { className: 'hv-response-stat' }, formatBytes(res.size)))
        : h('div', { className: 'hv-response-line hv-response-failed' },
          h(StatusBadge, { status: 0 }),
          h('span', { className: 'hv-response-status' }, (response.code || 'error') + (response.message ? ' · ' + response.message : '')),
          h('span', { className: 'hv-response-url' }, response.request ? response.request.url : '')),
      assertions.total > 0
        ? h('div', { className: 'hv-assert-chips' },
          h('span', { className: assertions.passed === assertions.total ? 'hv-chip hv-chip-pass' : 'hv-chip hv-chip-fail' },
            assertions.passed + '/' + assertions.total + ' ' + t('assertionsSummary')))
        : null,
    ),
    warnings.length > 0
      ? h('div', { className: 'hv-warnings' }, warnings.map((warning, index) => h('div', { key: index, className: 'hv-warning' }, h(Icon, { name: 'alert', size: 12 }), String(warning))))
      : null,
    response.ok === false && response.error
      ? h('div', { className: 'hv-error-banner' }, h(Icon, { name: 'alert', size: 14 }), (response.error.code || response.code || '') + ' · ' + (response.error.message || response.message || ''))
      : null,
    h(Tabs, { tabs, value: tab, onChange: setTab }),
    h(
      'div',
      { className: 'hv-response-pane' },
      tab === 'body'
        ? h('div', { className: 'hv-response-body' },
          h('div', { className: 'hv-response-tools' },
            h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => setFormatted(!formatted) }, t('pretty')),
            h('button', { type: 'button', className: 'hv-ghost-btn', onClick: copy }, h(Icon, { name: 'copy', size: 12 }), t('copy')),
            res && res.truncated ? h('span', { className: 'hv-badge hv-badge-warn' }, t('responseTruncated')) : null),
          res === null
            ? h(Empty, { icon: 'terminal', title: t('noResponse'), text: response.message || '' })
            : res.binary
              ? h('div', null,
                h('div', { className: 'hv-hint' }, t('binaryBody')),
                h('pre', { className: 'hv-pre hv-mono' }, (res.bodyBase64 || '').slice(0, 8000)))
              : h('pre', { className: 'hv-pre hv-mono' }, bodyText === '' ? t('responseBodyEmpty') : bodyText))
        : null,
      tab === 'headers'
        ? h('div', { className: 'hv-table-wrap' },
          h('table', { className: 'hv-table' },
            h('thead', null, h('tr', null, h('th', null, t('key')), h('th', null, t('value')))),
            h('tbody', null, (res && Array.isArray(res.headers) ? res.headers : []).map((row, index) => h('tr', { key: index },
              h('td', { className: 'hv-mono' }, row.key),
              h('td', { className: 'hv-mono' }, String(row.value)))))))
        : null,
      tab === 'assertions'
        ? assertions.results.length === 0
          ? h(Empty, { icon: 'check', title: t('noAssertions'), text: t('assertionsHint') })
          : h('div', { className: 'hv-assert-list' }, assertions.results.map((item) => h(
            'div',
            { key: item.index, className: 'hv-assert' + (item.passed ? ' hv-assert-pass' : ' hv-assert-fail') },
            h('span', { className: 'hv-assert-mark' }, h(Icon, { name: item.passed ? 'check' : 'close', size: 12 })),
            h('div', { className: 'hv-assert-main' },
              h('div', { className: 'hv-assert-title' }, item.type + (item.path ? ' ' + item.path : '') + (item.header ? ' ' + item.header : '') + ' ' + item.op + ' ' + item.expected),
              item.error ? h('div', { className: 'hv-assert-hint' }, item.error) : null),
            h('div', { className: 'hv-assert-actual' }, t('actual') + ': ' + item.actual),
          )))
        : null,
      tab === 'request'
        ? h('div', { className: 'hv-request-view' },
          h('div', { className: 'hv-kv' }, h('span', null, t('method')), h('strong', null, response.request ? response.request.method : draftOrEmpty(app))),
          h('div', { className: 'hv-kv' }, h('span', null, t('url')), h('code', { className: 'hv-mono' }, response.request ? response.request.url : '')),
          h('div', { className: 'hv-kv' }, h('span', null, t('requestBody')), h('span', null, formatBytes(response.request ? response.request.bodyBytes : 0))),
          h('pre', { className: 'hv-pre hv-mono hv-pre-sm' }, response.request && response.request.bodyPreview ? prettyBody(response.request.bodyPreview, '') : t('requestBodyEmpty')),
          h('div', { className: 'hv-subhead' }, t('requestHeaders')),
          h('table', { className: 'hv-table' },
            h('tbody', null, (response.request && Array.isArray(response.request.headers) ? response.request.headers : []).map((row, index) => h('tr', { key: index },
              h('td', { className: 'hv-mono' }, row.key),
              h('td', { className: 'hv-mono' }, String(row.value)))))),
          res && Array.isArray(res.redirects) && res.redirects.length > 0
            ? h('div', null,
              h('div', { className: 'hv-subhead' }, t('redirects')),
              res.redirects.map((redirect, index) => h('div', { key: index, className: 'hv-redirect' }, '→ ' + redirect.status + ' ' + redirect.to)))
            : null)
        : null,
    ),
  )
}

function draftOrEmpty(app) {
  return app.draft ? app.draft.method : ''
}
