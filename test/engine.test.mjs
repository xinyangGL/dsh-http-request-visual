import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

const store = await import('../src/host/store.js')
const engine = await import('../src/host/engine.js')
const assertions = await import('../src/host/assertions.js')
const util = await import('../src/host/util.js')

const stats = { json: 0, echo: 0, slow: 0, echoMethods: [] }

test('json paths support wildcards and recursive descent', () => {
  const root = { items: [{ id: 'a' }, { id: 'b' }], deep: { id: 'c' }, list: [1, 2] }
  assert.deepEqual(assertions.getPath(root, '$.items[*].id'), { found: true, value: ['a', 'b'] })
  const recursive = assertions.getPath(root, '$..id')
  assert.equal(recursive.found, true)
  assert.deepEqual([...recursive.value].sort(), ['a', 'b', 'c'])
  assert.deepEqual(assertions.getPath(root, '$.list[1]'), { found: true, value: 2 })
  assert.equal(assertions.getPath(root, '$.items[*].nope').found, false)
  assert.equal(assertions.getPath(root, "$..['id']").found, true)
  assert.ok(assertions.getPath(root, '$..*').value.length >= 5)
})

test('regex assertions reject oversized patterns instead of running them', () => {
  const result = assertions.evaluateAssertions(
    [{ type: 'body', op: 'matches', expected: 'a'.repeat(600) }],
    { status: 200, headers: [], bodyText: 'a', ms: 1 },
  )
  assert.equal(result.passed, 0)
  assert.equal(result.total, 1)
})

test('unknown assertion operators fail with a clear message', () => {
  const result = assertions.evaluateAssertions(
    [{ type: 'status', op: 'equals', expected: '200' }],
    { status: 200, headers: [], bodyText: 'ok', ms: 1 },
  )
  assert.equal(result.passed, 0)
  assert.equal(result.total, 1)
  assert.equal(result.results[0].passed, false)
  assert.match(result.results[0].error, /不支持的断言操作符/)
})

test('an omitted assertion operator still defaults to eq', () => {
  const result = assertions.evaluateAssertions(
    [{ type: 'status', expected: '200' }, { type: 'json', path: '$.ok', expected: 'true' }],
    { status: 200, headers: [], bodyText: '{"ok":true}', ms: 1 },
  )
  assert.equal(result.passed, 2)
  assert.equal(result.total, 2)
  assert.equal(result.results[0].op, 'eq')
  assert.equal(result.results[1].op, 'eq')
})

test('status and time assertions honor their operator subsets', () => {
  const status = assertions.evaluateAssertions(
    [
      { type: 'status', op: 'neq', expected: '500' },
      { type: 'status', op: 'neq', expected: '200' },
      { type: 'status', op: 'in', expected: '200,201' },
      { type: 'status', op: 'contains', expected: '200' },
    ],
    { status: 200, headers: [], bodyText: '', ms: 50 },
  )
  assert.equal(status.passed, 2)
  assert.equal(status.total, 4)
  assert.equal(status.results[0].passed, true)
  assert.equal(status.results[1].passed, false)
  assert.equal(status.results[2].passed, true)
  assert.equal(status.results[3].passed, false)
  assert.match(status.results[3].error, /status 断言不支持操作符/)

  const time = assertions.evaluateAssertions(
    [
      { type: 'time', op: 'gt', expected: '10' },
      { type: 'time', op: 'eq', expected: '10' },
      { type: 'time', op: 'contains', expected: '10' },
    ],
    { status: 200, headers: [], bodyText: '', ms: 50 },
  )
  assert.equal(time.passed, 1)
  assert.equal(time.total, 3)
  assert.equal(time.results[0].passed, true)
  assert.equal(time.results[1].passed, false)
  assert.equal(time.results[2].passed, false)
  assert.match(time.results[1].error, /time 断言不支持操作符/)
  assert.match(time.results[2].error, /time 断言不支持操作符/)
  assert.equal(store.normalizeAssertions([{ type: 'time', expected: '10' }])[0].op, 'lte')
})

