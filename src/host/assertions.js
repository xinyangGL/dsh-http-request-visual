// Response assertions. Every assertion is evaluated, failures never stop the
// others, and the returned shape is stable for both the panel and the tools.

import { str, truncateText } from './util.js'

export const ASSERTION_OPS = [
  'eq', 'neq', 'contains', 'not_contains', 'matches', 'not_matches',
  'gt', 'gte', 'lt', 'lte', 'exists', 'type', 'length', 'in',
]
const OPS = new Set(ASSERTION_OPS)

// Status and time assertions have narrower semantics than text/JSON values:
// status compares the numeric code and time compares elapsed milliseconds.
export const ASSERTION_TYPE_OPS = {
  status: ['eq', 'neq', 'in'],
  time: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'],
}
const STATUS_OPS = new Set(ASSERTION_TYPE_OPS.status)
const TIME_OPS = new Set(ASSERTION_TYPE_OPS.time)

const MAX_PATH_MATCHES = 1000
const MAX_PATH_DEPTH = 32
const MAX_REGEX_LENGTH = 512
const MAX_REGEX_INPUT = 20000

function readBracket(value, start) {
  const end = value.indexOf(']', start)
  if (end === -1) return null
  let inner = value.slice(start + 1, end).trim()
  if (inner === '') return null
  if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
    inner = inner.slice(1, -1)
  }
  const token = /^-?\d+$/.test(inner) ? Number(inner) : inner
  return { token, next: end + 1 }
}

function pathTokens(path) {
  const value = str(path, '').trim()
  if (value === '' || value === '$') return []
  const tokens = []
  let i = value.startsWith('$') ? 1 : 0
  while (i < value.length) {
    if (value.startsWith('..', i)) {
      i += 2
      if (i >= value.length) return null
      if (value[i] === '[') {
        const parsed = readBracket(value, i)
        if (parsed === null) return null
        tokens.push({ token: parsed.token, recursive: true })
        i = parsed.next
        continue
      }
      const start = i
      while (i < value.length && value[i] !== '.' && value[i] !== '[') i += 1
      const name = value.slice(start, i).trim()
      if (name === '') return null
      tokens.push({ token: name, recursive: true })
      continue
    }
    if (value[i] === '.') {
      i += 1
      continue
    }
    if (value[i] === '[') {
      const parsed = readBracket(value, i)
      if (parsed === null) return null
      tokens.push({ token: parsed.token, recursive: false })
      i = parsed.next
      continue
    }
    const start = i
    while (i < value.length && value[i] !== '.' && value[i] !== '[') i += 1
    const name = value.slice(start, i).trim()
    if (name === '') return null
    tokens.push({ token: name, recursive: false })
  }
  return tokens
}

function ownChild(value, token) {
  if (Array.isArray(value)) {
    if (token === '*') return value.map((item) => ({ found: true, value: item }))
    const index = Number(token)
    if (!Number.isInteger(index) || index < 0 || index >= value.length) return []
    return [{ found: true, value: value[index] }]
  }
  if (value === null || typeof value !== 'object') return []
  if (token === '*') return Object.values(value).map((item) => ({ found: true, value: item }))
  if (!Object.prototype.hasOwnProperty.call(value, token)) return []
  return [{ found: true, value: value[token] }]
}

function childrenOf(value) {
  if (Array.isArray(value)) return value
  if (value !== null && typeof value === 'object') return Object.values(value)
  return []
}

