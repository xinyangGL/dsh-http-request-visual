#!/usr/bin/env node
import { writeFileSync } from 'node:fs'
import { loadStore } from '../src/host/store.js'
import { buildContractMarkdown } from '../src/host/contract-doc.js'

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

if (flag('help')) {
  process.stdout.write([
    'Usage: dsh-http-visual-export-contract --project <ref> [options]',
    '',
    'Options:',
    '  --project <ref>  Project id, key or name (optional when the store has one project)',
    '  --out <path>     Write the Markdown document to a file instead of stdout (use - for stdout)',
    '  --help           Print this help',
    '',
    'Exports active and draft requests (deprecated requests are skipped).',
    'Exit codes: 0 exported, 2 usage or runtime error.',
  ].join('\n') + '\n')
  process.exit(0)
}

let store
try {
  store = loadStore()
} catch (error) {
  fail('store_error', error && error.message ? error.message : String(error))
}

const projectRef = option('project')
const projects = store.projects || []
let project = null
if (projectRef !== '') {
  project = projects.find((item) => item.id === projectRef || item.key === projectRef || item.name === projectRef) || null
  if (project === null) fail('project_not_found', 'project not found: ' + projectRef)
} else if (projects.length === 1) {
  project = projects[0]
} else {
  fail('project_required', projects.length === 0 ? 'store has no projects' : 'several projects; pass --project with an id, key or name')
}
if (project === null) fail('project_required', 'project not found')

let doc
try {
  doc = buildContractMarkdown(store, { projectId: project.id })
} catch (error) {
  fail(error && error.code ? error.code : 'export_failed', error && error.message ? error.message : String(error))
}
const out = option('out')
if (out !== '' && out !== '-') {
  try {
    writeFileSync(out, doc.markdown)
  } catch (error) {
    fail('write_failed', error && error.message ? error.message : String(error))
  }
} else {
  process.stdout.write(doc.markdown)
}
if (flag('verbose')) {
  process.stderr.write('exported ' + project.id + ' requests=' + doc.counts.requests + ' bytes=' + Buffer.byteLength(doc.markdown) + '\n')
}