const crossHeaders = { authorization: '' }
function redirectAfterDrain(req, res, status, location) {
  let sent = false
  const send = () => {
    if (sent) return
    sent = true
    res.writeHead(status, { location })
    res.end()
  }
  req.on('data', () => {})
  req.on('end', send)
  req.on('error', send)
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname === '/json') {
    stats.json += 1
    res.writeHead(200, { 'content-type': 'application/json', 'x-custom': 'yes' })
    res.end(JSON.stringify({ ok: true, method: req.method, id: 'u1', echo: req.headers['x-test'] || '' }))
    return
  }
  if (url.pathname === '/echo') {
    stats.echo += 1
    stats.echoMethods.push(req.method)
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      res.writeHead(201, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ method: req.method, body: Buffer.concat(chunks).toString('utf8'), contentType: req.headers['content-type'] || '' }))
    })
    return
  }
  if (url.pathname === '/redirect303-echo') {
    redirectAfterDrain(req, res, 303, '/echo')
    return
  }
  const redirectStatus = /^\/redirect(301|302|307|308)$/.exec(url.pathname)
  if (redirectStatus !== null) {
    redirectAfterDrain(req, res, Number(redirectStatus[1]), '/echo')
    return
  }
  if (url.pathname === '/redirect303') {
    redirectAfterDrain(req, res, 303, '/json')
    return
  }
  if (url.pathname === '/hop-secret') {
    redirectAfterDrain(req, res, 302, '/json?token=redirect-secret')
    return
  }
  if (url.pathname === '/redirect307') {
    redirectAfterDrain(req, res, 307, '/echo')
    return
  }
  if (url.pathname === '/redirect-private') {
    redirectAfterDrain(req, res, 302, 'http://169.254.169.254/latest/meta-data/')
    return
  }
  if (url.pathname === '/redirect-cross') {
    redirectAfterDrain(req, res, 302, 'http://127.0.0.1:' + crossServer.address().port + '/capture')
    return
  }
  if (url.pathname === '/slow') {
    stats.slow += 1
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('slow')
    }, 1500)
    return
  }
  if (url.pathname === '/notfound') {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('nope')
    return
  }
  if (url.pathname === '/error') {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end('boom')
    return
  }
  res.writeHead(500)
  res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const base = 'http://127.0.0.1:' + port
after(() => server.close())
const crossServer = http.createServer((req, res) => {
  crossHeaders.authorization = req.headers.authorization || ''
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end('{"ok":true}')
})
await new Promise((resolve) => crossServer.listen(0, '127.0.0.1', resolve))
after(() => crossServer.close())

const empty = store.emptyStore()

