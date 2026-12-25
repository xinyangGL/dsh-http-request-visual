import React, { useEffect, useRef, useState } from 'react'
import { Icon } from './ui.jsx'
import { formatMs } from '../model.js'
import { phaseKey, phaseTone } from '../liveStatus.js'
import { t } from '../i18n.js'
import { api } from '../api.js'

const h = React.createElement

function shortId(value) {
  const text = typeof value === 'string' ? value : ''
  if (text.length <= 16) return text
  return text.slice(0, 9) + '…' + text.slice(-5)
}

function errorText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    if (typeof value.message === 'string' && value.message !== '') return value.message
    if (typeof value.code === 'string' && value.code !== '') return value.code
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

function fullTime(value) {
  const at = Date.parse(typeof value === 'string' ? value : '')
  if (!Number.isFinite(at)) return ''
  const date = new Date(at)
  const pad = (n) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}

function formatBytes(value) {
  const bytes = Number(value)
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

function prettyText(value) {
  const text = typeof value === 'string' ? value : ''
  if (text === '') return ''
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function bodyText(body) {
  if (body === null || body === undefined) return ''
  if (typeof body === 'string') return prettyText(body)
  if (typeof body !== 'object') return String(body)
  if (body.type === 'none') return ''
  if (typeof body.raw === 'string' && body.raw !== '') return prettyText(body.raw)
  if (Array.isArray(body.urlencoded) && body.urlencoded.length > 0) {
    return body.urlencoded.filter((row) => row.enabled !== false).map((row) => row.key + '=' + row.value).join('&')
  }
  if (Array.isArray(body.formdata) && body.formdata.length > 0) {
    return body.formdata.filter((row) => row.enabled !== false).map((row) => row.key + ': ' + row.value).join('\n')
  }
  if (typeof body.binaryBase64 === 'string' && body.binaryBase64 !== '') return '[binary ' + formatBytes(body.binaryBase64.length) + ']'
  try {
    return JSON.stringify(body, null, 2)
  } catch {
    return ''
  }
}

function responseText(response) {
  if (!response || typeof response !== 'object') return ''
  if (typeof response.bodyText === 'string' && response.bodyText !== '') return prettyText(response.bodyText)
  if (typeof response.bodyBase64 === 'string' && response.bodyBase64 !== '') return '[base64] ' + response.bodyBase64
  return ''
}

function objectText(value, limit = 400) {
  if (value === null || typeof value !== 'object') return ''
  const keys = Object.keys(value)
  if (keys.length === 0) return ''
  let text = ''
  try {
    text = JSON.stringify(value)
  } catch {
    return ''
  }
  return text.length > limit ? text.slice(0, limit) + '…' : text
}

function environmentText(environment) {
  if (environment === null || typeof environment !== 'object') return ''
  const name = typeof environment.name === 'string' ? environment.name : ''
  const id = typeof environment.id === 'string' ? environment.id : ''
  return name !== '' ? name + (id !== '' ? ' · ' + shortId(id) : '') : id
}

function statusLabel(node) {
  if (node === null || typeof node !== 'object') return ''
  if (node.kind === 'run') return t(phaseKey(node))
  if (node.status !== null && node.status !== undefined) {
    const code = String(node.status)
    if (node.expectedHttpFailure === true) return code + ' · ' + t('liveExpected')
    if (phaseTone(node) === 'failed') return code + ' · ' + t('liveFailed')
    return code
  }
  return t(phaseKey(node))
}

function CopyButton(props) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)
  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
  }, [])
  const onCopy = async (event) => {
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return
      await navigator.clipboard.writeText(String(props.value || ''))
      setCopied(true)
      if (timerRef.current !== null) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 1200)
    } catch {
      /* clipboard access can be denied inside a sandboxed pane */
    }
  }
  return h('button', {
    type: 'button',
    className: 'hv-live-copy',
    title: copied ? t('liveCopied') : (props.label || t('liveCopyCall')),
    'aria-label': props.label || t('liveCopyCall'),
    onClick: onCopy,
  }, h(Icon, { name: copied ? 'check' : 'copy', size: 11 }))
}

function Section(props) {
  return h('section', { className: 'hv-detail-section' },
    h('h3', { className: 'hv-detail-section-title' }, props.title),
    props.children,
  )
}

