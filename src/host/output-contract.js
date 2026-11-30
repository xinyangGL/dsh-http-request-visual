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
      // A tool result must be a JSON value. There is no lossless repair for a
      // top-level undefined, so reject it even in repair mode.
      if (path === '$') throw new OutputContractError('工具输出不能是 undefined', path)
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
          // Define rather than assign so a key named "__proto__" stays an own
          // enumerable property instead of changing the result's prototype.
          Object.defineProperty(out, key, {
            value: child,
            enumerable: true,
            configurable: true,
            writable: true,
          })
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

function sameJsonValue(left, right) {
  if (Object.is(left, right)) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (Array.isArray(left)) {
    return left.length === right.length && left.every((item, index) => sameJsonValue(item, right[index]))
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return leftKeys.length === rightKeys.length && leftKeys.every((key) => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]))
}

function validateNode(value, schema, path, errors) {
  if (schema === null || schema === undefined || typeof schema !== 'object') return
  const hasType = Object.hasOwn(schema, 'type')
  const hasOneOf = Object.hasOwn(schema, 'oneOf')
  if (hasType && hasOneOf) {
    errors.push({ path, message: 'cannot declare both type and oneOf' })
    return
  }
  const hasConstraint = ['properties', 'required', 'additionalProperties', 'items', 'enum', 'const'].some((key) => Object.hasOwn(schema, key))
  if (!hasType && !hasOneOf) {
    if (hasConstraint) errors.push({ path, message: 'must declare type or oneOf' })
    return
  }
  if (Array.isArray(schema.type)) {
    errors.push({ path, message: 'type must be a single string; use oneOf for unions' })
    return
  }
  if (hasOneOf) {
    if (!Array.isArray(schema.oneOf)) {
      errors.push({ path, message: 'oneOf must be an array of at least two schemas' })
      return
    }
    let matches = 0
    for (const branch of schema.oneOf) {
      const branchErrors = []
      validateNode(value, branch, path, branchErrors)
      if (branchErrors.length === 0) matches += 1
    }
    if (matches !== 1) errors.push({ path, message: 'must match exactly one oneOf branch (matched ' + matches + ')' })
    return
  }
  if (typeof schema.type === 'string' && !typeMatches(value, schema.type)) {
    errors.push({ path, message: 'expected ' + schema.type + ', got ' + describe(value) })
    return
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => candidate === value)) {
    errors.push({ path, message: 'value is not in enum' })
  }
  if (Object.hasOwn(schema, 'const') && !sameJsonValue(value, schema.const)) {
    errors.push({ path, message: 'must equal ' + describe(schema.const) })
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

const SUPPORTED_SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const ANNOTATION_KEYWORDS = new Set(['description', 'title', 'default', 'examples'])
const CONSTRAINT_KEYWORDS = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const']
const SCHEMA_KEYWORDS = new Set([...CONSTRAINT_KEYWORDS, 'oneOf', ...ANNOTATION_KEYWORDS])

function assertSchemaNode(schema, path, errors) {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    errors.push({ path, message: 'schema must be an object' })
    return
  }
  for (const key of Object.keys(schema)) {
    if (!SCHEMA_KEYWORDS.has(key)) {
      errors.push({ path: pathKey(path, key), message: 'unsupported schema keyword' })
    }
  }
  if (Object.hasOwn(schema, 'type')) {
    if (typeof schema.type !== 'string' || !SUPPORTED_SCHEMA_TYPES.has(schema.type)) {
      errors.push({ path: pathKey(path, 'type'), message: 'type must be one of ' + [...SUPPORTED_SCHEMA_TYPES].join('|') })
    }
  }
  const hasConstraint = CONSTRAINT_KEYWORDS.some((key) => Object.hasOwn(schema, key))
  if (!Object.hasOwn(schema, 'type') && !Object.hasOwn(schema, 'oneOf') && hasConstraint) {
    errors.push({ path, message: 'schema must declare type or oneOf' })
  }
  if (Object.hasOwn(schema, 'type') && Object.hasOwn(schema, 'oneOf')) {
    errors.push({ path, message: 'cannot declare both type and oneOf' })
  }
  if (Object.hasOwn(schema, 'oneOf')) {
    if (!Array.isArray(schema.oneOf) || schema.oneOf.length < 2) {
      errors.push({ path: pathKey(path, 'oneOf'), message: 'oneOf must be an array of at least two schemas' })
    } else {
      for (let index = 0; index < schema.oneOf.length; index += 1) {
        assertSchemaNode(schema.oneOf[index], path + '.oneOf[' + index + ']', errors)
      }
      for (const key of CONSTRAINT_KEYWORDS) {
        if (Object.hasOwn(schema, key)) {
          errors.push({ path: pathKey(path, key), message: 'keywords are not allowed beside oneOf' })
        }
      }
    }
  }
  if (Object.hasOwn(schema, 'properties')) {
    if (schema.properties === null || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) {
      errors.push({ path: pathKey(path, 'properties'), message: 'properties must be an object' })
    } else {
      for (const key of Object.keys(schema.properties)) {
        assertSchemaNode(schema.properties[key], path + '.properties.' + key, errors)
      }
    }
  }
  if (Object.hasOwn(schema, 'required')) {
    if (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== 'string')) {
      errors.push({ path: pathKey(path, 'required'), message: 'required must be an array of strings' })
    } else if (schema.properties !== null && typeof schema.properties === 'object') {
      for (const key of schema.required) {
        if (!Object.hasOwn(schema.properties, key)) {
          errors.push({ path: pathKey(path, 'required'), message: 'required names "' + key + '" which is not in properties' })
        }
      }
    }
  }
  if (Object.hasOwn(schema, 'additionalProperties') && typeof schema.additionalProperties !== 'boolean') {
    errors.push({ path: pathKey(path, 'additionalProperties'), message: 'additionalProperties must be a boolean' })
  }
  if (Object.hasOwn(schema, 'type') && schema.type !== 'object') {
    for (const key of ['properties', 'required', 'additionalProperties']) {
      if (Object.hasOwn(schema, key)) {
        errors.push({ path: pathKey(path, key), message: 'is only supported when type is object' })
      }
    }
  }
  if (Object.hasOwn(schema, 'type') && schema.type !== 'array' && Object.hasOwn(schema, 'items')) {
    errors.push({ path: pathKey(path, 'items'), message: 'is only supported when type is array' })
  }
  if (Object.hasOwn(schema, 'items')) {
    assertSchemaNode(schema.items, path + '.items', errors)
  }
  if (Object.hasOwn(schema, 'enum') && !Array.isArray(schema.enum)) {
    errors.push({ path: pathKey(path, 'enum'), message: 'enum must be an array' })
  }
}

/**
 * Assert that an output schema stays inside the subset the DSH host enforces:
 * one scalar type (or exactly-one oneOf), object properties/required, array
 * items, boolean additionalProperties, enum/const, and annotations. This is a
 * local mirror so contract tests catch unsupported schema constructs early.
 */
export function assertSupportedOutputSchema(schema) {
  const errors = []
  assertSchemaNode(schema, '$', errors)
  if (errors.length > 0) throw new Error('unsupported output schema: ' + errors.map((error) => error.path + ': ' + error.message).join('; '))
  return true
}
