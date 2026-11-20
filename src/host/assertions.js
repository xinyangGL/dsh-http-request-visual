// Response assertions. Every assertion is evaluated, failures never stop the
// others, and the returned shape is stable for both the panel and the tools.

import { str, truncateText } from './util.js'

const OPS = new Set([
  'eq', 'neq', 'contains', 'not_contains', 'matches', 'not_matches',
  'gt', 'gte', 'lt', 'lte', 'exists', 'type', 'length', 'in',
])

function pathTokens(path) {
  const value = str(path, '').trim()
  if (value === '' || value === '$') return []
  const tokens = []
  let i = value.startsWith('$') ? 1 : 0
  let buffer = ''
  while (i < value.length) {
    const ch = value[i]
    if (ch === '.') {
      if (buffer !== '') {
        tokens.push(buffer)
        buffer = ''
      }
      i += 1
      continue
    }
    if (ch === '[') {
      if (buffer !== '') {
        tokens.push(buffer)
        buffer = ''
      }
      const end = value.indexOf(']', i)
      if (end === -1) return null
      let inner = value.slice(i + 1, end).trim()
      if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
        inner = inner.slice(1, -1)
      }
      tokens.push(inner)
      i = end + 1
      continue
    }
    buffer += ch
    i += 1
  }
  if (buffer !== '') tokens.push(buffer)
  return tokens
}

export function getPath(root, path) {
  const tokens = pathTokens(path)
  if (tokens === null) return { found: false }
  let current = root
  for (const token of tokens) {
    if (current === null || current === undefined) return { found: false }
    if (Array.isArray(current)) {
      const index = Number(token)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { found: false }
      current = current[index]
      continue
    }
    if (typeof current !== 'object') return { found: false }
    if (!Object.prototype.hasOwnProperty.call(current, token)) return { found: false }
    current = current[token]
  }
  return { found: true, value: current }
}

function toComparable(value) {
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value)
  return value
}

function looseEqual(a, b) {
  if (a === b) return true
  if (typeof a === 'number' || typeof b === 'number') {
    const numbers = [Number(a), Number(b)]
    if (Number.isFinite(numbers[0]) && Number.isFinite(numbers[1])) return numbers[0] === numbers[1]
  }
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b)
    } catch {
      return false
    }
  }
  return String(a) === String(b)
}

export function statusMatches(expected, status) {
  const value = str(expected, '').trim()
  if (value === '') return false
  const parts = value.split(',').map((part) => part.trim()).filter((part) => part !== '')
  for (const part of parts) {
    const range = /^([1-5])xx$/i.exec(part)
    if (range !== null) {
      if (Math.floor(status / 100) === Number(range[1])) return true
      continue
    }
    const number = Number(part)
    if (Number.isInteger(number) && number === status) return true
  }
  return false
}

function typeMatches(expected, value) {
  const type = str(expected, '').trim().toLowerCase()
  if (type === 'null') return value === null
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'string') return typeof value === 'string'
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'integer') return Number.isInteger(value)
  return false
}

function applyOp(op, actual, expected, found) {
  switch (op) {
    case 'eq':
      return found && looseEqual(actual, expected)
    case 'neq':
      return !found || !looseEqual(actual, expected)
    case 'contains':
      if (found && Array.isArray(actual)) return actual.some((item) => looseEqual(item, expected))
      return found && String(actual).includes(String(expected))
    case 'not_contains':
      if (found && Array.isArray(actual)) return !actual.some((item) => looseEqual(item, expected))
      return !found || !String(actual).includes(String(expected))
    case 'matches':
      if (!found) return false
      try {
        return new RegExp(String(expected)).test(String(actual))
      } catch {
        return false
      }
    case 'not_matches':
      if (!found) return true
      try {
        return !new RegExp(String(expected)).test(String(actual))
      } catch {
        return false
      }
    case 'gt':
      return found && toComparable(actual) > toComparable(expected)
    case 'gte':
      return found && toComparable(actual) >= toComparable(expected)
    case 'lt':
      return found && toComparable(actual) < toComparable(expected)
    case 'lte':
      return found && toComparable(actual) <= toComparable(expected)
    case 'exists':
      return found && actual !== undefined
    case 'type':
      return found && typeMatches(expected, actual)
    case 'length':
      return found && (Array.isArray(actual) || typeof actual === 'string') && actual.length === Number(expected)
    case 'in': {
      const options = String(expected).split(',').map((part) => part.trim())
      return found && options.some((option) => looseEqual(option, actual))
    }
    default:
      return false
  }
}

function displayValue(value) {
  if (value === undefined) return ''
  if (typeof value === 'string') return truncateText(value, 300).text
  try {
    return truncateText(JSON.stringify(value), 300).text
  } catch {
    return String(value)
  }
}

export function evaluateAssertions(assertions, context) {
  const results = []
  const list = Array.isArray(assertions) ? assertions.filter((item) => item && item.enabled !== false) : []
  let parsedJson = null
  let jsonError = null
  if (typeof context.bodyText === 'string' && context.bodyText.trim() !== '') {
    try {
      parsedJson = JSON.parse(context.bodyText)
    } catch (error) {
      jsonError = String(error && error.message ? error.message : error)
    }
  }
  for (let index = 0; index < list.length; index += 1) {
    const assertion = list[index]
    const type = str(assertion.type, '')
    const op = OPS.has(str(assertion.op, '')) ? assertion.op : 'eq'
    const expected = assertion.expected === undefined ? '' : assertion.expected
    let found = true
    let actual
    let error = null
    if (type === 'status') {
      actual = context.status
      results.push({
        index, type, op, expected: String(expected), actual: String(actual),
        passed: statusMatches(expected, context.status), error: null,
      })
      continue
    }
    if (type === 'time') {
      actual = context.ms
      results.push({
        index, type, op, expected: String(expected), actual: String(actual),
        passed: applyOp(op === 'eq' ? 'lte' : op, actual, expected, true), error: null,
      })
      continue
    }
    if (type === 'header') {
      const name = str(assertion.header, '').trim().toLowerCase()
      const header = (context.headers || []).find((row) => String(row.key).toLowerCase() === name)
      found = header !== undefined
      actual = found ? header.value : undefined
      results.push({
        index, type, op, header: str(assertion.header, ''), expected: String(expected),
        actual: displayValue(actual), passed: applyOp(op, actual, expected, found), error: null,
      })
      continue
    }
    if (type === 'body') {
      actual = context.bodyText
      results.push({
        index, type, op, expected: String(expected), actual: displayValue(actual),
        passed: applyOp(op, actual, expected, true), error: null,
      })
      continue
    }
    if (type === 'json') {
      if (jsonError !== null) {
        found = false
        actual = undefined
        error = '响应不是合法 JSON: ' + jsonError
      } else {
        const result = getPath(parsedJson, assertion.path)
        found = result.found
        actual = result.value
      }
      results.push({
        index, type, op, path: str(assertion.path, '$'), expected: String(expected),
        actual: displayValue(actual), passed: applyOp(op, actual, expected, found), error,
      })
      continue
    }
    results.push({
      index, type, op, expected: String(expected), actual: '', passed: false,
      error: '未知断言类型: ' + type,
    })
  }
  const passed = results.filter((item) => item.passed).length
  return { passed, total: results.length, results }
}