function Empty(props) {
  return h('div', { className: 'hv-detail-empty' }, props.text || t('liveDetailEmptyBody'))
}

function HeaderTable(props) {
  const rows = Array.isArray(props.rows) ? props.rows.filter((row) => row && row.enabled !== false) : []
  if (rows.length === 0) return h(Empty, {})
  return h('div', { className: 'hv-detail-headers' }, rows.map((row, index) =>
    h('div', { className: 'hv-detail-header-row', key: 'h-' + index },
      h('code', { className: 'hv-detail-header-key' }, row.key),
      h('code', { className: 'hv-detail-header-value' }, row.value),
    )))
}

function assertionRows(value) {
  if (Array.isArray(value)) return value
  if (value && Array.isArray(value.results)) return value.results
  return []
}

function AssertionList(props) {
  const rows = assertionRows(props.rows)
  if (rows.length === 0) return h(Empty, { text: t('liveDetailNoAssertions') })
  return h('ol', { className: 'hv-detail-assertions' }, rows.map((row, index) => {
    const target = row.type === 'header' ? row.header : (row.type === 'json' ? row.path : '')
    const label = String(row.type || 'assert') + (target ? ' ' + target : '') + ' ' + String(row.op || 'eq')
    return h('li', { className: 'hv-detail-assert' + (row.passed === false ? ' is-bad' : ''), key: 'a-' + index },
      h('span', { className: 'hv-detail-assert-mark' }, row.passed === false ? '✕' : '✓'),
      h('span', { className: 'hv-detail-assert-label' }, label),
      h('span', { className: 'hv-detail-assert-values' },
        h('span', null, t('liveDetailExpected') + ' ' + String(row.expected === undefined ? '' : row.expected)),
        h('span', null, t('liveDetailActual') + ' ' + String(row.actual === undefined ? '' : row.actual)),
      ),
      row.error ? h('span', { className: 'hv-detail-assert-error' }, errorText(row.error)) : null,
    )
  }))
}

function Meta(props) {
  const rows = props.rows.filter((row) => row[1] !== '' && row[1] !== null && row[1] !== undefined)
  if (rows.length === 0) return null
  return h('div', { className: 'hv-detail-meta' }, rows.map((row) =>
    h('div', { className: 'hv-detail-meta-row', key: 'm-' + row[0] },
      h('span', { className: 'hv-detail-meta-key' }, row[0]),
      h('span', { className: 'hv-detail-meta-value', title: String(row[1]) }, row[1]),
    )))
}

function StepList(props) {
  const steps = Array.isArray(props.steps) ? props.steps : []
  if (steps.length === 0) return h(Empty, { text: t('liveNoSteps') })
  return h('ol', { className: 'hv-detail-steps' }, steps.map((step, index) =>
    h('li', { className: 'hv-detail-step', key: 's-' + index },
      h('span', { className: 'hv-detail-step-index' }, '#' + String(index + 1)),
      h('span', { className: 'hv-detail-step-method' }, step.method || 'GET'),
      h('span', { className: 'hv-detail-step-name', title: step.name }, step.name || step.url || ''),
      step.status !== null && step.status !== undefined ? h('span', { className: 'hv-detail-step-status' }, String(step.status)) : null,
      step.ms !== null && step.ms !== undefined ? h('span', { className: 'hv-detail-step-ms' }, formatMs(step.ms)) : null,
    )))
}


