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
//
// validateOutput() and assertSupportedOutputSchema() intentionally mirror
// @deepseek-ai/dsh-tools' JSON Schema subset and diagnostic strings. The
// recorded host fixture is compared literally against this mirror.

export class OutputContractError extends Error {
  constructor(message, path) {
    super(message)
    this.name = 'OutputContractError'
    this.code = 'invalid_tool_output'
    this.path = path
  }
}

function hasIntrinsicConstructor(prototype, name) {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'constructor')
  const constructor = descriptor?.value
  if (typeof constructor !== 'function') return false
  try {
    return constructor.name === name
      && constructor.prototype === prototype
      && Function.prototype.toString.call(constructor) === 'function ' + name + '() { [native code] }'
  } catch {
    return false
  }
}

function isIntrinsicObjectPrototype(value) {
  try {
    return Object.getPrototypeOf(value) === null && hasIntrinsicConstructor(value, 'Object')
  } catch {
    return false
  }
}

// Realm-agnostic plain record, matching @deepseek-ai/dsh-tools. Accepting only
// this realm's Object.prototype would reject a cross-realm record that the host
// considers plain JSON.
function isPlainJsonRecord(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === null
      || (typeof prototype === 'object' && isIntrinsicObjectPrototype(prototype))
  } catch {
    return false
  }
}

function hasOnlyEnumerableStringKeys(value) {
  try {
    return Reflect.ownKeys(value)
      .every((key) => typeof key === 'string' && Object.prototype.propertyIsEnumerable.call(value, key))
  } catch {
    return false
  }
}

function hasOnlyArrayIndexKeys(value) {
  try {
    const keys = Reflect.ownKeys(value)
    for (const key of keys) {
      if (key === 'length') continue
      if (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length) return false
    }
    return true
  } catch {
    return false
  }
}

function isJsonSchemaRecord(value) {
  return isPlainJsonRecord(value) && hasOnlyEnumerableStringKeys(value)
}

function isPlainJsonArray(value) {
  if (!Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    if (!Array.isArray(prototype) || !hasIntrinsicConstructor(prototype, 'Array')) return false
    const objectPrototype = Object.getPrototypeOf(prototype)
    if (typeof objectPrototype !== 'object' || objectPrototype === null || !isIntrinsicObjectPrototype(objectPrototype)) return false
    if (Reflect.ownKeys(value).length !== value.length + 1) return false
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index)) return false
    }
    return true
  } catch {
    return false
  }
}

function isDenseArray(value) {
  return isPlainJsonArray(value)
}

function isJsonNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)
}

