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

// Mask JSON values in place so an export keeps the author's formatting, key
// order and escaping. Only the tokens that actually change are replaced; the
// rest of the document is copied byte for byte.
function jsonMaskEdits(text, extra) {
  const edits = []
  let index = 0
  const fail = () => { throw new Error('invalid json') }
  const skipWhitespace = () => {
    while (index < text.length && ' \t\r\n'.includes(text[index])) index += 1
  }
  const readString = () => {
    const start = index
    if (text[index] !== '"') fail()
    index += 1
    while (index < text.length) {
      const char = text[index]
      if (char === '\\') {
        index += 2
        continue
      }
      index += 1
      if (char === '"') {
        return { start, end: index, value: JSON.parse(text.slice(start, index)) }
      }
    }
    fail()
  }
  const maskString = (token, sensitive) => {
    const masked = sensitive ? redactHeaderValue(token.value) : maskLooseText(token.value, extra)
    if (masked !== token.value) edits.push({ start: token.start, end: token.end, text: JSON.stringify(masked) })
  }
  const readValue = (sensitive, inArray) => {
    skipWhitespace()
    const char = text[index]
    if (char === '{') {
      readObject(sensitive)
      return
    }
    if (char === '[') {
      readArray(sensitive)
      return
    }
    if (char === '"') {
      maskString(readString(), sensitive)
      return
    }
    const start = index
    while (index < text.length && !',]} \t\r\n'.includes(text[index])) index += 1
    if (index === start) fail()
    const token = text.slice(start, index)
    if (sensitive && !inArray && token !== 'null' && token !== 'true' && token !== 'false') {
      edits.push({ start, end: index, text: '"***"' })
    }
  }
  const readObject = (inherited) => {
    index += 1
    skipWhitespace()
    if (text[index] === '}') {
      index += 1
      return
    }
    while (index < text.length) {
      skipWhitespace()
      const key = readString()
      skipWhitespace()
      if (text[index] !== ':') fail()
      index += 1
      readValue(inherited || sensitiveKey(key.value, extra), false)
      skipWhitespace()
      if (text[index] === ',') {
        index += 1
        continue
      }
      if (text[index] === '}') {
        index += 1
        return
      }
      fail()
    }
    fail()
  }
  const readArray = (inherited) => {
    index += 1
    skipWhitespace()
    if (text[index] === ']') {
      index += 1
      return
    }
    while (index < text.length) {
      readValue(inherited, true)
      skipWhitespace()
      if (text[index] === ',') {
        index += 1
        continue
      }
      if (text[index] === ']') {
        index += 1
        return
      }
      fail()
    }
    fail()
  }
  readValue(false, false)
  skipWhitespace()
  if (index !== text.length) fail()
  return edits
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

// Returns the original string when nothing needed masking. JSON bodies keep
// their original formatting: only the masked tokens are rewritten, so a body
// without body secrets round-trips byte for byte and a masked export is still
// diffable against the stored sample.
export function redactBodyText(value, extraSensitive = []) {
  const text = String(value === undefined || value === null ? '' : value)
  if (text === '') return text
  const extra = Array.isArray(extraSensitive) ? extraSensitive : []
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object') {
      const edits = jsonMaskEdits(text, extra)
      if (edits.length === 0) return text
      let out = text
      for (let position = edits.length - 1; position >= 0; position -= 1) {
        const edit = edits[position]
        out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
      }
      return out
    }
  } catch {
    // Not JSON, or a token stream that cannot be walked: fall through to the
    // conservative key/value scan.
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