function recursiveChildren(state, token) {
  const out = []
  const seen = new WeakSet()
  const visit = (value, depth) => {
    if (out.length >= MAX_PATH_MATCHES || depth > MAX_PATH_DEPTH) return
    if (value === null || typeof value !== 'object') return
    if (seen.has(value)) return
    seen.add(value)
    if (token === '*') {
      for (const child of childrenOf(value)) {
        out.push({ found: true, value: child })
        if (out.length >= MAX_PATH_MATCHES) return
        visit(child, depth + 1)
      }
      return
    }
    if (!Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, token)) {
      out.push({ found: true, value: value[token] })
    } else if (Array.isArray(value)) {
      const index = Number(token)
      if (Number.isInteger(index) && index >= 0 && index < value.length) {
        out.push({ found: true, value: value[index] })
      }
    }
    for (const child of childrenOf(value)) {
      visit(child, depth + 1)
      if (out.length >= MAX_PATH_MATCHES) return
    }
  }
  visit(state.value, 0)
  return out
}

export function getPath(root, path) {
  const tokens = pathTokens(path)
  if (tokens === null) return { found: false }
  let states = [{ found: true, value: root }]
  let multi = false
  for (const token of tokens) {
    if (token.recursive) {
      multi = true
      const next = []
      for (const state of states) next.push(...recursiveChildren(state, token.token))
      states = next
    } else if (token.token === '*') {
      multi = true
      const next = []
      for (const state of states) next.push(...ownChild(state.value, '*'))
      states = next
    } else {
      const next = []
      for (const state of states) next.push(...ownChild(state.value, token.token))
      states = next
    }
    if (states.length === 0) return { found: false, value: multi ? [] : undefined }
  }
  if (multi) return { found: true, value: states.map((state) => state.value) }
  return { found: true, value: states[0].value }
}

function regexTest(pattern, value) {
  const source = String(pattern === undefined || pattern === null ? '' : pattern)
  if (source === '' || source.length > MAX_REGEX_LENGTH) return null
  let regex
  try {
    regex = new RegExp(source)
  } catch {
    return null
  }
  let input = String(value === undefined || value === null ? '' : value)
  if (input.length > MAX_REGEX_INPUT) input = input.slice(0, MAX_REGEX_INPUT)
  return regex.test(input)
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
    case 'matches': {
      if (!found) return false
      return regexTest(expected, actual) === true
    }
    case 'not_matches': {
      if (!found) return true
      const matched = regexTest(expected, actual)
      return matched === null ? false : !matched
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
    const rawOp = str(assertion.op, '')
    // An omitted op keeps the documented default (eq); only an explicit,
    // unknown operator is an error. Silently coercing a typo like "equals" to
    // eq hides a broken assertion.
    const supported = rawOp === '' || OPS.has(rawOp)
    const op = supported ? (rawOp === '' ? 'eq' : rawOp) : 'eq'
    const expected = assertion.expected === undefined ? '' : assertion.expected
    let found = true
    let actual
    let error = null
    if (!supported) {
      results.push({
        index, type, op: rawOp, expected: String(expected), actual: '',
        passed: false, error: '不支持的断言操作符: ' + (rawOp === '' ? '(空)' : rawOp),
      })
      continue
    }
    if (type === 'status') {
      actual = context.status
      const statusError = STATUS_OPS.has(op)
        ? null
        : 'status 断言不支持操作符: ' + op + '（可用 ' + ASSERTION_TYPE_OPS.status.join('、') + '）'
      const statusPassed = statusError === null && (op === 'neq'
        ? !statusMatches(expected, context.status)
        : statusMatches(expected, context.status))
      results.push({
        index, type, op, expected: String(expected), actual: String(actual),
        passed: statusPassed, error: statusError,
      })
      continue
    }
    if (type === 'time') {
      actual = context.ms
      const timeError = TIME_OPS.has(op)
        ? null
        : 'time 断言不支持操作符: ' + op + '（可用 ' + ASSERTION_TYPE_OPS.time.join('、') + '）'
      // eq has always meant "within this budget" for time; keep that contract
      // explicit instead of silently changing existing assertions.
      const timePassed = timeError === null && applyOp(op === 'eq' ? 'lte' : op, actual, expected, true)
      results.push({
        index, type, op, expected: String(expected), actual: String(actual),
        passed: timePassed, error: timeError,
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