export function LiveDetail(props) {
  const detail = props.detail
  const item = detail && detail.item ? detail.item : null
  const isHistory = Boolean(detail && detail.type === 'history')
  const closeRef = useRef(null)
  const [reportCopied, setReportCopied] = useState(false)
  useEffect(() => {
    if (closeRef.current && typeof closeRef.current.focus === 'function') closeRef.current.focus()
    const onKey = (event) => {
      if (event.key === 'Escape') props.onClose()
    }
    if (typeof document !== 'undefined') document.addEventListener('keydown', onKey)
    return () => {
      if (typeof document !== 'undefined') document.removeEventListener('keydown', onKey)
    }
  }, [props.onClose])

  if (item === null) return null
  const isRun = item.kind === 'run'
  const request = isHistory ? (item.request || {}) : {}
  const response = isHistory ? (item.response || {}) : {}
  const requestHeaders = Array.isArray(request.headers) ? request.headers : []
  const responseHeaders = Array.isArray(response.headers) ? response.headers : []
  const requestBody = bodyText(request.body)
  const responseBody = responseText(response)
  const assertions = assertionRows(item.assertions)
  const callId = typeof item.callId === 'string' ? item.callId : ''
  const historyId = isHistory ? (typeof item.id === 'string' ? item.id : '') : (typeof item.historyId === 'string' ? item.historyId : '')
  const node = isHistory
    ? { status: item.status, ok: item.ok, verdict: item.verdict, expectedHttpFailure: item.expectedHttpFailure, kind: 'request' }
    : item
  const evidence = isHistory ? item : { ...item }
  const copyReport = async () => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return
      const lines = [
        '## ' + (item.name || item.url || 'HTTP'),
        '- method: ' + String(item.method || 'GET'),
        '- url: ' + String(item.url || ''),
        '- callId: ' + callId,
        '- historyId: ' + historyId,
        '- status: ' + (item.status === null || item.status === undefined ? 'none' : String(item.status)),
        '- verdict: ' + String(item.verdict || ''),
        '- error: ' + errorText(item.error),
      ]
      for (const row of assertions) lines.push('- assertion ' + row.type + ' ' + row.op + ': ' + (row.passed ? 'passed' : 'failed') + ' expected ' + row.expected + ' actual ' + row.actual)
      lines.push('', '### Request', '```json', JSON.stringify(item.request || {}, null, 2).slice(0, 8000), '```')
      lines.push('', '### Response', '```json', JSON.stringify(item.response || {}, null, 2).slice(0, 8000), '```')
      await navigator.clipboard.writeText(lines.join('\n'))
      setReportCopied(true)
    } catch {
      /* clipboard access can be denied */
    }
  }

  return h('div', { className: 'hv-detail-wrap' },
    h('div', { className: 'hv-detail-backdrop', onClick: props.onClose }),
    h('aside', { className: 'hv-detail', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('liveDetail') },
      h('header', { className: 'hv-detail-head' },
        h('div', { className: 'hv-detail-title' },
          h('span', { className: 'hv-live-method hv-detail-method method-' + String(item.method || 'get').toLowerCase() }, item.method || 'GET'),
          h('span', { className: 'hv-detail-name', title: item.name || item.url }, item.name || item.url || 'HTTP'),
        ),
        h('span', { className: 'hv-detail-head-right' },
          h('span', { className: 'hv-live-status tone-' + phaseTone(node) }, h('span', { className: 'hv-live-dot' }), statusLabel(node)),
          item.ms !== null && item.ms !== undefined ? h('span', { className: 'hv-detail-ms' }, formatMs(item.ms)) : null,
          h('button', { type: 'button', className: 'hv-live-icon-btn', ref: closeRef, title: t('liveDetailClose'), 'aria-label': t('liveDetailClose'), onClick: props.onClose }, h(Icon, { name: 'close', size: 14 })),
        ),
      ),
      h('div', { className: 'hv-detail-body' },
        h('div', { className: 'hv-detail-evidence' },
          callId ? h('span', { className: 'hv-detail-ev' }, h('span', { className: 'hv-detail-ev-label' }, 'callId'), h('code', null, shortId(callId)), h(CopyButton, { value: callId })) : null,
          historyId ? h('span', { className: 'hv-detail-ev' }, h('span', { className: 'hv-detail-ev-label' }, 'historyId'), h('code', null, shortId(historyId)), h(CopyButton, { value: historyId })) : null,
          h('button', { type: 'button', className: 'hv-detail-copy-all', onClick: async () => {
            try {
              if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return
              await navigator.clipboard.writeText(JSON.stringify(evidence, null, 2))
            } catch {
              /* clipboard access can be denied */
            }
          } }, h(Icon, { name: 'copy', size: 11 }), t('liveDetailCopy')),
          isHistory
            ? h('button', { type: 'button', className: 'hv-detail-report', onClick: copyReport }, h(Icon, { name: reportCopied ? 'check' : 'copy', size: 11 }), t(reportCopied ? 'liveDetailReportCopied' : 'liveDetailReport'))
            : null,
          isHistory && typeof props.onCreateCase === 'function' && typeof item.requestId === 'string' && item.requestId !== ''
            ? h('button', {
                type: 'button',
                className: 'hv-detail-case',
                disabled: props.creatingCase === true,
                onClick: props.onCreateCase,
              }, h(Icon, { name: 'plus', size: 11 }), t(props.creatingCase === true ? 'liveCreatingCase' : 'liveDetailCase'))
            : null,
          isHistory && typeof props.onPromote === 'function'
            ? h('button', {
                type: 'button',
                className: 'hv-detail-promote',
                disabled: props.promoting === true,
                onClick: props.onPromote,
              }, h(Icon, { name: 'save', size: 11 }), t(props.promoting === true ? 'livePromoting' : 'livePromote'))
            : null,
          isHistory && typeof props.onReplay === 'function'
            ? h('button', {
                type: 'button',
                className: 'hv-detail-replay',
                disabled: props.replaying === true,
                onClick: props.onReplay,
              }, h(Icon, { name: 'play', size: 11 }), t(props.replaying === true ? 'liveReplaying' : 'liveReplay'))
            : null,
        ),
        isRun ? h(Section, { title: t('liveDetailRunSteps') }, h(StepList, { steps: item.steps })) : null,
        !isRun ? h(Section, { title: t('liveDetailMeta') },
          h(Meta, { rows: [
            [t('liveDetailTime'), fullTime(item.createdAt || item.startedAt || item.at)],
            [t('liveDetailSource'), item.source || ''],
            [t('liveDetailProject'), item.projectName || item.projectId || ''],
            [t('liveDetailSession'), item.sessionId || ''],
            [t('liveDetailEnvironment'), environmentText(item.environment)],
            [t('liveDetailVariables'), objectText(item.variables)],
            [t('liveDetailMasked'), item.masked === true ? t('liveDetailMaskedYes') + (Array.isArray(item.secretKeys) && item.secretKeys.length > 0 ? ' · ' + item.secretKeys.join(', ') : '') : ''],
            [t('liveDetailVerdict'), item.verdict || (item.ok === true ? 'passed' : (item.ok === false ? 'failed' : ''))],
            [t('liveDetailSize'), formatBytes(item.size)],
            [t('liveDetailAttempts'), item.attempts && item.attempts > 1 ? String(item.attempts) : ''],
          ] })) : null,
        !isRun ? h(Section, { title: t('liveDetailRequest') },
          isHistory
            ? h('div', { className: 'hv-detail-kv' },
                h('div', null, h('span', { className: 'hv-detail-meta-key' }, 'URL'), h('code', { className: 'hv-detail-url' }, request.url || item.url || '')),
              )
            : h('div', { className: 'hv-detail-kv' },
                h('div', null, h('span', { className: 'hv-detail-meta-key' }, 'URL'), h('code', { className: 'hv-detail-url' }, item.url || '')),
              ),
          isHistory ? h('div', { className: 'hv-detail-sub' }, t('liveDetailHeaders')) : null,
          isHistory ? h(HeaderTable, { rows: requestHeaders }) : null,
          isHistory ? h('div', { className: 'hv-detail-sub' }, t('liveDetailBody')) : null,
          isHistory ? (requestBody === '' ? h(Empty, {}) : h('pre', { className: 'hv-detail-pre' }, requestBody)) : h('div', { className: 'hv-detail-hint' }, t('liveDetailNoBodies')),
        ) : null,
        !isRun ? h(Section, { title: t('liveDetailResponse') },
          h('div', { className: 'hv-detail-kv' },
            h('div', null, h('span', { className: 'hv-detail-meta-key' }, 'Status'), h('code', null, statusLabel(node) + (response.statusText ? ' ' + response.statusText : ''))),
          ),
          isHistory ? h('div', { className: 'hv-detail-sub' }, t('liveDetailHeaders')) : null,
          isHistory ? h(HeaderTable, { rows: responseHeaders }) : null,
          isHistory ? h('div', { className: 'hv-detail-sub' }, t('liveDetailBody') + (response.truncated ? ' · ' + t('liveDetailBodyTruncated') : '')) : null,
          isHistory ? (responseBody === '' ? h(Empty, {}) : h('pre', { className: 'hv-detail-pre' }, responseBody)) : null,
        ) : null,
        !isRun ? h(Section, { title: t('liveDetailAssertions') }, h(AssertionList, { rows: assertions })) : null,
        item.error ? h(Section, { title: t('liveDetailError') }, h('div', { className: 'hv-detail-error' }, errorText(item.error))) : null,
      ),
    ),
  )
}
