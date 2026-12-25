import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const checkout = '.client-build-check.js'

test('the committed client bundle matches a fresh build', () => {
  try {
    execFileSync(process.execPath, [join(root, 'build.mjs'), '--out=' + checkout], {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env },
    })
    const fresh = readFileSync(join(root, checkout), 'utf8')
    const committed = readFileSync(join(root, 'client.js'), 'utf8')
    assert.equal(committed, fresh, 'client.js is stale; run npm run build and commit the result')
  } finally {
    rmSync(join(root, checkout), { force: true })
  }
})
