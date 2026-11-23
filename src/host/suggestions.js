// Pure memory suggestions. The service applies a suggestion only after the user
// clicks Apply; this module never writes.

function str(value, fallback = '') {
  return typeof value === 'string' ? value : (value === null || value === undefined ? fallback : String(value))
}

function trim(value) {
  return str(value, '').trim()
}

export function slugify(value, fallback = 'item') {
  const source = trim(value).toLowerCase()
  const cleaned = source
    .replace(/[^a-z0-9\u4e00-\u9fff._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64)
  return cleaned === '' ? fallback : cleaned
}

function pathPart(url) {
  const raw = trim(url)
  if (raw === '') return ''
  const withoutQuery = raw.split('?')[0].split('#')[0]
  const segments = withoutQuery.replace(/^[a-z]+:\/\//i, '').split('/').filter(Boolean)
  const last = segments.length > 0 ? segments[segments.length - 1] : ''
  return last.replace(/[{}:]/g, '').replace(/^[0-9]+$/, '')
}

function tokens(value) {
  return trim(value)
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/)
    .filter((token) => token.length >= 2 && token.length <= 20)
}

export function suggestKey(asset, kind) {
  const base = kind === 'request'
    ? [trim(asset.method).toLowerCase(), pathPart(asset.url)].filter(Boolean).join('-')
    : trim(asset.name)
  return slugify(base, kind + '-item')
}

export function suggestTags(asset, kind, seed = []) {
  const tags = []
  const add = (value) => {
    const tag = slugify(value, '')
    if (tag !== '' && !tags.includes(tag) && tags.length < 3) tags.push(tag)
  }
  for (const value of seed) add(value)
  if (kind === 'request') {
    add(trim(asset.method).toLowerCase())
    add(pathPart(asset.url))
    const nameTokens = tokens(asset.name)
    if (tags.length === 0) for (const token of nameTokens) add(token)
  } else {
    for (const token of tokens(asset.name)) add(token)
  }
  return tags
}

function unique(base, used) {
  let candidate = base
  let suffix = 2
  while (used.has(candidate)) {
    candidate = (base + '-' + suffix).slice(0, 64)
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

export function buildSuggestions(options = {}) {
  const requests = Array.isArray(options.requests) ? options.requests : []
  const cases = Array.isArray(options.cases) ? options.cases : []
  const suites = Array.isArray(options.suites) ? options.suites : []
  const now = Number(options.now) || Date.now()
  const items = []
  const usedRequestKeys = new Set(requests.map((item) => trim(item.key)).filter(Boolean))
  const usedCaseKeys = new Set(cases.map((item) => trim(item.key)).filter(Boolean))
  const usedSuiteKeys = new Set(suites.map((item) => trim(item.key)).filter(Boolean))
  const requestById = new Map(requests.map((item) => [item.id, item]))
  const caseById = new Map(cases.map((item) => [item.id, item]))

  const add = (target, asset, field, value, reason, confidence) => {
    items.push({
      id: target + ':' + asset.id + ':' + field,
      target,
      targetId: asset.id,
      targetName: trim(asset.name) || asset.id,
      field,
      value,
      reason,
      confidence,
      createdAt: new Date(now).toISOString(),
    })
  }

  for (const request of requests) {
    if (trim(request.key) === '') {
      const value = unique(suggestKey(request, 'request'), usedRequestKeys)
      add('request', request, 'key', value, '接口缺少稳定 key，建议按方法和路径生成', 'high')
    }
    if (!Array.isArray(request.tags) || request.tags.length === 0) {
      const value = suggestTags(request, 'request')
      if (value.length > 0) add('request', request, 'tags', value, '接口还没有 tag，建议从方法和路径生成，便于筛选与记忆', 'medium')
    }
  }

  for (const testCase of cases) {
    if (trim(testCase.key) === '') {
      const value = unique(suggestKey(testCase, 'case'), usedCaseKeys)
      add('case', testCase, 'key', value, '用例缺少稳定 key，建议按名称生成', 'high')
    }
    if (!Array.isArray(testCase.tags) || testCase.tags.length === 0) {
      const request = testCase.requestId ? requestById.get(testCase.requestId) : null
      const value = suggestTags(testCase, 'case', request && Array.isArray(request.tags) ? request.tags : [])
      if (value.length > 0) add('case', testCase, 'tags', value, '用例还没有 tag，建议复用接口 tag 或名称关键词', 'medium')
    }
  }

  for (const suite of suites) {
    if (trim(suite.key) === '') {
      const value = unique(suggestKey(suite, 'suite'), usedSuiteKeys)
      add('suite', suite, 'key', value, '套件缺少稳定 key，建议按名称生成', 'high')
    }
    if (!Array.isArray(suite.tags) || suite.tags.length === 0) {
      const seed = []
      for (const step of Array.isArray(suite.steps) ? suite.steps : []) {
        const testCase = step.caseId ? caseById.get(step.caseId) : null
        if (testCase && Array.isArray(testCase.tags)) for (const tag of testCase.tags) if (!seed.includes(tag)) seed.push(tag)
      }
      const value = suggestTags(suite, 'suite', seed)
      if (value.length > 0) add('suite', suite, 'tags', value, '套件还没有 tag，建议从包含的用例 tag 生成', 'medium')
    }
  }

  return items
}
