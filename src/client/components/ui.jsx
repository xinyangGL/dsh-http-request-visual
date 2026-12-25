import React, { useEffect, useRef } from 'react'
import { t } from '../i18n.js'

const h = React.createElement
const Fragment = React.Fragment

const PATHS = {
  send: 'M2 8l12-5-5 12-2-5-5-2z',
  save: 'M3 3h7l3 3v7H3z M6 3v4h4V3',
  plus: 'M8 3v10 M3 8h10',
  trash: 'M3 4h10 M6 4V3h4v1 M5 4v9h6V4',
  copy: 'M5 5h8v8H5z M3 3h8v2',
  search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M11 11l3 3',
  history: 'M8 4a4 4 0 1 1-3.5 2 M8 2v2 M8 6v3l2 1',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.5 M13 3v3h-3',
  close: 'M4 4l8 8 M12 4l-8 8',
  chevronDown: 'M4 6l4 4 4-4',
  chevronUp: 'M4 10l4-4 4 4',
  chevronRight: 'M6 4l4 4-4 4',
  check: 'M3 8l3 3 7-7',
  edit: 'M3 13l1-3 7-7 2 2-7 7-3 1z',
  play: 'M5 3l8 5-8 5z',
  pause: 'M5 3h2v10H5z M9 3h2v10H9z',
  terminal: 'M3 4h10v8H3z M5 7l2 2-2 2 M9 9h3',
  layers: 'M8 2l6 3-6 3-6-3z M2 8l6 3 6-3 M2 11l6 3 6-3',
  globe: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z M2 8h12 M8 2c2 2 2 10 0 12 M8 2c-2 2-2 10 0 12',
  settings: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M8 1v2 M8 13v2 M1 8h2 M13 8h2 M3 3l1.5 1.5 M11.5 11.5L13 13 M13 3l-1.5 1.5 M4.5 11.5L3 13',
  download: 'M8 2v8 M4 7l4 4 4-4 M3 13h10',
  upload: 'M8 10V2 M4 5l4-4 4 4 M3 13h10',
  folder: 'M2 4h5l1 2h6v7H2z',
  clock: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z M8 4v4l3 2',
  info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z M8 7v4 M8 5v.5',
  alert: 'M8 2l6 11H2z M8 6v4 M8 11v.5',
  server: 'M3 3h10v4H3z M3 9h10v4H3z M5 5h.5 M5 11h.5',
  chart: 'M3 13h10 M4 13V8 M8 13V4 M12 13V6',
}

export function Icon({ name, size = 16, className = '' }) {
  const path = PATHS[name] || PATHS.info
  return h(
    'svg',
    {
      className: 'hv-icon ' + className,
      width: size,
      height: size,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: path }),
  )
}

export function MethodBadge({ method }) {
  return h('span', { className: 'hv-method hv-method-' + String(method || 'GET').toLowerCase() }, String(method || 'GET'))
}

export function StatusBadge({ status }) {
  if (!status) return h('span', { className: 'hv-status hv-status-none' }, '—')
  let tone = '5xx'
  if (status < 300) tone = '2xx'
  else if (status < 400) tone = '3xx'
  else if (status < 500) tone = '4xx'
  return h('span', { className: 'hv-status hv-status-' + tone }, String(status))
}

export function Modal({ title, subtitle, onClose, children, footer, width = 720 }) {
  const dialogRef = useRef(null)
  useEffect(() => {
    const previous = document.activeElement
    const onKey = (event) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = dialogRef.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      const list = Array.from(focusable).filter((item) => item.disabled !== true && item.offsetParent !== null)
      if (list.length === 0) return
      const first = list[0]
      const last = list[list.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const firstField = dialogRef.current ? dialogRef.current.querySelector('input, select, textarea, button') : null
    if (firstField) firstField.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous && typeof previous.focus === 'function') previous.focus()
    }
  }, [onClose])
  return h(
    'div',
    { className: 'hv-modal-backdrop', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() } },
    h(
      'div',
      { ref: dialogRef, className: 'hv-modal', style: { width }, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h(
        'div',
        { className: 'hv-modal-head' },
        h('div', null,
          h('div', { className: 'hv-modal-title' }, title),
          subtitle ? h('div', { className: 'hv-modal-subtitle' }, subtitle) : null),
        h('button', { className: 'hv-iconbtn', onClick: onClose, title: t('close'), 'aria-label': t('close') }, h(Icon, { name: 'close' })),
      ),
      h('div', { className: 'hv-modal-body' }, children),
      footer ? h('div', { className: 'hv-modal-foot' }, footer) : null,
    ),
  )
}

