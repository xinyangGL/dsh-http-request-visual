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
}

function maskJsonValue(value) {
  if (Array.isArray(value)) return value.map((item) => maskJsonValue(item))
  if (value === null || typeof value !== 'object') return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (sensitiveKey(key) && (typeof item === 'string' || typeof item === 'number')) {
      out[key] = redactHeaderValue(String(item))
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
  return out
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
