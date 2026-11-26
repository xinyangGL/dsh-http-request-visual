// Shared redaction for body-like text. Header/query/auth masking lives in
// util.js; this module covers the places where a body or response sample is
// copied into an export, a report or a human-readable artifact. It keeps
// {{variable}} placeholders so an exported template can still be edited.

import { isSensitiveHeader, isSensitiveName, looksSecretValue, redactHeaderValue } from './util.js'

export function sensitiveKey(key, extra = []) {
  const lower = String(key || '').trim().toLowerCase()
  if (lower === '') return false
  if (isSensitiveName(lower, extra)) return true
  const compact = lower.replace(/[_-]/g, '')
  return lower.includes('secret')
    || lower.includes('password')
    || lower.includes('passwd')
    || lower.includes('token')
    || lower.includes('credential')
    || compact.endsWith('apikey')
    || compact.endsWith('accesskey')
    || compact.endsWith('privatekey')
    || compact.endsWith('signingkey')
    || compact.endsWith('secretkey')
}

export function assertionSensitive(assertion, extraHeaders = []) {
  const probe = [assertion && assertion.path, assertion && assertion.header, assertion && assertion.name]
    .filter((value) => typeof value === 'string' && value !== '')
    .join(' ')
  if (probe === '') return false
  const extra = Array.isArray(extraHeaders) ? extraHeaders : []
  return probe.split(/[^A-Za-z0-9_-]+/).filter((part) => part !== '')
    .some((part) => sensitiveKey(part, extra) || isSensitiveHeader(part, extra))
}

function maskJsonValue(value, inheritedSensitive = false, extra = []) {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return inheritedSensitive ? redactHeaderValue(item) : maskLooseText(item, extra)
      return maskJsonValue(item, inheritedSensitive, extra)
    })
  }
  if (value === null || typeof value !== 'object') {
    if (typeof value !== 'string') return value
    return inheritedSensitive ? redactHeaderValue(value) : maskLooseText(value)
  }
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    const sensitive = inheritedSensitive || sensitiveKey(key, extra)
    if (sensitive && (typeof item === 'string' || typeof item === 'number')) {
      out[key] = redactHeaderValue(String(item))
    } else if (typeof item === 'string') {
      // JSON string values can carry a Bearer token or `token=...` even when
      // their own key is harmless (for example {"message":"Bearer abc"}).
      out[key] = maskLooseText(item, extra)
    } else {
      out[key] = maskJsonValue(item, sensitive, extra)
    }
  }
  return out
}

function maskXmlAttributes(attributes, force, extra = []) {
  return String(attributes || '').replace(/([A-Za-z_:][\w:.-]*)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g, (match, name, separator, doubleQuoted, singleQuoted) => {
    const value = doubleQuoted !== undefined ? doubleQuoted : singleQuoted
    if (!force && !sensitiveKey(name, extra) && !isSensitiveHeader(name, extra)) return match
    const redacted = redactHeaderValue(value)
    if (redacted === value) return match
    const quote = doubleQuoted !== undefined ? '"' : "'"
    return name + separator + quote + redacted + quote
  })
}

function maskXmlTags(text, extra = []) {
  let out = text.replace(/<([A-Za-z][\w.:-]{0,63})([^<>]*)>([\s\S]*?)<\/\1>/g, (match, tag, attributes, inner) => {
    const sensitive = sensitiveKey(tag, extra)
    const maskedAttributes = maskXmlAttributes(attributes, sensitive, extra)
    let maskedInner = inner
    if (sensitive) {
      maskedInner = /^<!\[CDATA\[[\s\S]*\]\]>$/.test(inner.trim())
        ? '<![CDATA[' + redactHeaderValue(inner.trim().slice(9, -3)) + ']]>'
        : redactHeaderValue(inner)
    } else if (inner.includes('<')) {
      maskedInner = maskXmlTags(inner, extra)
    }
    if (maskedAttributes === attributes && maskedInner === inner) return match
    return '<' + tag + maskedAttributes + '>' + maskedInner + '</' + tag + '>'
  })
  out = out.replace(/<([A-Za-z][\w.:-]{0,63})([^<>]*?)\s*\/>/g, (match, tag, attributes) => {
    const maskedAttributes = maskXmlAttributes(attributes, sensitiveKey(tag, extra), extra)
    return maskedAttributes === attributes ? match : '<' + tag + maskedAttributes + '/>'
  })
  return out
}

function maskLooseText(text, extra = []) {
  let out = text.replace(/\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{6,})/gi, (match, scheme, value) => {
    if (value.includes('{{')) return match
    return scheme + ' ***'
  })
  out = out.replace(/(["']?)([A-Za-z0-9_.-]{2,48})\1(\s*[:=]\s*)(["']?)([^"'&,\s}]+)\4/g, (match, quote, key, separator, valueQuote, value) => {
    if (!sensitiveKey(key, extra) || /^(Bearer|Basic)$/i.test(value)) return match
    return quote + key + quote + separator + valueQuote + redactHeaderValue(value) + valueQuote
  })
  out = maskXmlTags(out, extra)
  // Bare credentials that are not attached to a key: short provider prefixes,
  // AWS access keys and JWTs. Protect {{variable}} placeholders first so a
  // value such as {{sk-live}} stays editable after export.
  const holes = []
  out = out.replace(/\{\{[^{}]+\}\}/g, (match) => {
    holes.push(match)
    return '\u0000' + (holes.length - 1) + '\u0000'
  })
  out = out.replace(/\b(?:tok|sk|pk|rk|ghp|gho|ghs|github_pat|xox[baprs])[-_][A-Za-z0-9._-]{1,}\b/g, (match) => (looksSecretValue(match, 1) ? '***' : match))
  out = out.replace(/\bAKIA[0-9A-Z]{16}\b/g, '***')
  out = out.replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '***')
  return out.replace(/\u0000(\d+)\u0000/g, (match, index) => holes[Number(index)] || '')

}

// Returns the original string when nothing needed masking. JSON bodies are
// re-serialized only when a sensitive key was found, so an export stays stable
// for workspaces that contain no body secrets.
export function redactBodyText(value, extraSensitive = []) {
  const text = String(value === undefined || value === null ? '' : value)
  if (text === '') return text
  const extra = Array.isArray(extraSensitive) ? extraSensitive : []
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object') {
      const masked = maskJsonValue(parsed, false, extra)
      const next = JSON.stringify(masked, null, 2)
      return next === JSON.stringify(parsed, null, 2) && !text.trim().startsWith('{') && !text.trim().startsWith('[')
        ? maskLooseText(text, extra)
        : (JSON.stringify(masked) === JSON.stringify(parsed) ? text : next)
    }
  } catch {
    // Not JSON: fall through to the conservative key/value scan.
  }
  return maskLooseText(text, extra)
}

export function redactText(value, extraSensitive = []) {
  return redactBodyText(value, extraSensitive)
}

export function bodyHasSecret(value, extraSensitive = []) {
  const text = String(value === undefined || value === null ? '' : value)
  return text !== '' && redactBodyText(text, extraSensitive) !== text
}