export function Field({ label, hint, children, wide = false }) {
  return h(
    'label',
    { className: 'hv-field' + (wide ? ' hv-field-wide' : '') },
    h('span', { className: 'hv-field-label' }, label),
    children,
    hint ? h('span', { className: 'hv-field-hint' }, hint) : null,
  )
}

export function TextInput(props) {
  return h('input', { ...props, className: 'hv-input ' + (props.className || '') })
}

export function Select({ options, ...props }) {
  return h(
    'select',
    { ...props, className: 'hv-select ' + (props.className || '') },
    (options || []).map((option) => h('option', { key: option.value, value: option.value }, option.label)),
  )
}

export function Tabs({ tabs, value, onChange }) {
  return h(
    'div',
    { className: 'hv-tabs', role: 'tablist' },
    tabs.map((tab) => h(
      'button',
      {
        key: tab.key,
        type: 'button',
        role: 'tab',
        'aria-selected': value === tab.key,
        className: 'hv-tab' + (value === tab.key ? ' hv-tab-active' : ''),
        onClick: () => onChange(tab.key),
      },
      tab.label,
      tab.count ? h('span', { className: 'hv-tab-count' }, String(tab.count)) : null,
    )),
  )
}

export function RowsEditor({ rows, columns, onChange, emptyText, addLabel }) {
  const list = Array.isArray(rows) ? rows : []
  const empty = {}
  for (const column of columns) {
    empty[column.key] = column.type === 'checkbox'
      ? column.default !== false
      : column.default !== undefined
        ? column.default
        : (Array.isArray(column.options) && column.options.length > 0 ? column.options[0].value : '')
  }
  const patch = (index, key, value) => {
    const next = list.map((row, position) => (position === index ? { ...row, [key]: value } : row))
    onChange(next)
  }
  const remove = (index) => onChange(list.filter((row, position) => position !== index))
  return h(
    'div',
    { className: 'hv-rows' },
    h(
      'div',
      { className: 'hv-rows-head', style: { gridTemplateColumns: gridFor(columns) } },
      columns.map((column) => h('span', { key: column.key, className: 'hv-rows-col' }, column.header || '')),
      h('span'),
    ),
    list.length === 0
      ? h('div', { className: 'hv-rows-empty' }, emptyText || t('noRequests'))
      : list.map((row, index) => h(
        'div',
        { key: row.id || row.key || 'row-' + index, className: 'hv-rows-row', style: { gridTemplateColumns: gridFor(columns) } },
        columns.map((column) => h(
          'span',
          { key: column.key, className: 'hv-rows-cell' + (column.wide ? ' hv-rows-cell-wide' : '') },
          column.type === 'checkbox'
            ? h('input', {
              type: 'checkbox',
              checked: row[column.key] === undefined ? column.default !== false : row[column.key] !== false,
              onChange: (event) => patch(index, column.key, event.target.checked),
              'aria-label': column.header,
            })
            : column.type === 'select'
              ? h(Select, {
                value: row[column.key] === undefined || row[column.key] === ''
                  ? (column.default !== undefined ? column.default : column.options[0].value)
                  : row[column.key],
                options: column.options,
                onChange: (event) => patch(index, column.key, event.target.value),
              })
              : h(TextInput, {
                value: row[column.key] === undefined ? '' : String(row[column.key]),
                placeholder: column.placeholder || '',
                type: column.secret ? 'password' : 'text',
                onChange: (event) => patch(index, column.key, event.target.value),
              }),
        )),
        h('span', { className: 'hv-rows-cell hv-rows-actions' },
          h('button', { type: 'button', className: 'hv-iconbtn', title: t('delete'), onClick: () => remove(index) }, h(Icon, { name: 'trash', size: 14 }))),
      )),
    h('button', { type: 'button', className: 'hv-ghost-btn', onClick: () => onChange(list.concat([{ ...empty }])) },
      h(Icon, { name: 'plus', size: 14 }), addLabel || t('add')),
  )
}

function gridFor(columns) {
  const parts = columns.map((column) => column.width || (column.wide ? '2fr' : '1fr'))
  parts.push('28px')
  return parts.join(' ')
}

export function Toast({ toast }) {
  if (!toast) return null
  return h('div', { className: 'hv-toast hv-toast-' + (toast.tone || 'info'), role: 'status' }, toast.message)
}

export function Empty({ icon = 'info', title, text, children }) {
  return h(
    'div',
    { className: 'hv-empty' },
    h('div', { className: 'hv-empty-icon' }, h(Icon, { name: icon, size: 22 })),
    title ? h('div', { className: 'hv-empty-title' }, title) : null,
    text ? h('div', { className: 'hv-empty-text' }, text) : null,
    children || null,
  )
}

export function Spinner({ label }) {
  return h('span', { className: 'hv-spinner' }, h('span', { className: 'hv-spinner-dot' }), label ? h('span', null, label) : null)
}