function makeRequest(overrides = {}) {
  return {
    id: 'r_test',
    projectId: 'p_test',
    name: 'test',
    method: 'GET',
    url: base + '/json',
    params: [],
    headers: [],
    body: { type: 'none', raw: '', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' },
    auth: { type: 'none', token: '', username: '', password: '', key: 'X-API-Key', value: '', in: 'header' },
    variables: [],
    assertions: [],
    ...overrides,
  }
}

function send(overrides = {}, options = {}) {
  return engine.executeRequest({
    request: makeRequest(overrides),
    store: empty,
    projectId: 'p_test',
    environmentId: undefined,
    overrides: undefined,
    timeoutMs: 5000,
    followRedirects: true,
    verifyTls: true,
    ...options,
  })
}

test('GET returns body, headers and passing assertions', async () => {
  const before = stats.json
  const result = await send({
    headers: [{ key: 'X-Test', value: 'hello', enabled: true }],
    assertions: [
      { type: 'status', op: 'eq', expected: '200' },
      { type: 'json', path: '$.ok', op: 'eq', expected: 'true' },
      { type: 'json', path: '$.id', op: 'eq', expected: 'u1' },
      { type: 'header', header: 'content-type', op: 'contains', expected: 'application/json' },
    ],
  })
  assert.equal(result.ok, true)
  assert.equal(result.response.status, 200)
  assert.equal(result.request.headers.find((row) => row.key.toLowerCase() === 'x-test').value, 'hello')
  assert.equal(result.assertions.passed, 4)
  assert.equal(result.assertions.total, 4)
  assert.equal(JSON.parse(result.response.bodyText).echo, 'hello')
  assert.ok(result.timing.ms >= 0)
  assert.equal(stats.json, before + 1)
})

test('failing assertion reports expected and actual', async () => {
  const result = await send({
    assertions: [{ type: 'json', path: '$.id', op: 'eq', expected: 'nope' }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'assertion_failed')
  assert.equal(result.error.code, 'assertion_failed')
  assert.equal(result.assertions.passed, 0)
  const failed = result.assertions.results[0]
  assert.equal(failed.passed, false)
  assert.equal(failed.actual, 'u1')
  assert.equal(failed.expected, 'nope')
})

test('verdicts separate expected http failures from failed assertions', async () => {
  const expected = await send({
    url: base + '/notfound',
    assertions: [{ type: 'status', op: 'eq', expected: '404' }],
  })
  assert.equal(expected.httpOk, false)
  assert.equal(expected.verdict, 'passed')
  assert.equal(expected.ok, true)
  assert.equal(expected.expectedHttpFailure, true)
  assert.equal(expected.code, null)

  const failed = await send({
    url: base + '/notfound',
    assertions: [{ type: 'status', op: 'eq', expected: '200' }],
  })
  assert.equal(failed.verdict, 'failed')
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'assertion_failed')
  assert.equal(failed.expectedHttpFailure, false)

  const plain = await send({ url: base + '/notfound' })
  assert.equal(plain.verdict, 'failed')
  assert.equal(plain.code, 'http_error')
  assert.equal(plain.ok, false)

  // A passing body assertion must not turn a 500 green: only an asserted status
  // makes a non-2xx response an expected failure.
  const bodyOnly = await send({
    url: base + '/error',
    assertions: [{ type: 'body', op: 'contains', expected: 'boom' }],
  })
  assert.equal(bodyOnly.httpOk, false)
  assert.equal(bodyOnly.assertions.passed, 1)
  assert.equal(bodyOnly.verdict, 'failed')
  assert.equal(bodyOnly.ok, false)
  assert.equal(bodyOnly.code, 'http_error')
  assert.equal(bodyOnly.expectedHttpFailure, false)
  assert.match(bodyOnly.message, /没有通过的状态断言/)
})

test('missing variables fail fast without touching the network', async () => {
  const before = stats.json
  const result = await engine.executeRequest({
    request: makeRequest({ url: base + '/json?token={{missingToken}}' }),
    store: empty,
    projectId: 'p_test',
    timeoutMs: 5000,
  })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'missing_variables')
  assert.match(result.message, /missingToken/)
  assert.equal(result.request, null)
  assert.equal(stats.json, before)
})

test('303 redirect converts POST to GET', async () => {
  const result = await send({
    method: 'POST',
    url: base + '/redirect303',
    body: { type: 'json', raw: '{"a":1}', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' },
  })
  assert.equal(result.response.status, 200)
  assert.equal(result.response.redirects.length, 1)
  assert.equal(result.response.redirects[0].status, 303)
  assert.equal(JSON.parse(result.response.bodyText).method, 'GET')
})

test('resolved request, failure and redirect URLs are redacted', async () => {
  const result = await send({ url: base + '/hop-secret?token=start-secret' })
  assert.equal(result.response.status, 200)
  assert.match(result.request.url, /token=\*\*\*/)
  assert.doesNotMatch(result.request.url, /start-secret|redirect-secret/)
  assert.equal(result.response.redirects.length, 1)
  assert.match(result.response.redirects[0].from, /token=\*\*\*/)
  assert.match(result.response.redirects[0].to, /token=\*\*\*/)
  assert.doesNotMatch(JSON.stringify(result.response.redirects), /start-secret|redirect-secret/)

  const failed = await send({ url: base + '/does-not-exist?token=failure-secret' })
  assert.equal(failed.ok, false)
  assert.match(failed.failure.url, /token=\*\*\*/)
  assert.doesNotMatch(failed.failure.url, /failure-secret/)
})

test('unfollowed redirect Location and secret variables are redacted', async () => {
  const redirected = await send({ url: base + '/hop-secret' }, { followRedirects: false })
  assert.equal(redirected.response.status, 302)
  const location = redirected.response.headers.find((row) => String(row.key).toLowerCase() === 'location')
  assert.match(location.value, /token=\*\*\*/)
  assert.equal(JSON.stringify(redirected.response.headers).includes('redirect-secret'), false)

  const templated = await send({
    url: base + '/json',
    variables: [{ key: 'apiKey', value: 'SUPERSECRET', secret: true, enabled: true }],
  })
  const variable = templated.historyRequest.variables.find((row) => row.key === 'apiKey')
  assert.equal(variable.value, '')
  assert.equal(JSON.stringify(templated.historyRequest).includes('SUPERSECRET'), false)
})

test('307 redirect preserves method and body', async () => {
  const result = await send({
    method: 'POST',
    url: base + '/redirect307',
    body: { type: 'json', raw: '{"b":2}', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' },
  })
  assert.equal(result.response.status, 201)
  const echoed = JSON.parse(result.response.bodyText)
  assert.equal(echoed.method, 'POST')
  assert.equal(echoed.body, '{"b":2}')
  assert.match(echoed.contentType, /application\/json/)
})

test('301/302/303/307/308 redirect methods match Fetch and curl', async () => {
  const jsonBody = { type: 'json', raw: '{"keep":true}', rawLanguage: 'json', urlencoded: [], formdata: [], binaryBase64: '' }
  for (const status of [301, 302]) {
    const post = await send({ method: 'POST', url: base + '/redirect' + status, body: jsonBody, headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }] })
    assert.equal(post.response.status, 201)
    assert.equal(JSON.parse(post.response.bodyText).method, 'GET')
    assert.equal(JSON.parse(post.response.bodyText).body, '')
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const kept = await send({ method, url: base + '/redirect' + status, body: jsonBody, headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }] })
      assert.ok(kept.response, method + ' ' + status + ': ' + JSON.stringify(kept).slice(0, 1000))
      assert.equal(kept.response.status, 201, method + ' ' + status + ': ' + JSON.stringify(kept.response).slice(0, 500))
      assert.equal(JSON.parse(kept.response.bodyText).method, method)
      assert.equal(JSON.parse(kept.response.bodyText).body, '{"keep":true}')
    }
  }
  for (const status of [307, 308]) {
    const post = await send({ method: 'POST', url: base + '/redirect' + status, body: jsonBody, headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }] })
    assert.equal(post.response.status, 201)
    assert.equal(JSON.parse(post.response.bodyText).method, 'POST')
    assert.equal(JSON.parse(post.response.bodyText).body, '{"keep":true}')
  }
  await send({ method: 'HEAD', url: base + '/redirect303-echo' })
  assert.equal(stats.echoMethods[stats.echoMethods.length - 1], 'HEAD')
  const put303 = await send({ method: 'PUT', url: base + '/redirect303-echo', body: jsonBody, headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }] })
  assert.equal(JSON.parse(put303.response.bodyText).method, 'GET')
  const post303 = await send({ method: 'POST', url: base + '/redirect303-echo', body: jsonBody })
  assert.equal(JSON.parse(post303.response.bodyText).method, 'GET')
})

