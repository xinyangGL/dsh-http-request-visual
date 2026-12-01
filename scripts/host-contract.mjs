// Live/recorded contract check against the real DSH tool-schema validator.
//
// The plugin ships output schemas; the DSH host rejects schemas outside its
// supported JSON-Schema subset before a tool is registered. Keep a recorded
// fixture so CI can check the local mirror without a DSH installation
// (scripts/host-fixture.mjs), and run this script with a real host to refresh
// or verify the fixture.
//
// Usage:
//   DSH_TOOLS_ENTRY=<path-to>/@deepseek-ai/dsh-tools/lib/index.js node scripts/host-contract.mjs --write
//   DSH_TOOLS_ENTRY=<path-to>/@deepseek-ai/dsh-tools/lib/index.js node scripts/host-contract.mjs --check
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const fixtureUrl = new URL('../test/fixtures/dsh-schema-contract.json', import.meta.url)
const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
let root = null

function ensureRoot() {
  if (root !== null) return root
  // Repo-local scratch avoids depending on a writable OS temp directory.
  root = path.join(repoRoot, '.tmp-host-contract-' + process.pid)
  process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
  process.env.DSH_HOME = path.join(root, 'home')
  return root
}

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
  {
    name: 'required names a missing property',
    schema: { type: 'object', required: ['x'], properties: {} },
  },
  {
    name: 'empty scalar enum',
    schema: { type: 'string', enum: [] },
  },
  {
    name: 'const of the wrong scalar type',
    schema: { type: 'string', const: 1 },
  },
  {
    name: 'const outside enum',
    schema: { type: 'string', enum: ['a', 'b'], const: 'c' },
  },
  {
    name: 'unknown keyword',
    schema: { type: 'string', format: 'email' },
  },
  {
    name: 'description is not a string',
    schema: { type: 'string', description: 1 },
  },
  {
    name: 'additionalProperties is not a boolean',
    schema: { type: 'object', additionalProperties: 'yes' },
  },
  {
    name: 'properties is not an object',
    schema: { type: 'object', properties: [] },
  },
  {
    name: 'oneOf with a sibling constraint',
    schema: { oneOf: [{ type: 'string' }, { type: 'null' }], properties: {} },
  },
  {
    name: 'invalid type string',
    schema: { type: 'map' },
  },
  {
    name: 'required is not an array',
    schema: { type: 'object', required: 'x' },
  },
  {
    name: 'enum values of wrong scalar type',
    schema: { type: 'number', enum: ['x'] },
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
  {
    name: 'nested required property',
    schema: { type: 'object', additionalProperties: true, properties: { child: { type: 'object', required: ['x'], properties: {} } } },
    value: { child: {} },
  },
  {
    name: 'additional property rejected',
    schema: { type: 'object', additionalProperties: false, properties: { a: { type: 'number' } } },
    value: { a: 1, b: 2 },
  },
  {
    name: 'array item type',
    schema: { type: 'array', items: { type: 'number' } },
    value: [1, 'x'],
  },
  {
    name: 'integer item type',
    schema: { type: 'array', items: { type: 'integer' } },
    value: [1.5],
  },
  {
    name: 'scalar enum value',
    schema: { type: 'object', additionalProperties: true, properties: { state: { type: 'string', enum: ['a', 'b'] } } },
    value: { state: 'c' },
  },
  {
    name: 'scalar const value',
    schema: { type: 'object', additionalProperties: true, properties: { kind: { type: 'string', const: 'a' } } },
    value: { kind: 'b' },
  },
  {
    name: 'object root wrong type',
    schema: { type: 'object', additionalProperties: true },
    value: 1,
  },
]

const specialValueCases = [
  {
    name: 'non-enumerable own key',
    kind: 'nonEnumerable',
    schema: { type: 'object', additionalProperties: true },
  },
  {
    name: 'symbol own key',
    kind: 'symbol',
    schema: { type: 'object', additionalProperties: true },
  },
  {
    name: 'throwing enumerable getter',
    kind: 'throwingGetter',
    schema: { type: 'object', additionalProperties: true },
  },
  {
    name: 'array extra own key',
    kind: 'arrayExtraKey',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array non-enumerable own key',
    kind: 'arrayNonEnumerableKey',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array symbol own key',
    kind: 'arraySymbolKey',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array throwing index getter',
    kind: 'arrayThrowingGetter',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array null prototype',
    kind: 'arrayNullPrototype',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array cross-realm intrinsic prototype',
    kind: 'arrayCrossRealm',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array throwing length getter',
    kind: 'arrayThrowingLength',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array throwing getPrototypeOf trap',
    kind: 'arrayThrowingPrototype',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array throwing flatMap getter',
    kind: 'arrayThrowingFlatMap',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array custom flatMap frame',
    kind: 'arrayCustomFlatMap',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array custom flatMap primitive frame node',
    kind: 'arrayCustomFlatMapPrimitiveNode',
    schema: { type: 'array', items: { type: 'string' } },
  },
  {
    name: 'array custom flatMap unsupported frame node type',
    kind: 'arrayCustomFlatMapBadNodeType',
    schema: { type: 'array', items: { type: 'string' } },
  },
]

