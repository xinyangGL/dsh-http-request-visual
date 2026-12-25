import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Scratch directories for tests. HRV_TMPDIR lets a read-only or sandboxed
// environment (where the platform temp directory is not writable) point the
// tests at any writable root without changing the production code path.
export function makeTempRoot(prefix) {
  const base = process.env.HRV_TMPDIR || os.tmpdir()
  if (base !== os.tmpdir()) fs.mkdirSync(base, { recursive: true })
  return fs.mkdtempSync(path.join(base, prefix))
}
