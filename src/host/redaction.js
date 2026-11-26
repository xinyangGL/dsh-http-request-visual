// Shared redaction for body-like text. Header/query/auth masking lives in
// util.js; this module covers the places where a body or response sample is
// copied into an export, a report or a human-readable artifact. It keeps
// {{variable}} placeholders so an exported template can still be edited.

import { isSensitiveName, redactHeaderValue } from './util.js'

function sensitiveKey(key) {
  const lower = String(key || '').trim().toLowerCase()
  if (lower === '') return false
  if (isSensitiveName(lower)) return true
  return lower.includes('secret')
    || lower.includes('password')
    || lower.includes('passwd')
    || lower.includes('token')
    || lower.includes('credential')
    || lower.endsWith('_key')
    || lower.endsWith('-key')
    // camelCase keys such as privateKey/signingKey/apiKey.
    || lower.endsWith('key')
}

function maskJsonValue(value) {
  if (Array.isArray(value)) return value.map((item) => maskJsonValue(item))
  if (value === null || typeof value !== 'object') return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (sensitiveKey(key) && (typeof item === 'string' || typeof item === 'number')) {
      out[key] = redactHeaderValue(String(item))
    } else if (typeof item === 'string') {
      // JSON string values can carry a Bearer token or `token=...` even when
      // their own key is harmless (for example {"message":"Bearer abc"}).
      out[key] = maskLooseText(item)
    } else {
      out[key] = maskJsonValue(item)
    }
  }
  return out
}

function maskLooseText(text) {
  let out = text.replace(/(["']?)([A-Za-z0-9_.-]{2,48})\1(\s*[:=]\s*)(["']?)([^"'&,\s}]+)\4/g, (match, quote, key, separator, valueQuote, value) => {
    if (!sensitiveKey(key)) return match
    return quote + key + quote + separator + valueQuote + redactHeaderValue(value) + valueQuote
  })
  out = out.replace(/\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{6,})/gi, (match, scheme, value) => {
    if (value.includes('{{')) return match
    return scheme + ' ***'
  })
  out = out.replace(/<([A-Za-z][\w.:-]{0,63})>([^<>]{1,512})<\/\1>/g, (match, tag, value) => {
    if (!sensitiveKey(tag)) return match
    return '<' + tag + '>' + redactHeaderValue(value) + '</' + tag + '>'
  })
  // Bare credentials that are not attached to a key: short provider prefixes,
  // AWS access keys and JWTs. Protect {{variable}} placeholders first so a
  // value such as {{sk-live}} stays editable after export.
  const holes = []
  out = out.replace(/\{\{[^{}]+\}\}/g, (match) => {
    holes.push(match)
    return '\u0000' + (holes.length - 1) + '\u0000'
  })
  out = out.replace(/\b(?:tok|sk|pk|rk|ghp|gho|ghs|github_pat|xox[baprs])[-_][A-Za-z0-9._-]{2,}/g, '***')
  out = out.replace(/\bAKIA[0-9A-Z]{16}\b/g, '***')
  out = out.replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '***')
  return out.replace(/\u0000(\d+)\u0000/g, (match, index) => holes[Number(index)] || '')

}

// Returns the original string when nothing needed masking. JSON bodies are
// re-serialized only when a sensitive key was found, so an export stays stable
// for workspaces that contain no body secrets.
export function redactBodyText(value) {
  const text = String(value === undefined || value === null ? '' : value)
  if (text === '') return text
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object') {
      const masked = maskJsonValue(parsed)
      const next = JSON.stringify(masked, null, 2)
      return next === JSON.stringify(parsed, null, 2) && !text.trim().startsWith('{') && !text.trim().startsWith('[')
        ? maskLooseText(text)
        : (JSON.stringify(masked) === JSON.stringify(parsed) ? text : next)
    }
  } catch {
    // Not JSON: fall through to the conservative key/value scan.
  }
  return maskLooseText(text)
}

export function redactText(value) {
  return redactBodyText(value)
}

export function bodyHasSecret(value) {
  const text = String(value === undefined || value === null ? '' : value)
  return text !== '' && redactBodyText(text) !== text
}
