// Shared adapters for flow-run data. A saved flow stores extract rules as an
// array; a completed run stores extracted values as an object keyed by variable.
// Components must read both shapes through this module instead of assuming one.

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function entryFromRule(rule, index) {
  const source = isObject(rule) ? rule : {}
  return {
    variable: typeof source.variable === 'string' ? source.variable : '',
    ok: source.ok !== false,
    value: source.value === null || source.value === undefined ? '' : String(source.value),
    from: typeof source.from === 'string' ? source.from : '',
    path: typeof source.path === 'string' ? source.path : '',
    header: typeof source.header === 'string' ? source.header : '',
    regex: typeof source.regex === 'string' ? source.regex : '',
    required: source.required !== false,
    fallback: source.fallback === true,
    error: typeof source.error === 'string' ? source.error : '',
    index,
  }
}

function entryFromValue(variable, value) {
  if (isObject(value)) {
    return {
      variable,
      ok: value.ok !== false,
      value: value.value === null || value.value === undefined ? '' : String(value.value),
      from: typeof value.from === 'string' ? value.from : '',
      path: typeof value.path === 'string' ? value.path : '',
      header: typeof value.header === 'string' ? value.header : '',
      regex: typeof value.regex === 'string' ? value.regex : '',
      required: value.required !== false,
      fallback: value.fallback === true,
      error: typeof value.error === 'string' ? value.error : '',
      index: 0,
    }
  }
  return {
    variable,
    ok: true,
    value: value === null || value === undefined ? '' : String(value),
    from: '',
    path: '',
    header: '',
    regex: '',
    required: true,
    fallback: false,
    error: '',
    index: 0,
  }
}

export function extractEntries(step) {
  if (!isObject(step)) return []
  const source = step.extract
  if (Array.isArray(source)) {
    return source
      .filter((rule) => isObject(rule) && typeof rule.variable === 'string' && rule.variable.trim() !== '')
      .map((rule, index) => entryFromRule(rule, index))
  }
  if (isObject(source)) {
    return Object.entries(source)
      .filter(([variable]) => typeof variable === 'string' && variable.trim() !== '')
      .map(([variable, value], index) => ({ ...entryFromValue(variable, value), index }))
  }
  return []
}

export function extractValues(step) {
  return extractEntries(step).filter((entry) => entry.ok && entry.value !== '')
}

export function extractPreview(step, limit = 3) {
  const entries = extractValues(step)
  if (entries.length === 0) return ''
  const shown = entries.slice(0, Math.max(1, limit)).map((entry) => entry.variable)
  if (entries.length > shown.length) shown.push('+' + (entries.length - shown.length))
  return shown.join(', ')
}

export function hasExtract(step) {
  return extractEntries(step).length > 0
}