function isJsonValue(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return isJsonNumber(value)
  if (typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  let ok = false
  if (Array.isArray(value)) {
    ok = isPlainJsonArray(value) && value.every((entry) => isJsonValue(entry, seen))
  } else if (isPlainJsonRecord(value)) {
    // A plain JSON object has own enumerable string keys only, matching the
    // host isPlainJsonRecord check; non-enumerable and symbol keys are lossy.
    ok = hasOnlyEnumerableStringKeys(value)
      && Object.keys(value).every((key) => isJsonValue(value[key], seen))
  }
  seen.delete(value)
  return ok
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
      // Arrays have the same lossless rules as objects: extra, non-enumerable
      // and symbol keys are invisible to JSON.stringify, while an index getter
      // cannot be read safely. Strict mode rejects; repair mode copies only the
      // indexed values. A null or foreign prototype is also repaired by copying
      // into this realm's ordinary array.
      try {
        if (Object.getPrototypeOf(input) !== Array.prototype) repair(path, 'array prototype')
        else if (!hasOnlyArrayIndexKeys(input)) repair(path, 'non-enumerable or extra array key')
      } catch (error) {
        if (error instanceof OutputContractError) throw error
        throw new OutputContractError('工具输出包含无法无损序列化的值: array prototype', path)
      }
      out = []
      for (let index = 0; index < input.length; index += 1) {
        let rawChild
        try {
          rawChild = input[index]
        } catch {
          throw new OutputContractError('工具输出包含无法无损序列化的值: getter', path + '[' + index + ']')
        }
        const child = visit(rawChild, path + '[' + index + ']')
        out.push(child === undefined ? null : child)
      }
    } else if (isPlainJsonRecord(input)) {
      // Non-enumerable and symbol keys are invisible to JSON.stringify, so a
      // copy would silently lose them. Strict mode rejects; repair mode warns.
      if (!hasOnlyEnumerableStringKeys(input)) repair(path, 'non-enumerable or symbol key')
      out = {}
      for (const key of Object.keys(input)) {
        const childPath = pathKey(path, key)
        let rawChild
        try {
          rawChild = input[key]
        } catch {
          // A getter cannot be read without side effects or a thrown error, so
          // there is no lossless repair for this key: fail closed with the
          // contract error instead of leaking the original exception.
          throw new OutputContractError('工具输出包含无法无损序列化的值: getter', childPath)
        }
        const child = visit(rawChild, childPath)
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

const SCHEMA_TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']
const SCHEMA_TYPE_SET = new Set(SCHEMA_TYPES)
const CONSTRAINT_KEYWORDS = new Set(['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const'])
const ANNOTATION_KEYWORDS = new Set(['description', 'title', 'default', 'examples'])
const ONE_OF_SIBLING_KEYWORDS = ['properties', 'required', 'additionalProperties', 'items', 'enum', 'const']

function scalarMatches(type, value) {
  switch (type) {
    case 'string': return typeof value === 'string'
    case 'number': return isJsonNumber(value)
    case 'integer': return isJsonNumber(value) && Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    default: return false
  }
}

function typeMatches(value, type) {
  if (type === 'object') return isPlainJsonRecord(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'string') return typeof value === 'string'
  if (type === 'number') return isJsonNumber(value)
  if (type === 'integer') return isJsonNumber(value) && Number.isInteger(value)
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'null') return value === null
  return false
}

function propertyPath(path, key) {
  return path === '' ? key : path + '.' + key
}

function diagnosticPath(path) {
  return path === '' ? 'arguments' : path
}

function losslessValueViolation(path) {
  return ['"' + diagnosticPath(path) + '" must be a lossless JSON value']
}

function checkScalarValue(node, value, path) {
  const allowed = Object.hasOwn(node, 'enum') ? node.enum : undefined
  if (allowed !== undefined && !allowed.includes(value)) {
    return ['"' + diagnosticPath(path) + '" must be one of ' + JSON.stringify(allowed)]
  }
  if (Object.hasOwn(node, 'const') && value !== node.const) {
    return ['"' + diagnosticPath(path) + '" must be ' + JSON.stringify(node.const)]
  }
  return []
}

function validateValue(value, node, path) {
  try {
    return validateValueNode(value, node, path)
  } catch {
    // The host contains any exception raised while walking one valid schema
    // node and reports it at that node's path. Object and array nodes have a
    // type-specific lossless message instead of the generic value message.
    const type = isPlainJsonRecord(node) && Object.hasOwn(node, 'type') ? node.type : undefined
    if (type === 'object') return ['"' + diagnosticPath(path) + '" must be a lossless JSON object']
    if (type === 'array') return ['"' + diagnosticPath(path) + '" must be a dense lossless JSON array']
    return ['"' + diagnosticPath(path) + '" must be a lossless JSON value']
  }
}

function validateValueNode(value, node, path) {
  if (!isPlainJsonRecord(node)) return ['"' + diagnosticPath(path) + '" must be a lossless JSON value']

  const nodeType = Object.hasOwn(node, 'type') ? node.type : undefined
  if (nodeType !== undefined && !SCHEMA_TYPE_SET.has(nodeType)) {
    // The host treats an invalid type as an unconstrained node and only checks
    // that the value itself is lossless.
    return isJsonValue(value) ? [] : ['"' + diagnosticPath(path) + '" must be a lossless JSON value']
  }

  if (Object.hasOwn(node, 'oneOf')) {
    let matches = 0
    for (const branch of node.oneOf) {
      if (validateValue(value, branch, path).length === 0) matches += 1
    }
    return matches === 1 ? [] : ['"' + diagnosticPath(path) + '" must match exactly one oneOf branch (matched ' + matches + ')']
  }

  if (nodeType === undefined) return isJsonValue(value) ? [] : ['"' + diagnosticPath(path) + '" must be a lossless JSON value']

  switch (nodeType) {
    case 'object': {
      if (!isPlainJsonRecord(value)) return ['"' + diagnosticPath(path) + '" must be an object']
      const properties = Object.hasOwn(node, 'properties') ? (node.properties ?? {}) : {}
      const violations = []
      const required = Object.hasOwn(node, 'required') ? (node.required ?? []) : []
      for (const key of required) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) {
          violations.push('missing required property "' + propertyPath(path, key) + '"')
        }
      }
      for (const key of Object.keys(properties)) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) continue
        violations.push(...validateValue(value[key], properties[key], propertyPath(path, key)))
      }
      if (Object.hasOwn(node, 'additionalProperties') && node.additionalProperties === false) {
        for (const key of Object.keys(value)) {
          if (!Object.hasOwn(properties, key)) {
            violations.push('"' + propertyPath(path, key) + '" is not a declared property (additionalProperties: false)')
          }
        }
      }
      if (violations.length > 0) return violations
      return isJsonValue(value) ? [] : ['"' + diagnosticPath(path) + '" must be a lossless JSON object']
    }
    case 'array': {
      if (!Array.isArray(value)) return ['"' + diagnosticPath(path) + '" must be an array']
      const violations = []
      if (Object.hasOwn(node, 'items')) {
        const items = node.items
        // The host builds item frames with Array.prototype.flatMap, which skips
        // holes. A sparse array is therefore reported by the final density
        // check, not as an item-type error at a hole. An index getter, a null
        // prototype, or any prototype without flatMap throws while the host
        // builds those frames, and the host reports the generic lossless-value
        // violation for the array node.
        let prototype
        try {
          prototype = Object.getPrototypeOf(value)
        } catch {
          return losslessValueViolation(path)
        }
        if (prototype === null || typeof prototype.flatMap !== 'function') return losslessValueViolation(path)
        for (let index = 0; index < value.length; index += 1) {
          if (!Object.hasOwn(value, index)) continue
          let entry
          try {
            entry = value[index]
          } catch {
            return losslessValueViolation(path)
          }
          violations.push(...validateValue(entry, items, path + '[' + index + ']'))
        }
      }
      if (violations.length > 0) return violations
      return isJsonValue(value) ? [] : ['"' + diagnosticPath(path) + '" must be a dense lossless JSON array']
    }
    case 'string':
      return typeof value === 'string' ? checkScalarValue(node, value, path) : ['"' + diagnosticPath(path) + '" must be a string']
    case 'number':
      if (typeof value !== 'number') return ['"' + diagnosticPath(path) + '" must be a number']
      if (!isJsonNumber(value)) return ['"' + diagnosticPath(path) + '" must be a finite JSON number']
      return checkScalarValue(node, value, path)
    case 'integer':
      return isJsonNumber(value) && Number.isInteger(value)
        ? checkScalarValue(node, value, path)
        : ['"' + diagnosticPath(path) + '" must be an integer']
    case 'boolean':
      return typeof value === 'boolean' ? checkScalarValue(node, value, path) : ['"' + diagnosticPath(path) + '" must be a boolean']
    case 'null':
      return value === null ? checkScalarValue(node, value, path) : ['"' + diagnosticPath(path) + '" must be null']
    default:
      return []
  }
}

