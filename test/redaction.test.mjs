import test from 'node:test'
import assert from 'node:assert/strict'
import { redactBodyText } from '../src/host/redaction.js'

const pretty = '{\n  "name": "demo",\n  "password": "hunter2",\n  "nested": {"token": "abc", "keep": 3},\n  "note": "Bearer abcdefghij"\n}'
const prettyMasked = '{\n  "name": "demo",\n  "password": "***",\n  "nested": {"token": "***", "keep": 3},\n  "note": "Bearer ***"\n}'

test('masking keeps the original bytes and formatting for clean bodies', () => {
  const clean = '{ "a" : 1 ,"b":[ 2,3 ] }'
  assert.equal(redactBodyText(clean), clean)
})

test('masking edits sensitive values in place without re-serializing', () => {
  assert.equal(redactBodyText(pretty), prettyMasked)
})

test('sensitive numbers become masked strings while booleans are untouched', () => {
  assert.equal(redactBodyText('{"apiKey": 123456}'), '{"apiKey": "***"}')
  assert.equal(redactBodyText('{"secretFlag": true}'), '{"secretFlag": true}')
})

test('arrays and duplicate keys under a sensitive key are fully masked', () => {
  assert.equal(redactBodyText('{"tokens": ["a", "b"]}'), '{"tokens": ["***", "***"]}')
  assert.equal(redactBodyText('{"token": "a", "token": "b"}'), '{"token": "***", "token": "***"}')
})

test('placeholders, unicode and escaped quotes survive masking', () => {
  assert.equal(redactBodyText('{"password": "{{vault}}"}'), '{"password": "{{vault}}"}')
  assert.equal(redactBodyText('{"note": "密码", "password": "x"}'), '{"note": "密码", "password": "***"}')
  assert.equal(redactBodyText('{"msg": "a\\"b", "password": "x"}'), '{"msg": "a\\"b", "password": "***"}')
})

test('nested objects under a sensitive key inherit the mask', () => {
  assert.equal(redactBodyText('{"password": {"value": "p", "note": "n"}}'), '{"password": {"value": "***", "note": "***"}}')
})

test('invalid json falls back to the loose scan', () => {
  const out = redactBodyText('password=hunter2&note=hi')
  assert.equal(out.includes('hunter2'), false)
})

test('masked json stays valid json', () => {
  const parsed = JSON.parse(redactBodyText('{"token": "abc", "list": [1, 2, {"k": "v"}]}'))
  assert.equal(parsed.token, '***')
  assert.deepEqual(parsed.list, [1, 2, { k: 'v' }])
})
