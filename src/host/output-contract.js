// Tool-output contract helpers.
//
// The host accepts a tool result only when it is lossless JSON and matches the
// tool's declared output schema. The tools build their values by hand, so this
// module is the single boundary that makes those values safe:
//
//   execute() -> sanitizeOutput() -> host lossless/schema validation
//
// sanitizeOutput() removes undefined object keys, turns undefined array slots
// and non-finite numbers into null, and rejects values JSON cannot represent
// (BigInt, functions, symbols, cycles, class instances). The same invariants
// are exposed as assertLossless()/validateOutput() for contract tests.

export class OutputContractError extends Error {
  constructor(message, path) {
    super(message)
    this.name = 'OutputContractError'
    this.code = 'invalid_tool_output'
    this.path = path
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function describe(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function pathKey(path, key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? path + '.' + key : path + '[' + JSON.stringify(key) + ']'
}

/**
 * Return a JSON-safe copy of a tool result.
 *
 * options.strict: throw on the first violation instead of repairing it.
 * options.onRepair: called with { path, kind } for every repaired value.
 */
export function sanitizeOutput(value, options = {}) {
  const strict = options.strict === true
  const onRepair = typeof options.onRepair === 'function' ? options.onRepair : null
  const seen = new WeakSet()

  function repair(path, kind) {
    if (strict) throw new OutputContractError('工具输出包含无法无损序列化的值: ' + kind, path)
    if (onRepair !== null) onRepair({ path, kind })
  }

  function visit(input, path) {
    if (input === undefined) {
      repair(path, 'undefined')
      return undefined
    }
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) {
        repair(path, String(input))
        return null
      }
      if (Object.is(input, -0)) {
        repair(path, '-0')
        return 0
      }
      return input
    }
    if (typeof input === 'bigint' || typeof input === 'function' || typeof input === 'symbol') {
      throw new OutputContractError('工具输出包含无法无损序列化的值: ' + typeof input, path)
    }
    if (input === null || typeof input !== 'object') return input
    if (seen.has(input)) {
      throw new OutputContractError('工具输出包含循环引用', path)
    }
    seen.add(input)
    let out
    if (Array.isArray(input)) {
      out = []
      for (let index = 0; index < input.length; index += 1) {
        const child = visit(input[index], path + '[' + index + ']')
        out.push(child === undefined ? null : child)
      }
    } else if (isPlainObject(input)) {
      out = {}
      for (const key of Object.keys(input)) {
        const childPath = pathKey(path, key)
        const child = visit(input[key], childPath)
        if (child === undefined) {
          // visit() already reported the undefined value; omit the key so the
          // object stays lossless instead of carrying an explicit undefined.
        } else {
          out[key] = child
        }
      }
    } else {
      throw new OutputContractError('工具输出包含非普通对象: ' + describe(input), path)
    }
    seen.delete(input)
    return out
  }

  return visit(value, '$')
}

/**
 * Throw when a value would fail the host's lossless-JSON check.
 * Returns the sanitized copy on success.
 */
export function assertLossless(value) {
  return sanitizeOutput(value, { strict: true })
}

function typeMatches(value, type) {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    case 'array':
      return Array.isArray(value)
    case 'string':
      return typeof value === 'string'
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'null':
      return value === null
    default:
      return true
  }
}

function validateNode(value, schema, path, errors) {
  if (schema === null || schema === undefined || typeof schema !== 'object') return
  if (Array.isArray(schema.type)) {
    if (!schema.type.some((type) => typeMatches(value, type))) {
      errors.push({ path, message: 'expected one of ' + schema.type.join('|') + ', got ' + describe(value) })
      return
    }
  } else if (typeof schema.type === 'string' && !typeMatches(value, schema.type)) {
    errors.push({ path, message: 'expected ' + schema.type + ', got ' + describe(value) })
    return
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => candidate === value)) {
    errors.push({ path, message: 'value is not in enum' })
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties !== null && typeof schema.properties === 'object' ? schema.properties : {}
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) errors.push({ path: pathKey(path, key), message: 'is required' })
      }
    }
    for (const key of Object.keys(properties)) {
      if (Object.hasOwn(value, key)) validateNode(value[key], properties[key], pathKey(path, key), errors)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) errors.push({ path: pathKey(path, key), message: 'is not declared in schema' })
      }
    }
  }

  if (Array.isArray(value) && schema.items !== null && typeof schema.items === 'object') {
    for (let index = 0; index < value.length; index += 1) {
      validateNode(value[index], schema.items, path + '[' + index + ']', errors)
    }
  }
}

/**
 * Return a list of schema violations; an empty list means the value matches.
 * This is a deliberately small JSON-Schema subset (type/properties/required/
 * items/enum/additionalProperties), enough for the eight tool schemas.
 */
export function validateOutput(value, schema) {
  const errors = []
  validateNode(value, schema, '$', errors)
  return errors
}