/**
 * Return a list of schema violations; an empty list means the value matches.
 * This mirrors validateJsonSchemaValue() from @deepseek-ai/dsh-tools, including
 * its path-qualified diagnostic strings.
 */
export function validateOutput(value, schema) {
  return validateValue(value, schema, '')
}

function assertSchemaNode(node, path, violations, seen) {
  if (!isJsonSchemaRecord(node)) {
    violations.push(path + ' must be a schema object')
    return
  }
  if (seen.has(node)) {
    violations.push(path + ' is circular')
    return
  }
  seen.add(node)

  for (const key of Object.keys(node)) {
    if (CONSTRAINT_KEYWORDS.has(key)) continue
    if (ANNOTATION_KEYWORDS.has(key)) {
      try {
        if (!isJsonValue(node[key])) violations.push(path + '.' + key + ' annotation must be lossless JSON data')
      } catch {
        violations.push(path + '.' + key + ' annotation must be lossless JSON data')
      }
      continue
    }
    violations.push(path + '.' + key + ' is not a supported keyword (subset: type/oneOf/properties/required/additionalProperties/items/enum/const + annotations)')
  }
  if (Object.hasOwn(node, 'description') && typeof node.description !== 'string') {
    violations.push(path + '.description must be a string')
  }
  if (Object.hasOwn(node, 'title') && typeof node.title !== 'string') {
    violations.push(path + '.title must be a string')
  }

  const hasType = Object.hasOwn(node, 'type')
  const hasOneOf = Object.hasOwn(node, 'oneOf')
  if (hasType && hasOneOf) {
    violations.push(path + ' cannot declare both type and oneOf')
    seen.delete(node)
    return
  }
  if (!hasType && !hasOneOf) {
    for (const key of ONE_OF_SIBLING_KEYWORDS) {
      if (Object.hasOwn(node, key)) violations.push(path + '.' + key + ' requires type or oneOf')
    }
    seen.delete(node)
    return
  }

  if (hasOneOf) {
    const oneOf = node.oneOf
    if (!isDenseArray(oneOf) || oneOf.length < 2) {
      violations.push(path + '.oneOf must be an array of at least two schemas')
    } else {
      for (let index = 0; index < oneOf.length; index += 1) {
        assertSchemaNode(oneOf[index], path + '.oneOf[' + index + ']', violations, seen)
      }
    }
    for (const key of ONE_OF_SIBLING_KEYWORDS) {
      if (Object.hasOwn(node, key)) violations.push(path + '.' + key + ' is not supported beside oneOf')
    }
    seen.delete(node)
    return
  }

  const type = node.type
  if (typeof type !== 'string' || !SCHEMA_TYPE_SET.has(type)) {
    violations.push(Array.isArray(type)
      ? path + '.type must be a single type string (type arrays are not supported)'
      : path + '.type must be one of ' + SCHEMA_TYPES.join('/'))
    seen.delete(node)
    return
  }

  const allowedFor = {
    properties: ['object'],
    required: ['object'],
    additionalProperties: ['object'],
    items: ['array'],
    enum: ['string', 'number', 'integer', 'boolean', 'null'],
    const: ['string', 'number', 'integer', 'boolean', 'null'],
  }
  for (const [key, types] of Object.entries(allowedFor)) {
    if (Object.hasOwn(node, key) && !types.includes(type)) {
      violations.push(path + '.' + key + ' is not supported on type "' + type + '"')
    }
  }

  if (type === 'object') {
    const properties = Object.hasOwn(node, 'properties') ? node.properties : undefined
    if (Object.hasOwn(node, 'properties')) {
      if (!isJsonSchemaRecord(properties)) {
        violations.push(path + '.properties must be an object of schemas')
      } else {
        for (const [key, child] of Object.entries(properties)) {
          assertSchemaNode(child, path + '.properties.' + key, violations, seen)
        }
      }
    }
    if (Object.hasOwn(node, 'required')) {
      const required = node.required
      if (!isDenseArray(required) || required.some((entry) => typeof entry !== 'string')) {
        violations.push(path + '.required must be an array of strings')
      } else {
        const declared = isJsonSchemaRecord(properties) ? properties : {}
        for (const key of required) {
          if (!Object.hasOwn(declared, key)) violations.push(path + '.required names "' + key + '" which is not in properties')
        }
      }
    }
    if (Object.hasOwn(node, 'additionalProperties') && typeof node.additionalProperties !== 'boolean') {
      violations.push(path + '.additionalProperties must be a boolean')
    }
  } else if (type === 'array') {
    if (Object.hasOwn(node, 'items')) {
      assertSchemaNode(node.items, path + '.items', violations, seen)
    }
  } else {
    const hasEnum = Object.hasOwn(node, 'enum')
    const allowed = hasEnum ? node.enum : undefined
    const enumValid = isDenseArray(allowed) && allowed.length > 0 && allowed.every((entry) => scalarMatches(type, entry))
    if (hasEnum && !enumValid) {
      violations.push(path + '.enum must be a non-empty array of ' + type + ' values')
    }
    const hasConst = Object.hasOwn(node, 'const')
    const declaredConst = hasConst ? node.const : undefined
    const constValid = scalarMatches(type, declaredConst)
    if (hasConst) {
      if (!constValid) {
        violations.push(path + '.const must be a ' + type + ' value')
      } else if (enumValid && !allowed.includes(declaredConst)) {
        violations.push(path + '.const must be one of ' + path + '.enum when both are declared')
      }
    }
  }

  seen.delete(node)
}

/**
 * Assert that an output schema stays inside the subset the DSH host enforces.
 * The diagnostic strings are intentionally identical to the host's
 * assertSupportedJsonSchema() so fixtures can compare them literally.
 */
export function assertSupportedOutputSchema(schema) {
  const violations = []
  assertSchemaNode(schema, 'schema', violations, new Set())
  if (violations.length > 0) throw new Error('unsupported JSON schema: ' + violations.join('; '))
  return true
}