test('timeout is reported as a timeout result', async () => {
  const started = Date.now()
  const result = await send({ url: base + '/slow' }, { timeoutMs: 1000 })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'timeout')
  assert.ok(Date.now() - started >= 900)
})

test('default network policy allows loopback and blocks private literals', async () => {
  const local = await send()
  assert.equal(local.response.status, 200)
  for (const url of ['http://10.0.0.1/', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::ffff:169.254.169.254]/latest/meta-data/', 'http://[::ffff:10.0.0.1]/']) {
    const blocked = await send({ url })
    assert.equal(blocked.code, 'private_network_blocked')
  }
})

test('agent arguments cannot widen the private-network policy', async () => {
  const previous = process.env.DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK
  delete process.env.DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK
  try {
    assert.equal(engine.networkPolicyFor(true), 'loopback')
    assert.equal(engine.networkPolicyFor(false), 'public')
    assert.equal(engine.networkPolicyFor(undefined), 'loopback')
    const blocked = await send({ url: 'http://10.0.0.1/' }, { allowPrivateNetwork: true })
    assert.equal(blocked.code, 'private_network_blocked')
    process.env.DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK = '1'
    assert.equal(engine.networkPolicyFor(true), 'any')
  } finally {
    if (previous === undefined) delete process.env.DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK
    else process.env.DSH_HTTP_VISUAL_ALLOW_PRIVATE_NETWORK = previous
  }
})

