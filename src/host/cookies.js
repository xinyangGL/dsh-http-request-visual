// Minimal RFC 6265 cookie jar for flows. A flow run owns one jar: a login step
// can set a session cookie and every later step sends it, which is what makes
// "log in, then call the protected endpoint" work without copying tokens by
// hand. Cookies are kept in memory for one run only and never persisted.

const MAX_COOKIES = 100
const MAX_HEADER_BYTES = 4096
const NAME_RE = /^[^\s=;]+$/

function defaultPath(pathname) {
  const value = String(pathname || '')
  if (value === '' || !value.startsWith('/')) return '/'
  const last = value.lastIndexOf('/')
  return last <= 0 ? '/' : value.slice(0, last)
}

function pathMatches(requestPath, cookiePath) {
  if (requestPath === cookiePath) return true
  if (!requestPath.startsWith(cookiePath)) return false
  if (cookiePath.endsWith('/')) return true
  return requestPath.charAt(cookiePath.length) === '/'
}

function domainMatches(host, domain, hostOnly) {
  if (hostOnly) return host === domain
  return host === domain || host.endsWith('.' + domain)
}

function parseSetCookie(line, url) {
  const text = String(line || '')
  if (text === '') return null
  const pieces = text.split(';')
  const pair = pieces.shift() || ''
  const eq = pair.indexOf('=')
  if (eq <= 0) return null
  const name = pair.slice(0, eq).trim()
  const value = pair.slice(eq + 1).trim()
  if (name === '' || !NAME_RE.test(name)) return null
  if (value.length > MAX_HEADER_BYTES) return null
  if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(value)) return null
  const attrs = new Map()
  for (const piece of pieces) {
    const index = piece.indexOf('=')
    const key = (index === -1 ? piece : piece.slice(0, index)).trim().toLowerCase()
    if (key === '') continue
    attrs.set(key, index === -1 ? '' : piece.slice(index + 1).trim())
  }
  const host = url.hostname.toLowerCase()
  const hostOnly = !attrs.has('domain')
  let domain = host
  if (!hostOnly) {
    domain = String(attrs.get('domain') || '').replace(/^\./, '').trim().toLowerCase()
    if (domain === '' || !domainMatches(host, domain, false)) return null
  }
  let path = String(attrs.get('path') || '')
  if (!path.startsWith('/')) path = defaultPath(url.pathname)
  const secure = attrs.has('secure')
  let expiresAt = null
  const maxAge = Number(attrs.get('max-age'))
  if (Number.isFinite(maxAge)) {
    if (maxAge <= 0) return { remove: true, domain, path, name }
    expiresAt = Date.now() + maxAge * 1000
  } else if (attrs.has('expires')) {
    const parsed = Date.parse(attrs.get('expires'))
    if (!Number.isNaN(parsed)) {
      if (parsed <= Date.now()) return { remove: true, domain, path, name }
      expiresAt = parsed
    }
  }
  return { domain, path, name, value, secure, hostOnly, expiresAt }
}

export function createCookieJar() {
  const cookies = new Map()

  function deleteCookie(domain, path, name) {
    cookies.delete(domain + '\u0000' + path + '\u0000' + name)
  }

  function store(rawHeaders, urlLike) {
    const url = urlLike instanceof URL ? urlLike : new URL(String(urlLike))
    const list = Array.isArray(rawHeaders) ? rawHeaders : []
    for (let index = 0; index + 1 < list.length; index += 2) {
      if (String(list[index]).toLowerCase() !== 'set-cookie') continue
      const parsed = parseSetCookie(list[index + 1], url)
      if (parsed === null) continue
      if (parsed.remove) {
        deleteCookie(parsed.domain, parsed.path, parsed.name)
        continue
      }
      if (cookies.size >= MAX_COOKIES) {
        const oldest = cookies.keys().next()
        if (!oldest.done) cookies.delete(oldest.value)
      }
      const key = parsed.domain + '\u0000' + parsed.path + '\u0000' + parsed.name
      cookies.set(key, parsed)
    }
  }

  function headerFor(urlLike) {
    const url = urlLike instanceof URL ? urlLike : new URL(String(urlLike))
    const host = url.hostname.toLowerCase()
    const requestPath = url.pathname || '/'
    const secureRequest = url.protocol === 'https:'
    const now = Date.now()
    const matched = []
    for (const [key, cookie] of cookies) {
      if (cookie.expiresAt !== null && cookie.expiresAt <= now) {
        cookies.delete(key)
        continue
      }
      if (cookie.secure && !secureRequest) continue
      if (!domainMatches(host, cookie.domain, cookie.hostOnly)) continue
      if (!pathMatches(requestPath, cookie.path)) continue
      matched.push(cookie)
    }
    matched.sort((a, b) => b.path.length - a.path.length)
    const parts = []
    let size = 0
    for (const cookie of matched) {
      const piece = cookie.name + '=' + cookie.value
      if (size + piece.length + 2 > MAX_HEADER_BYTES) break
      parts.push(piece)
      size += piece.length + 2
    }
    return parts.join('; ')
  }

  return { store, headerFor, size: () => cookies.size }
}
