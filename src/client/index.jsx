import React from 'react'
import flowStyles from '@xyflow/react/dist/style.css'
import styles from './styles.css'
import { App } from './App.jsx'
import { Icon } from './components/ui.jsx'
import { registerLocale, t } from './i18n.js'
import { CLIENT_ID, PANEL_ID, PANEL_ORDER } from './constants.js'

const h = React.createElement

export const inject = ['slots', 'locale']

function injectStyles() {
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-http-request-visual]')) return
  const element = document.createElement('style')
  element.setAttribute('data-http-request-visual', '1')
  element.textContent = flowStyles + '\n' + styles
  document.head.appendChild(element)
}

function PanelIcon() {
  return h(Icon, { name: 'send', size: 18 })
}

export function apply(ctx) {
  injectStyles()
  registerLocale(ctx)
  const slots = typeof ctx.get === 'function' ? ctx.get('slots') : ctx.slots
  if (!slots) return
  ctx.effect(() => {
    const disposePanel = slots.inject('sidebar.panellist', () => slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: () => t('nav') },
      PanelIcon,
    ))
    const disposeMain = slots.inject('main', () => slots.register({ name: 'main', key: CLIENT_ID }, App))
    return () => {
      if (typeof disposeMain === 'function') disposeMain()
      if (typeof disposePanel === 'function') disposePanel()
    }
  })
}
