#!/usr/bin/env node
import { writeFileSync } from 'node:fs'
import { loadStore } from '../src/host/store.js'
import { getRunReport, runSuite } from '../src/host/flows.js'
import { renderHtmlReport } from '../src/host/report-html.js'

function fail(code, message) {
  process.stderr.write(JSON.stringify({ ok: false, code, message }) + '\n')
  process.exit(2)
}

const argv = process.argv.slice(2)
function option(name, fallback = '') {
  const inline = argv.find((item) => item.startsWith('--' + name + '='))
  if (inline !== undefined) return inline.slice(name.length + 3)
  const index = argv.indexOf('--' + name)
  if (index === -1) return fallback
  const value = argv[index + 1]
  return value === undefined || value.startsWith('--') ? fallback : value
}
function flag(name) {
  return argv.includes('--' + name)
}

if (flag('help') || argv.length === 0) {
  process.stdout.write([
    'Usage: dsh-http-visual-run-suite --suite <id|key|name> [options]',
    '',
    'Options:',
    '  --suite <ref>        Suite id, key or name (required unless the project has one suite)',
    '  --project <ref>      Project id, key or name',
    '  --select <mode>      all | failed | tag | case (default: all)',
    '  --tag <tag>          Case tag for --select tag',
    '  --case <ref>         Case id, key or name for --select case',
    '  --environment <ref>  Environment id or name (default: active environment)',
    '  --format <kind>      json | junit | html (default: json)',
    '  --out <path>         Write the report to a file instead of stdout',
    '  --verbose            Print the target URL and run id to stderr',
    '',
    'Exit codes: 0 passed, 1 failed/cancelled/interrupted, 2 usage or runtime error.',
  ].join('\n') + '\n')
  process.exit(0)
}

const format = option('format', 'json').toLowerCase()
if (format !== 'json' && format !== 'junit' && format !== 'html') fail('bad_format', 'format must be json, junit or html')

let store
try {
  store = loadStore()
} catch (error) {
  fail('store_error', error && error.message ? error.message : String(error))
}

const projectRef = option('project')
let project = null
if (projectRef !== '') {
  project = (store.projects || []).find((item) => item.id === projectRef || item.key === projectRef || item.name === projectRef)
  if (!project) fail('project_not_found', 'project not found: ' + projectRef)
}
const suiteRef = option('suite')
let suites = (store.suites || []).filter((item) => project === null || item.projectId === project.id)
if (suiteRef !== '') {
  suites = suites.filter((item) => item.id === suiteRef || item.key === suiteRef || item.name === suiteRef)
}
if (suites.length === 0) fail('suite_not_found', suiteRef === '' ? 'no suites in project' : 'suite not found: ' + suiteRef)
if (suites.length > 1) fail('suite_ambiguous', 'several suites match; pass --suite with an id or key: ' + suites.map((item) => item.key || item.id).join(', '))
const suite = suites[0]

const select = option('select', 'all')
if (!['all', 'failed', 'tag', 'case'].includes(select)) fail('bad_select', 'select must be all, failed, tag or case')
const tag = option('tag')
const caseRef = option('case')
let caseId = ''
if (select === 'tag' && tag === '') fail('tag_required', '--select tag needs --tag')
if (select === 'case') {
  if (caseRef === '') fail('case_required', '--select case needs --case')
  const found = (store.cases || []).find((item) => item.projectId === suite.projectId && (item.id === caseRef || item.key === caseRef || item.name === caseRef))
  if (!found) fail('case_not_found', 'case not found: ' + caseRef)
  caseId = found.id
}
const environment = option('environment')

function xmlEscape(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function stepFailed(step) {
  return step.ok === false && step.skipped !== true && step.notRun !== true && step.cancelled !== true && step.queued !== true
}
function stepSkipped(step) {
  return step.skipped === true || step.notRun === true || step.cancelled === true || step.queued === true
}

function junitReport(report) {
  const steps = Array.isArray(report.steps) ? report.steps : []
  const failures = steps.filter(stepFailed).length
  const skipped = steps.filter(stepSkipped).length
  const totalTime = (Number(report.run.ms || 0) / 1000).toFixed(3)
  const className = report.run.suiteName || report.run.flowName || 'suite'
  const testcases = steps.map((step) => {
    const name = step.name || step.stepId || ('step ' + (step.index + 1))
    const time = (Number(step.ms || 0) / 1000).toFixed(3)
    const lines = ['    <testcase classname="' + xmlEscape(className) + '" name="' + xmlEscape(name) + '" time="' + time + '">']
    if (stepFailed(step)) {
      const details = []
      if (step.error && step.error.message) details.push(step.error.message)
      for (const item of step.assertions && Array.isArray(step.assertions.results) ? step.assertions.results : []) {
        if (item.passed !== true) details.push((item.type || 'assertion') + ' ' + (item.op || '') + ' failed' + (item.error ? ': ' + item.error : ''))
      }
      lines.push('      <failure message="' + xmlEscape(details[0] || 'step failed') + '">' + xmlEscape(details.join('\n')) + '</failure>')
    } else if (stepSkipped(step)) {
      const reason = step.reason || (step.cancelled ? 'cancelled' : step.notRun ? 'not-run' : 'skipped')
      lines.push('      <skipped message="' + xmlEscape(reason) + '"/>')
    }
    lines.push('    </testcase>')
    return lines.join('\n')
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites tests="' + steps.length + '" failures="' + failures + '" skipped="' + skipped + '" time="' + totalTime + '">',
    '  <testsuite name="' + xmlEscape(className) + '" tests="' + steps.length + '" failures="' + failures + '" skipped="' + skipped + '" time="' + totalTime + '" timestamp="' + xmlEscape(report.run.startedAt) + '">',
    testcases.join('\n'),
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n')
}

let finalRun
try {
  const started = await runSuite({
    suiteId: suite.id,
    select,
    tag,
    caseId,
    environment,
  })
  finalRun = started && started.run ? started.run : started
} catch (error) {
  fail(error && error.code ? error.code : 'run_failed', error && error.message ? error.message : String(error))
}

const report = getRunReport(finalRun.id, 'json')
const text = format === 'junit'
  ? junitReport(report)
  : (format === 'html' ? renderHtmlReport(report) : JSON.stringify(report, null, 2) + '\n')
const output = option('out')
if (output !== '') {
  try {
    writeFileSync(output, text, 'utf8')
  } catch (error) {
    fail('write_failed', error && error.message ? error.message : String(error))
  }
  if (flag('verbose')) process.stderr.write('report written to ' + output + '\n')
} else {
  process.stdout.write(text)
}
if (flag('verbose')) {
  process.stderr.write('suite ' + suite.name + ' (' + suite.id + ') run ' + finalRun.id + ' -> ' + finalRun.status + '\n')
}
process.exitCode = report.run.status === 'passed' ? 0 : 1
