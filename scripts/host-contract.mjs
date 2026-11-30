// Live/recorded contract check against the real DSH tool-schema validator.
//
// The plugin ships output schemas; the DSH host rejects schemas outside its
// supported JSON-Schema subset before a tool is registered. Keep a recorded
// fixture so CI can check the local mirror without a DSH installation, and run
// this script with a real host to refresh or verify the fixture.
//
// Usage:
//   DSH_TOOLS_ENTRY=<path-to>/@deepseek-ai/dsh-tools/lib/index.js node scripts/host-contract.mjs --write
//   DSH_TOOLS_ENTRY=<path-to>/@deepseek-ai/dsh-tools/lib/index.js node scripts/host-contract.mjs --check
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const fixtureUrl = new URL('../test/fixtures/dsh-schema-contract.json', import.meta.url)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-http-visual-host-'))
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')
fs.mkdirSync(path.join(root, 'workspace'), { recursive: true })

const invalidSchemas = [
  {
    name: 'type and oneOf together',
    schema: { type: 'object', additionalProperties: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
  },
  {
    name: 'single-branch oneOf',
    schema: { oneOf: [{ type: 'object' }] },
  },
  {
    name: 'type array',
    schema: { type: 'object', additionalProperties: true, properties: { x: { type: ['string', 'null'] } } },
  },
  {
    name: 'properties on an array',
    schema: { type: 'array', items: { type: 'string' }, properties: {} },
  },
  {
    name: 'items on an object',
    schema: { type: 'object', additionalProperties: true, items: { type: 'string' } },
  },
  {
    name: 'const without type or oneOf',
    schema: { const: 'a' },
  },
  {
    name: 'properties without type or oneOf',
    schema: { properties: { a: { type: 'string' } } },
  },
]

const valueCases = [
  { name: 'send default nullable ids', tool: 'http_visual_send', value: { ok: true, summary: 'ok', callId: null, historyId: null } },
  { name: 'send bad callId', tool: 'http_visual_send', value: { ok: true, summary: 'ok', callId: 42 } },
  { name: 'history default nullable fields', tool: 'http_visual_history', value: { ok: true, summary: 'ok', projectId: null, next: null } },
  { name: 'history bad next', tool: 'http_visual_history', value: { ok: true, summary: 'ok', next: 'cursor' } },
  { name: 'send wrong primitive', tool: 'http_visual_send', value: { ok: 'yes', summary: 'ok' } },
  { name: 'send missing summary', tool: 'http_visual_send', value: { ok: true } },
  { name: 'send extra key allowed', tool: 'http_visual_send', value: { ok: true, summary: 'ok', extra: 1 } },
  { name: 'send __proto__ own key', tool: 'http_visual_send', value: JSON.parse('{"ok":true,"summary":"ok","__proto__":{"polluted":true}}') },
]

function loadHost() {
  const entry = process.env.DSH_TOOLS_ENTRY
  if (!entry) throw new Error('DSH_TOOLS_ENTRY must point at @deepseek-ai/dsh-tools/lib/index.js')
  return import(pathToFileURL(entry).href)
}

async function collectTools() {
  const mod = await import('../src/host/index.js')
  const tools = new Map()
  mod.apply({
    effect(fn) {
      return fn()
    },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => {}
      },
    },
    inject() {},
  })
  return tools
}

function hostVersion(entry) {
  try {
    const packageFile = path.resolve(path.dirname(entry), '..', 'package.json')
    return JSON.parse(fs.readFileSync(packageFile, 'utf8')).version
  } catch {
    return 'unknown'
  }
}

async function buildFixture(host, entry, tools) {
  const acceptedSchemas = [...tools.keys()].sort()
  for (const [name, tool] of tools) {
    host.assertSupportedJsonSchema(tool.output.schema)
    assert.ok(name, 'tool name')
  }
  const invalid = invalidSchemas.map((item) => {
    let hostError = ''
    try {
      host.assertSupportedJsonSchema(item.schema)
    } catch (error) {
      hostError = error.message
    }
    assert.notEqual(hostError, '', item.name + ' must be rejected by the DSH host')
    return { name: item.name, schema: item.schema, hostError }
  })
  const values = valueCases.map((item) => {
    const tool = tools.get(item.tool)
    assert.ok(tool, 'missing tool ' + item.tool)
    const hostErrors = host.validateJsonSchemaValue(tool.output.schema, item.value, '')
    return { name: item.name, tool: item.tool, value: item.value, hostErrors }
  })
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    host: {
      module: '@deepseek-ai/dsh-tools',
      version: hostVersion(entry),
      validators: ['assertSupportedJsonSchema', 'validateJsonSchemaValue'],
    },
    note: 'Recorded from the real DSH host; regenerate with node scripts/host-contract.mjs --write and DSH_TOOLS_ENTRY set.',
    acceptedSchemas,
    invalidSchemas: invalid,
    values,
  }
}

async function checkFixture(host, fixture, tools) {
  for (const name of fixture.acceptedSchemas) {
    const tool = tools.get(name)
    assert.ok(tool, 'missing tool ' + name)
    host.assertSupportedJsonSchema(tool.output.schema)
  }
  for (const item of fixture.invalidSchemas) {
    assert.throws(() => host.assertSupportedJsonSchema(item.schema), item.name)
  }
  for (const item of fixture.values) {
    const tool = tools.get(item.tool)
    assert.ok(tool, 'missing tool ' + item.tool)
    const errors = host.validateJsonSchemaValue(tool.output.schema, item.value, '')
    assert.deepEqual(errors, item.hostErrors, item.name)
  }
  console.log('host contract ok: ' + fixture.acceptedSchemas.length + ' schemas, ' + fixture.invalidSchemas.length + ' invalid schemas, ' + fixture.values.length + ' values')
}

const hostEntry = process.env.DSH_TOOLS_ENTRY
const host = await loadHost()
const tools = await collectTools()
if (process.argv.includes('--write')) {
  const fixture = await buildFixture(host, hostEntry, tools)
  const fixturePath = fileURLToPath(fixtureUrl)
  fs.mkdirSync(path.dirname(fixturePath), { recursive: true })
  fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + '\n')
  console.log('wrote ' + fixturePath)
} else {
  const fixture = JSON.parse(fs.readFileSync(fixtureUrl, 'utf8'))
  await checkFixture(host, fixture, tools)
}
fs.rmSync(root, { recursive: true, force: true })