test('redirects cannot escape the private-network policy', async () => {
  const result = await send({ url: base + '/redirect-private' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'private_network_blocked')
})

test('cross-origin redirects strip credentials', async () => {
  crossHeaders.authorization = ''
  const result = await send({
    url: base + '/redirect-cross',
    headers: [{ key: 'Authorization', value: 'Bearer redirect-secret', enabled: true }],
  })
  assert.equal(result.response.status, 200)
  assert.equal(crossHeaders.authorization, '')
  assert.ok(result.warnings.some((warning) => warning.includes('重定向跨源')))
})

test('private network can be blocked explicitly', async () => {
  const before = stats.json
  const result = await send({}, { allowPrivateNetwork: false })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'private_network_blocked')
  assert.equal(stats.json, before)
})

test('non-2xx responses are http_error and keep the body', async () => {
  const result = await send({ url: base + '/notfound' })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'http_error')
  assert.equal(result.response.status, 404)
  assert.equal(result.response.bodyText, 'nope')
})

test('authorization headers are redacted in the result', async () => {
  const result = await send({ headers: [{ key: 'Authorization', value: 'Bearer top-secret', enabled: true }] })
  const header = result.request.headers.find((row) => row.key.toLowerCase() === 'authorization')
  assert.equal(header.value, '***')
})

