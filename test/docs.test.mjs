import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'))
const readmeZh = fs.readFileSync(path.join(repo, 'README.md'), 'utf8')
const readmeEn = fs.readFileSync(path.join(repo, 'README.en.md'), 'utf8')
const docFiles = fs.readdirSync(path.join(repo, 'docs')).filter((name) => name.endsWith('.md')).sort()
const allDocs = [readmeZh, readmeEn, ...docFiles.map((name) => fs.readFileSync(path.join(repo, 'docs', name), 'utf8'))]
const allowedTools = ['http_visual_assets', 'http_visual_history', 'http_visual_run', 'http_visual_send']

test('README and active docs keep local links and images valid', () => {
  for (const [name, text] of [['README.md', readmeZh], ['README.en.md', readmeEn], ...docFiles.map((file) => ['docs/' + file, fs.readFileSync(path.join(repo, 'docs', file), 'utf8')])]) {
    for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      let target = match[1].trim()
      if (/^(https?:|mailto:|#)/i.test(target)) continue
      target = target.replace(/^</, '').replace(/>$/, '').split(/\s+/)[0].split('#')[0].split('?')[0]
      if (target === '') continue
      const resolved = path.resolve(path.dirname(path.join(repo, name)), decodeURIComponent(target))
      assert.ok(fs.existsSync(resolved), name + ' has a missing link or image: ' + match[1])
    }
  }
})

test('active docs mention only the four registered agent tool names', () => {
  for (const text of allDocs) {
    for (const match of text.matchAll(/http_visual_[a-z_]+/g)) {
      assert.ok(allowedTools.includes(match[0]), 'stale agent tool reference in active docs: ' + match[0])
    }
  }
  for (const tool of allowedTools) {
    assert.ok(readmeZh.includes(tool), 'README.md must list ' + tool)
    assert.ok(readmeEn.includes(tool), 'README.en.md must list ' + tool)
  }
})

test('README versions match package.json and avoid volatile numbers', () => {
  assert.ok(readmeZh.includes(pkg.version), 'README.md should show version ' + pkg.version)
  assert.ok(readmeEn.includes(pkg.version), 'README.en.md should show version ' + pkg.version)
  for (const text of [readmeZh, readmeEn]) {
    assert.doesNotMatch(text, /269,?899|281,?380|269861|281380/, 'README must not hardcode bundle byte counts')
    assert.doesNotMatch(text, /\d+\s*(个测试文件|test files)/, 'README must not hardcode test file counts')
    assert.doesNotMatch(text, /sha256:[0-9a-f]{12}/i, 'README must not hardcode bundle hashes')
  }
  assert.doesNotMatch(readmeZh + readmeEn, /内容不存在|TODO TODO|0\.14\.32\.tgz/, 'stale install markers in README')
})

test('docs stay concise and commercial artifacts are absent', () => {
  assert.ok(Buffer.byteLength(readmeZh) <= 12 * 1024, 'README.md exceeds 12 KB')
  assert.ok(Buffer.byteLength(readmeEn) <= 12 * 1024, 'README.en.md exceeds 12 KB')
  const total = Buffer.byteLength(readmeZh) + Buffer.byteLength(readmeEn) + docFiles.reduce((sum, name) => sum + Buffer.byteLength(fs.readFileSync(path.join(repo, 'docs', name), 'utf8')), 0)
  assert.ok(total <= 120 * 1024, 'README + docs markdown exceeds 120 KB: ' + total)
  for (const name of ['MARKETPLACE.md', 'awesome-plugin-entry.yml', 'awesome-plugin-submission.md', 'COMPATIBILITY.md', 'COMPATIBILITY.en.md', 'ROADMAP.md']) {
    assert.equal(fs.existsSync(path.join(repo, 'docs', name)), false, 'commercial/version-history doc should be removed: ' + name)
  }
  assert.equal(allDocs.some((text) => /0\.14\.\d+/.test(text)), false, 'active docs should not carry per-version history')
  for (const name of ['screenshot-live.png', 'screenshot-requests.png']) {
    assert.ok(fs.existsSync(path.join(repo, 'docs', name)), 'missing docs/' + name)
  }
})

test('package files list points at existing shipped paths', () => {
  for (const entry of pkg.files) {
    if (entry.includes('*')) continue
    const normalized = entry.replace(/\/$/, '')
    assert.ok(fs.existsSync(path.join(repo, normalized)), 'package.json files entry missing: ' + entry)
  }
})
