// Replay the recorded DSH host contract against the local mirror.
//
// No DSH installation is required. This is the CI-friendly counterpart to
// scripts/host-contract.mjs (which refreshes the fixture from a real host).
//
// Usage: node scripts/host-fixture.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const fixturePath = fileURLToPath(new URL('../test/fixtures/dsh-schema-contract.json', import.meta.url))
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

// Keep scratch space beside the checkout instead of requiring a writable OS
// temp directory (sandboxed CI environments frequently deny mkdtemp).
const root = path.join(repoRoot, '.tmp-host-fixture-' + process.pid)
process.env.DSH_HTTP_VISUAL_DIR = path.join(root, 'data')
process.env.DSH_HOME = path.join(root, 'home')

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

function schemaFor(item, tools) {
  if (item.schema) return item.schema
  const tool = tools.get(item.tool)
  assert.ok(tool, 'missing tool ' + item.tool)
  return tool.output.schema
}

try {
  const contract = await import('../src/host/output-contract.js')
  const tools = await collectTools()
  assert.deepEqual(fixture.acceptedSchemas, [...tools.keys()].sort())
  for (const name of fixture.acceptedSchemas) {
    contract.assertSupportedOutputSchema(tools.get(name).output.schema)
  }
  for (const item of fixture.invalidSchemas) {
    assert.throws(
      () => contract.assertSupportedOutputSchema(item.schema),
      (error) => {
        assert.equal(error.message, item.hostError, item.name)
        return true
      },
      item.name,
    )
  }
  for (const item of fixture.values) {
    const localErrors = contract.validateOutput(item.value, schemaFor(item, tools))
    assert.deepEqual(localErrors, item.hostErrors, item.name)
  }
  for (const item of fixture.specialValues) {
    const localErrors = contract.validateOutput(specialValue(item.kind), item.schema)
    assert.deepEqual(localErrors, item.hostErrors, item.name)
  }
  console.log('host fixture ok: ' + fixture.acceptedSchemas.length + ' schemas, '
    + fixture.invalidSchemas.length + ' invalid schemas, '
    + (fixture.values.length + fixture.specialValues.length) + ' values')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
