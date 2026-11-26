// Activation smoke test: loads the plugin with a fake Cordis context and checks
// the tool registrations, the web route registration and the render contract.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-http-visual-smoke-'))
process.env.DSH_HOME = path.join(root, 'home')
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')

const mod = await import('../src/host/index.js')
const { ROUTE_PREFIX } = await import('../src/host/version.js')

assert.equal(mod.name, 'http-request-visual')
assert.deepEqual(mod.inject, ['tools'])
assert.equal(typeof mod.apply, 'function')

const tools = []
const routes = []
const disposers = []

const ctx = {
  effect(fn) {
    const dispose = fn()
    disposers.push(dispose)
    return dispose
  },
  tools: {
    register(tool) {
      tools.push(tool)
      return () => {}
    },
  },
  inject(services, callback) {
    assert.deepEqual(services, ['webServer'])
    const scope = {
      effect(fn) {
        const dispose = fn()
        disposers.push(dispose)
        return dispose
      },
      webServer: {
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
    }
    callback(scope)
  },
}

mod.apply(ctx)

assert.equal(tools.length, 8)
assert.deepEqual(tools.map((tool) => tool.name).sort(), ['http_visual_assets', 'http_visual_context', 'http_visual_flow', 'http_visual_history', 'http_visual_list', 'http_visual_save', 'http_visual_send', 'http_visual_test'])
for (const tool of tools) {
  assert.equal(typeof tool.description, 'string')
  assert.equal(tool.parameters.type, 'object')
  assert.equal(typeof tool.execute, 'function')
  assert.equal(tool.output.schema.type, 'object')
  assert.deepEqual(tool.output.schema.required, ['ok', 'summary'])
  const rendered = tool.output.render({}, { ok: true, summary: 'hello' })
  assert.equal(rendered[0].type, 'text')
  assert.equal(rendered[0].text, 'hello')
}

assert.equal(routes.length, 1)
assert.equal(routes[0].kind, 'prefix')
assert.equal(routes[0].path, ROUTE_PREFIX)
assert.equal(typeof routes[0].handler, 'function')

for (const dispose of disposers) {
  if (typeof dispose === 'function') dispose()
}

fs.rmSync(root, { recursive: true, force: true })
console.log('smoke ok: 8 tools, 1 web route at ' + ROUTE_PREFIX)
