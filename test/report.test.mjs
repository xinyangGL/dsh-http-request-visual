import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderHtmlReport } from '../src/host/report-html.js'

function fixture() {
  return {
    schemaVersion: 1,
    generatedAt: '2026-11-24T09:30:00.000Z',
    run: {
      id: 'run_report_fixture',
      status: 'failed',
      targetKind: 'suite',
      suiteName: 'Billing <suite>',
      suiteSelection: 'all',
      startedAt: '2026-11-24T09:29:00.000Z',
      ms: 1280,
      environmentName: 'staging',
    },
    summary: { passed: 1, failed: 1, skipped: 1 },
    variables: { token: '***', orderId: '42' },
    baseline: {
      runId: 'run_baseline',
      status: 'passed',
      startedAt: '2026-11-23T09:29:00.000Z',
      ms: 1400,
      suiteSelection: 'all',
    },
    comparison: {
      newFailures: 2,
      fixed: 1,
      stillFailing: 3,
      newSteps: 1,
      removedSteps: 0,
      durationDeltaMs: -120,
    },
    flake: { historyCount: 8, flakySteps: ['s_flaky'], failingSteps: 2 },
    steps: [
      {
        index: 0,
        stepId: 's_pass',
        name: 'Passing <step>',
        method: 'GET',
        url: 'https://example.test/ok',
        ok: true,
        status: 200,
        ms: 12,
        assertions: { passed: 1, total: 1, results: [{ type: 'status', op: 'eq', passed: true }] },
        baseline: { change: 'unchanged' },
        flake: { state: 'stable' },
      },
      {
        index: 1,
        stepId: 's_fail',
        name: 'Failing <script>alert(1)</script>',
        method: 'POST',
        url: 'https://example.test/fail',
        ok: false,
        status: 500,
        ms: 88,
        rowName: 'tenant <b>',
        error: { message: '<img src=x onerror=alert(1)>' },
        assertions: {
          passed: 0,
          total: 2,
          results: [
            { type: 'status', op: 'eq', passed: false, error: 'expected 200' },
            { type: 'json', op: 'exists', path: '$.id', passed: false, error: 'missing' },
          ],
        },
        baseline: { change: 'still-failing' },
        flake: { state: 'failing' },
      },
      {
        index: 2,
        stepId: 's_not_run',
        name: 'Not run <after failure>',
        method: 'GET',
        url: 'https://example.test/not-run',
        notRun: true,
        ms: 0,
        assertions: null,
      },
      {
        index: 3,
        stepId: 's_skip',
        name: 'Skipped step',
        method: 'GET',
        url: '',
        skipped: true,
        ms: 0,
        reason: 'dependency failed',
        assertions: null,
      },
      {
        index: 4,
        stepId: 's_running',
        name: 'Running step',
        method: 'GET',
        url: 'https://example.test/running',
        phase: 'sending',
        queued: false,
        ok: null,
        ms: 5,
        assertions: null,
      },
    ],
  }
}

test('HTML report is self-contained and escapes every dynamic field', () => {
  const html = renderHtmlReport(fixture())
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<style>/)
  assert.match(html, /Billing &lt;suite&gt;/)
  assert.match(html, /Failing &lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /tenant &lt;b&gt;/)
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/)
  assert.doesNotMatch(html, /<img src=x onerror=/)
  assert.doesNotMatch(html, /<(script|link)[^>]+(src|href)="https?:/i)
})

test('HTML report shows summary, baseline, comparison, flake and step outcomes', () => {
  const html = renderHtmlReport(fixture())
  assert.match(html, /<span>总步骤<\/span><strong>5<\/strong>/)
  assert.match(html, /<span>通过<\/span><strong>1<\/strong>/)
  assert.match(html, /<span>失败<\/span><strong>1<\/strong>/)
  assert.match(html, /<span>跳过<\/span><strong>1<\/strong>/)
  assert.match(html, /<span>未运行<\/span><strong>1<\/strong>/)
  assert.match(html, /<span>运行中<\/span><strong>1<\/strong>/)
  assert.doesNotMatch(html, /<span>其他<\/span>/)
  assert.match(html, /run_baseline/)
  assert.match(html, /新增失败/)
  assert.match(html, /-120 ms/)
  assert.match(html, /波动步骤/)
  assert.match(html, /持续失败/)
  assert.match(html, /expected 200/)
  assert.match(html, /dependency failed/)
  assert.match(html, /token/)
  assert.match(html, /orderId/)
})

test('HTML report survives an empty report', () => {
  const html = renderHtmlReport(null)
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /未命名运行/)
  assert.match(html, /没有步骤/)
  assert.doesNotMatch(html, /<script/i)
})

test('shipped E2E manifests are valid JSON with pinned provenance', () => {
  const dir = fileURLToPath(new URL('../docs/e2e/', import.meta.url))
  const files = readdirSync(dir).filter((file) => file.endsWith('.json'))
  assert.ok(files.length > 0, 'docs/e2e has at least one manifest')
  for (const file of files) {
    const manifest = JSON.parse(readFileSync(join(dir, file), 'utf8'))
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/, file + ' version')
    assert.ok(Number.isInteger(manifest.bundle.bytes) && manifest.bundle.bytes > 0, file + ' bundle bytes')
    assert.match(manifest.bundle.sha256, /^[0-9a-f]{64}$/, file + ' bundle sha256')

    const checkEntries = Array.isArray(manifest.checks) ? manifest.checks : Object.values(manifest.checks || {})
    assert.ok(checkEntries.length > 0, file + ' checks')
    if (Array.isArray(manifest.checks)) {
      for (const entry of manifest.checks) {
        if (typeof entry === 'string') continue
        assert.equal(typeof entry, 'object', file + ' check entry')
        const label = entry.name ?? entry.id
        assert.equal(typeof label, 'string', file + ' check name')
        if (entry.pass !== undefined) assert.equal(entry.pass, true, file + ' check pass')
        if (entry.status !== undefined) assert.notEqual(entry.status, 'failed', file + ' check status')
      }
    } else {
      assert.ok(checkEntries.every((value) => value === true), file + ' checks all true')
    }
    if (manifest.checkCount !== undefined) assert.equal(manifest.checkCount, checkEntries.length, file + ' checkCount')

    const total = manifest.tests.total ?? manifest.tests.cases ?? manifest.tests.tests
    assert.ok(Number.isInteger(total) && total > 0, file + ' test total')
    assert.equal(manifest.tests.passed, total, file + ' all tests passed')
    assert.equal(manifest.tests.failed, 0, file + ' no failed tests')
    assert.equal(manifest.tests.passed + manifest.tests.failed, total, file + ' test accounting')
    const auto = manifest.tests.autoDiscovered ?? manifest.tests.autoDiscoveryCases ?? manifest.tests.autoDiscovery?.total
    if (auto !== undefined) assert.equal(auto, total + 1, file + ' auto-discovered count')

    if (manifest.allTrue !== undefined) assert.equal(manifest.allTrue, true, file + ' allTrue')

    assert.ok(Array.isArray(manifest.reproduction) && manifest.reproduction.length > 0, file + ' reproduction')
  }
})
