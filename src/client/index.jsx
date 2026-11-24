import React from 'react'
import styles from './styles.css'
import { App } from './App.jsx'
import { Icon } from './components/ui.jsx'
import { registerLocale, t } from './i18n.js'
import { CLIENT_ID, PANEL_ID, PANEL_ORDER } from './constants.js'
import { LiveSidebar } from './components/LiveSidebar.jsx'
import { isLivePanelAvailable, openLivePanel, startLiveBridge, subscribeLivePanel } from './liveBridge.js'

const h = React.createElement
const LIVE_KIND = 'http-request-visual-live'

export const inject = ['slots', 'locale']

function injectStyles() {
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-http-request-visual]')) return
  const element = document.createElement('style')
  element.setAttribute('data-http-request-visual', '1')
  element.textContent = styles
  document.head.appendChild(element)
}

function PanelIcon() {
  return h(Icon, { name: 'send', size: 18 })
}

// The plugin page has no right sidebar; this action lives in the Session header,
// where the native pane exists, and opens the live tab on demand.
function LiveHeaderAction() {
  const [available, setAvailable] = React.useState(() => isLivePanelAvailable())
  React.useEffect(() => subscribeLivePanel(() => setAvailable(isLivePanelAvailable())), [])
  if (!available) return null
  return h(
    'button',
    {
      type: 'button',
      className: 'hv-session-live',
      title: t('liveOpenHint'),
      'aria-label': t('liveTitle'),
      onClick: () => openLivePanel(),
    },
    h(Icon, { name: 'layers', size: 14 }),
    h('span', { className: 'hv-session-live-label' }, t('liveTitle')),
  )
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
  // The native right sidebar is optional: older DSH hosts, or a host without
  // the sidebar-right services, still get the full page plugin.
  if (typeof ctx.inject === 'function') {
    let seat = null
    try {
      seat = ctx.inject(['sidebarRightTabs', 'sidebarRight'], (injected) => {
        const tabs = injected.sidebarRightTabs || (injected && typeof injected.get === 'function' ? injected.get('sidebarRightTabs') : null)
        const right = injected.sidebarRight || (injected && typeof injected.get === 'function' ? injected.get('sidebarRight') : null)
        if (!tabs || typeof tabs.register !== 'function') return () => {}
        let disposed = false
        const scope = typeof injected.effect === 'function' ? injected : ctx
        scope.effect(() => {
          const disposeType = tabs.register({
            id: LIVE_KIND,
            kind: LIVE_KIND,
            keepMounted: true,
            title: () => t('liveTitle'),
          })
          return () => {
            if (typeof disposeType === 'function') disposeType()
          }
        })
        scope.effect(() => {
          const disposeBody = slots.inject('sidebar.right.pane.tab', () => slots.register({
            name: 'sidebar.right.pane.tab',
            key: LIVE_KIND,
            inject: (sessionId) => ({
              sessionId,
              onCollapse: () => {
                try {
                  if (right && typeof right.toggleExpanded === 'function') right.toggleExpanded()
                } catch {
                  /* the host may not expose pane controls */
                }
              },
            }),
          }, LiveSidebar))
          return () => {
            if (typeof disposeBody === 'function') disposeBody()
          }
        })
        const stopBridge = startLiveBridge(injected, LIVE_KIND)
        let disposeHeaderAction = null
        try {
          disposeHeaderAction = slots.inject('conversation.session.header.actions', () => slots.register({
            name: 'conversation.session.header.actions',
            id: 'http-request-visual-live-open',
            order: 40,
            label: () => t('liveTitle'),
          }, LiveHeaderAction))
        } catch {
          disposeHeaderAction = null
        }
        return () => {
          if (disposed) return
          disposed = true
          if (typeof disposeHeaderAction === 'function') disposeHeaderAction()
          if (typeof stopBridge === 'function') stopBridge()
        }
      })
    } catch {
      seat = null
    }
    if (typeof seat === 'function') {
      ctx.effect(() => () => {
        try {
          seat()
        } catch {
          /* already disposed */
        }
      })
    } else if (seat && typeof seat.dispose === 'function') {
      ctx.effect(() => () => {
        try {
          seat.dispose()
        } catch {
          /* already disposed */
        }
      })
    }
  }
}
