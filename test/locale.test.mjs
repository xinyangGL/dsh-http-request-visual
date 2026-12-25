import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ZH, EN } from '../src/client/i18n.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function flatten(value, prefix = '', out = []) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value)) flatten(value[key], prefix ? prefix + '.' + key : key, out)
  } else {
    out.push(prefix)
  }
  return out
}

function placeholders(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
}

function readLocale(name) {
  return JSON.parse(readFileSync(join(root, 'locale', name + '.json'), 'utf8'))
}

test('inline ZH and EN dictionaries cover the same keys with the same placeholders', () => {
  assert.deepEqual(flatten(EN).sort(), flatten(ZH).sort())
  for (const key of Object.keys(ZH)) {
    assert.deepEqual(placeholders(EN[key]), placeholders(ZH[key]), 'placeholder mismatch at ' + key)
    assert.notEqual(String(EN[key]).trim(), '', 'empty EN value at ' + key)
    assert.notEqual(String(ZH[key]).trim(), '', 'empty ZH value at ' + key)
  }
})

test('locale JSON files cover the same keys with the same placeholders', () => {
  const en = readLocale('en')
  const zh = readLocale('zh')
  assert.deepEqual(flatten(en).sort(), flatten(zh).sort())
  const read = (target, key) => key.split('.').reduce((value, part) => (value == null ? value : value[part]), target)
  for (const key of flatten(en)) {
    assert.deepEqual(placeholders(read(en, key)), placeholders(read(zh, key)), 'placeholder mismatch at ' + key)
  }
})