function specialValue(kind) {
  if (kind === 'nonEnumerable') {
    const value = {}
    Object.defineProperty(value, 'hidden', { value: 1, enumerable: false })
    return value
  }
  if (kind === 'symbol') {
    const value = {}
    value[Symbol('hidden')] = 1
    return value
  }
  if (kind === 'throwingGetter') {
    const value = {}
    Object.defineProperty(value, 'a', {
      enumerable: true,
      get() {
        throw new Error('getter exploded')
      },
    })
    return value
  }
  if (kind === 'arrayExtraKey') {
    const value = ['a']
    value.extra = 'x'
    return value
  }
  if (kind === 'arrayNonEnumerableKey') {
    const value = ['a']
    Object.defineProperty(value, 'hidden', { value: 1, enumerable: false })
    return value
  }
  if (kind === 'arraySymbolKey') {
    const value = ['a']
    value[Symbol('hidden')] = 1
    return value
  }
  if (kind === 'arrayThrowingGetter') {
    const value = ['a']
    Object.defineProperty(value, '0', {
      enumerable: true,
      get() {
        throw new Error('index exploded')
      },
    })
    return value
  }
  if (kind === 'arrayNullPrototype') {
    const value = ['a']
    Object.setPrototypeOf(value, null)
    return value
  }
  if (kind === 'arrayCrossRealm') return vm.runInNewContext('["a"]')
  if (kind === 'arrayThrowingLength') {
    return new Proxy(['a'], {
      get(target, key, receiver) {
        if (key === 'length') throw new Error('length exploded')
        return Reflect.get(target, key, receiver)
      },
    })
  }
  if (kind === 'arrayThrowingPrototype') {
    return new Proxy(['a'], {
      getPrototypeOf() {
        throw new Error('prototype exploded')
      },
    })
  }
  if (kind === 'arrayThrowingFlatMap') {
    return new Proxy(['a'], {
      get(target, key, receiver) {
        if (key === 'flatMap') throw new Error('flatMap exploded')
        return Reflect.get(target, key, receiver)
      },
    })
  }
  if (kind === 'arrayCustomFlatMap') {
    const value = ['a']
    value.flatMap = () => [{ node: { type: 'string' }, value: 'a', path: '[0]' }]
    return value
  }
  if (kind === 'arrayCustomFlatMapPrimitiveNode') {
    const value = ['a']
    value.flatMap = () => [{ node: 'x', value: 'a', path: '[0]' }]
    return value
  }
  if (kind === 'arrayCustomFlatMapBadNodeType') {
    const value = ['a']
    value.flatMap = () => [{ node: { type: 'bogus' }, value: 'a', path: '[0]' }]
    return value
  }
  throw new Error('unknown special value kind: ' + kind)
}

function loadHost(entry) {
  if (!entry) throw new Error('DSH_TOOLS_ENTRY must point at @deepseek-ai/dsh-tools/lib/index.js')
  return import(pathToFileURL(entry).href)
}

async function collectTools() {
  ensureRoot()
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

function schemaFor(item, tools) {
  if (item.schema) return item.schema
  const tool = tools.get(item.tool)
  assert.ok(tool, 'missing tool ' + item.tool)
  return tool.output.schema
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
  const specialValues = specialValueCases.map((item) => {
    const hostErrors = host.validateJsonSchemaValue(item.schema, specialValue(item.kind), '')
    return { name: item.name, kind: item.kind, schema: item.schema, hostErrors }
  })
  const values = valueCases.map((item) => {
    const schema = schemaFor(item, tools)
    const hostErrors = host.validateJsonSchemaValue(schema, item.value, '')
    const recorded = { name: item.name }
    if (item.tool) recorded.tool = item.tool
    if (item.schema) recorded.schema = item.schema
    recorded.value = item.value
    recorded.hostErrors = hostErrors
    return recorded
  })
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    host: {
      module: '@deepseek-ai/dsh-tools',
      version: hostVersion(entry),
      validators: ['assertSupportedJsonSchema', 'validateJsonSchemaValue'],
    },
    note: 'Recorded from the real DSH host; regenerate with node scripts/host-contract.mjs --write and DSH_TOOLS_ENTRY set. Replay with node scripts/host-fixture.mjs.',
    acceptedSchemas,
    invalidSchemas: invalid,
    values,
    specialValues,
  }
}

async function checkFixture(host, fixture, tools) {
  for (const name of fixture.acceptedSchemas) {
    const tool = tools.get(name)
    assert.ok(tool, 'missing tool ' + name)
    host.assertSupportedJsonSchema(tool.output.schema)
  }
  for (const item of fixture.invalidSchemas) {
    let message = ''
    try {
      host.assertSupportedJsonSchema(item.schema)
    } catch (error) {
      message = error.message
    }
    assert.equal(message, item.hostError, item.name)
  }
  for (const item of fixture.values) {
    const errors = host.validateJsonSchemaValue(schemaFor(item, tools), item.value, '')
    assert.deepEqual(errors, item.hostErrors, item.name)
  }
  for (const item of fixture.specialValues) {
    const errors = host.validateJsonSchemaValue(item.schema, specialValue(item.kind), '')
    assert.deepEqual(errors, item.hostErrors, item.name)
  }
  console.log('host contract ok: ' + fixture.acceptedSchemas.length + ' schemas, '
    + fixture.invalidSchemas.length + ' invalid schemas, '
    + (fixture.values.length + fixture.specialValues.length) + ' values')
}

async function main() {
  const hostEntry = process.env.DSH_TOOLS_ENTRY
  if (!hostEntry) {
    console.error('DSH_TOOLS_ENTRY must point at @deepseek-ai/dsh-tools/lib/index.js')
    process.exitCode = 2
    return
  }
  const host = await loadHost(hostEntry)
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
}

try {
  await main()
} finally {
  if (root !== null) fs.rmSync(root, { recursive: true, force: true })
}