test('results carry an environment trace without secret values', async () => {
  const traced = store.emptyStore()
  traced.environments = [{
    id: 'e_trace',
    projectId: 'p_test',
    name: 'Trace env',
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rev: 7,
    variables: [
      { key: 'host', value: '127.0.0.1', secret: false, enabled: true },
      { key: 'token', value: 's3cret', secret: true, enabled: true },
      { key: 'formSecret', value: 'abc+def/ghi=&jkl', secret: true, enabled: true },
    ],
  }, {
    id: 'e_short',
    projectId: 'p_test',
    name: 'Short env',
    order: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    rev: 1,
    variables: [
      { key: 'shortSecret', value: 'a/b', secret: true, enabled: true },
    ],
  }]
  const result = await send({
    url: base + '/json?host={{host}}',
    headers: [{ key: 'Authorization', value: '{{token}}' }],
  }, { store: traced, environmentId: 'e_trace' })
  assert.equal(result.ok, true)
  assert.equal(result.trace.environmentId, 'e_trace')
  assert.equal(result.trace.environmentName, 'Trace env')
  assert.equal(result.trace.environmentRev, 7)
  assert.equal(result.trace.variables.host, '127.0.0.1')
  assert.equal(Object.prototype.hasOwnProperty.call(result.trace.variables, 'token'), false)
  assert.deepEqual(result.trace.secretKeys, ['token'])
  assert.equal(result.trace.masked, true)
  assert.equal(util.maskSecretsInText('?t=abc', ['abc']), '?t=***')
  assert.equal(util.maskSecretsInText('Bearer abc', ['abc']), 'Bearer ***')
  assert.equal(util.maskSecretsInText('xabc', ['abc']), 'xabc')
  assert.equal(result.request.headers.find((row) => row.key.toLowerCase() === 'authorization').value, '***')

  const echoed = await send({
    method: 'POST',
    url: base + '/json',
    body: { type: 'json', raw: '{"token":"{{token}}","ok":1}' },
  }, { store: traced, environmentId: 'e_trace' })
  assert.equal(echoed.ok, true)
  assert.equal(echoed.request.bodyPreview.includes('s3cret'), false)
  assert.match(echoed.request.bodyPreview, /\*\*\*/)

  const failedEcho = await send({
    method: 'POST',
    url: base + '/error',
    body: { type: 'json', raw: '{"password":"{{token}}"}' },
  }, { store: traced, environmentId: 'e_trace' })
  assert.equal(failedEcho.ok, false)
  assert.equal(failedEcho.request.bodyPreview.includes('s3cret'), false)
  assert.match(failedEcho.request.bodyPreview, /\*\*\*/)
  assert.equal(String(failedEcho.failure.bodyPreview).includes('s3cret'), false)

  const dry = await send({
    method: 'POST',
    url: base + '/json',
    body: { type: 'json', raw: '{"token":"{{token}}"}' },
  }, { store: traced, environmentId: 'e_trace', dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.equal(dry.request.bodyPreview.includes('s3cret'), false)
  assert.match(dry.request.bodyPreview, /\*\*\*/)

  // URLSearchParams percent-encodes reserved characters, so a secret containing
  // +/=&# would otherwise survive the raw-value mask. Every body preview path
  // must mask both spellings.
  const formBody = { type: 'urlencoded', urlencoded: [{ key: 'password', value: '{{formSecret}}' }, { key: 'ok', value: '1' }] }
  for (const entry of [
    { url: base + '/echo', options: {} },
    { url: base + '/error', options: {} },
    { url: base + '/echo', options: { dryRun: true } },
  ]) {
    const preview = await send({ method: 'POST', url: entry.url, body: formBody }, { store: traced, environmentId: 'e_trace', ...entry.options })
    const text = preview.request.bodyPreview
    assert.equal(text.includes('abc+def'), false)
    assert.equal(text.includes('abc%2Bdef'), false)
    assert.equal(text.includes('%2Fghi'), false)
    assert.match(text, /\*\*\*/)
  }

  // A secret shorter than four characters still has a percent-encoded spelling
  // that is long enough to leak; the encoding variants must not be skipped.
  const shortBody = { type: 'urlencoded', urlencoded: [{ key: 'token', value: '{{shortSecret}}' }] }
  for (const entry of [
    { url: base + '/echo', options: {} },
    { url: base + '/error', options: {} },
    { url: base + '/echo', options: { dryRun: true } },
  ]) {
    const preview = await send({ method: 'POST', url: entry.url, body: shortBody }, { store: traced, environmentId: 'e_short', ...entry.options })
    const text = preview.request.bodyPreview
    assert.equal(text.includes('a%2Fb'), false)
    assert.equal(text.includes('a/b'), false)
    assert.match(text, /\*\*\*/)
  }
})

test('failed calls expose status, message and a body preview', async () => {
  const failed = await send({ url: base + '/error' })
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'http_error')
  assert.equal(failed.failure.status, 500)
  assert.equal(failed.failure.code, 'http_error')
  assert.match(failed.failure.message, /HTTP 500/)
  assert.equal(failed.failure.bodyPreview, 'boom')
  assert.deepEqual(failed.failure.assertionFailures, [])
  assert.equal(failed.details.status, 500)

  const expected = await send({
    url: base + '/error',
    assertions: [
      { type: 'status', op: 'eq', expected: '500' },
      { type: 'body', op: 'contains', expected: 'boom' },
    ],
  })
  assert.equal(expected.ok, true)
  assert.equal(expected.expectedHttpFailure, true)
  assert.equal(expected.failure, null)

  const bodyOnly = await send({
    url: base + '/error',
    assertions: [{ type: 'body', op: 'contains', expected: 'boom' }],
  })
  assert.equal(bodyOnly.ok, false)
  assert.equal(bodyOnly.code, 'http_error')
  assert.match(bodyOnly.message, /没有通过的状态断言/)
  assert.equal(bodyOnly.failure.bodyPreview, 'boom')

  const assertionFailed = await send({
    url: base + '/json',
    assertions: [{ type: 'status', op: 'eq', expected: '500' }],
  })
  assert.equal(assertionFailed.ok, false)
  assert.equal(assertionFailed.code, 'assertion_failed')
  assert.equal(assertionFailed.details.failedAssertions.length, 1)
  assert.equal(assertionFailed.failure.assertionFailures.length, 1)
})
