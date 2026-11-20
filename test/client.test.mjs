import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function loadBundle() {
  let config = null
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'Fragment',
    createContext: () => ({ Provider: null, Consumer: null }),
    useContext: () => ({}),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
    useReducer: (reducer, value) => [value, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useImperativeHandle: () => {},
    useId: () => 'id',
    useSyncExternalStore: (subscribe, get) => get(),
    forwardRef: (fn) => fn,
    memo: (fn) => fn,
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { config = value } } },
    require(name) {
      if (name === 'react') return React
      if (name === 'react-dom') return { createPortal: () => null, flushSync: (fn) => fn(), findDOMNode: () => null, unstable_batchedUpdates: (fn) => fn() }
      throw new Error('unexpected require: ' + name)
    },
    console,
  }
  vm.runInNewContext(code, sandbox)
  assert.ok(config, 'the bundle must call window.__ModuleLoader__.load')
  return config
}

test('client bundle registers the module and two slots', () => {
  let config = null
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: 'Fragment',
    createContext: () => ({ Provider: null, Consumer: null }),
    useContext: () => ({}),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
    useReducer: (reducer, value) => [value, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useImperativeHandle: () => {},
    useId: () => 'id',
    useSyncExternalStore: (subscribe, get) => get(),
    forwardRef: (fn) => fn,
    memo: (fn) => fn,
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { config = value } } },
    require(name) {
      if (name === 'react') return React
      if (name === 'react-dom') return { createPortal: () => null, flushSync: (fn) => fn(), findDOMNode: () => null, unstable_batchedUpdates: (fn) => fn() }
      throw new Error('unexpected require: ' + name)
    },
    console,
  }
  vm.runInNewContext(code, sandbox)
  assert.equal(config.id, 'dsh-http-request-visual')
  assert.equal(typeof config.factory, 'function')

  const exportsValue = config.factory(sandbox.require)
  assert.deepEqual(Array.from(exportsValue.inject), ['slots', 'locale'])
  assert.equal(typeof exportsValue.apply, 'function')

  const registrations = []
  const slots = {
    inject(name, callback) {
      assert.ok(['sidebar.panellist', 'main'].includes(name))
      callback()
      return () => {}
    },
    register(definition, component) {
      registrations.push({ definition, component })
      return () => {}
    },
  }
  const localeCalls = []
  const ctx = {
    get(name) { return name === 'slots' ? slots : undefined },
    effect(fn) { return fn() },
    locale: { register(namespace, table) { localeCalls.push({ namespace, table }) } },
  }
  exportsValue.apply(ctx)

  assert.equal(localeCalls.length, 1)
  assert.equal(localeCalls[0].namespace, 'http-request-visual')

  const panel = registrations.find((item) => item.definition.name === 'sidebar.panellist')
  const main = registrations.find((item) => item.definition.name === 'main')
  assert.ok(panel, 'sidebar panel must be registered')
  assert.equal(panel.definition.id, 'http-request-visual')
  assert.equal(panel.definition.order, 52)
  const label = panel.definition.label()
  assert.ok(typeof label === 'string' && label.length > 0)
  assert.equal(typeof panel.component, 'function')
  assert.ok(main, 'main view must be registered')
  assert.equal(main.definition.key, 'http-request-visual')
  assert.equal(typeof main.component, 'function')
})
