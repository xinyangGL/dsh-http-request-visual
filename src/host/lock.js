// Cross-process file lock for the persistent store.
//
// The desktop host and bin/run-suite.mjs are separate processes, so every
// store mutation takes this lock and reloads the document after acquiring it.
// The lock carries a token so a process can only release its own lock; a
// crashed writer is recovered by the stale timeout instead of blocking the
// store forever. Release and takeover also take a short commit guard so a live
// writer cannot be overtaken between its ownership check and its rename.

import {
  closeSync,
  existsSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { StoreError } from './errors.js'

let lockLstat = lstatSync
let lockRead = readFileSync
let beforeTakeoverHook = null
let beforeReleaseRenameHook = null
let beforeWriteRenameHook = null
let afterRestoreLinkHook = null
const LOCK_RETRY_MS = 50
const LOCK_TIMEOUT_MS = 5000
const LOCK_STALE_MS = 30000
export const LOCK_HEARTBEAT_MS = 10000

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// The desktop host and bin/run-suite.mjs are separate processes. The in-process
// writeChain below only serializes one of them, so every mutation also takes a
// small file lock and reloads the store after acquiring it. The lock carries a
// token so a process can only release its own lock; a crashed writer is
// recovered by the stale timeout instead of blocking the store forever.
// readable=false means the lock content could not be inspected at all (for
// example EACCES). Such a lock may still belong to a live writer, so it is
// never treated as stale; readable=true covers empty or invalid JSON left by a
// crashed writer, which can be recovered after the stale timeout.
function inspectLock(file) {
  try {
    return { parsed: JSON.parse(lockRead(file, 'utf8')), readable: true }
  } catch (error) {
    if (error instanceof SyntaxError) return { parsed: null, readable: true }
    return { parsed: null, readable: false }
  }
}

function readLock(file) {
  return inspectLock(file).parsed
}

export function ownsLock(file, token) {
  const parsed = readLock(file)
  return parsed !== null && parsed.token === token
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return Boolean(error && error.code === 'EPERM')
  }
}

function lockSnapshot(file) {
  let stat = null
  try {
    stat = lockLstat(file)
  } catch {
    /* an unreadable lock has no trustworthy inode or age */
  }
  const inspected = inspectLock(file)
  const parsed = inspected.parsed
  const pid = Number(parsed && parsed.pid)
  const age = stat ? Date.now() - stat.mtimeMs : Number.POSITIVE_INFINITY
  const liveOwner = parsed !== null && Number.isInteger(pid) && pid > 0 && isProcessAlive(pid)
  const directory = Boolean(stat && stat.isDirectory())
  return {
    token: parsed && typeof parsed.token === 'string' ? parsed.token : null,
    ino: stat ? stat.ino : null,
    dev: stat ? stat.dev : null,
    stale: inspected.readable && !directory && !liveOwner && Number.isFinite(age) && age > LOCK_STALE_MS,
    removable: Boolean(stat) && !directory,
  }
}

// A release marker is written before an owner's lock is swept away. Restore
// checks it both before and after linkSync, so a delayed takeover restore can
// never put a finished writer's token back on the main path and block the store
// forever. Markers only appear in the rare moved-aside race and are tiny.
function releasedMarker(file, token) {
  return file + '.released.' + token
}

function markLockReleased(file, token) {
  if (!token) return
  try {
    writeFileSync(releasedMarker(file, token), token + '\n', { flag: 'wx', mode: 0o600 })
  } catch {
    /* best effort: the following sweep may still remove every artifact */
  }
}

function isLockReleased(file, token) {
  if (!token) return false
  try {
    return lstatSync(releasedMarker(file, token)).isFile()
  } catch {
    return false
  }
}

function restoreQuarantine(file, quarantine) {
  // Only ever link back to a free path. A rename fallback races with a new
  // owner creating the lock and could overwrite it; leaving the quarantine in
  // place is the fail-closed outcome and its owner's release will clean it.
  if (existsSync(file)) return
  const inspected = inspectLock(quarantine)
  const parsed = inspected.parsed
  const token = parsed && typeof parsed.token === 'string' ? parsed.token : ''
  // A replacement lock always carries a token. An unreadable or tokenless
  // quarantine is not safe to restore, and a released token must stay gone.
  if (!token || isLockReleased(file, token)) {
    try { unlinkSync(quarantine) } catch { /* already gone */ }
    return
  }
  let linked = null
  try {
    linkSync(quarantine, file)
    linked = lstatSync(file)
  } catch {
    return
  }
  if (afterRestoreLinkHook) afterRestoreLinkHook(file, quarantine)
  let current = null
  try { current = lstatSync(file) } catch { current = null }
  const sameInode = linked !== null && current !== null
    && String(linked.ino) === String(current.ino)
    && String(linked.dev) === String(current.dev)
  if (!sameInode) {
    // A replacement owner created a new lock after our link. Never unlink that
    // path; remove only the quarantine copy, whose owner can still release it.
    try { unlinkSync(quarantine) } catch { /* already gone */ }
    return
  }
  // Re-check after linking: release may have written the marker while linkSync
  // was in flight. If so, the restored path is a finished writer, not an owner.
  if (isLockReleased(file, token)) {
    try { unlinkSync(file) } catch { /* already gone */ }
  }
  try { unlinkSync(quarantine) } catch { /* already gone */ }
}

function sameLockSnapshot(snapshot, file) {
  let stat = null
  try {
    stat = lockLstat(file)
  } catch {
    return false
  }
  if (snapshot.ino !== null && stat.ino !== null && String(snapshot.ino) !== String(stat.ino)) return false
  if (snapshot.dev !== null && stat.dev !== null && String(snapshot.dev) !== String(stat.dev)) return false
  const inspected = inspectLock(file)
  const parsed = inspected.parsed
  if (!inspected.readable) return false
  if (snapshot.token !== null) return parsed !== null && parsed.token === snapshot.token
  // The snapshot had no usable token. Accept only the same unreadable-or-tokenless
  // state; an in-place write of a fresh live token must win and trigger restore.
  return parsed === null || typeof parsed.token !== 'string'
}

// A stale lock is moved atomically before it is inspected again. If another
// process replaced it between the snapshot and the rename, the moved file no
// longer matches and is put back; this process then waits instead of deleting
// a lock that another writer now owns.
function takeOverStaleLock(file, snapshot, options = {}) {
  if (!snapshot.removable) return false
  const commit = options.guard === false ? null : acquireCommitGuardSync(file)
  try {
    // Re-inspect immediately before the rename. Without this, a lock created by
    // another writer after our stale snapshot would be moved aside as if it were
    // the old stale lock, opening a window for a third writer to acquire.
    if (!sameLockSnapshot(snapshot, file)) return false
    const quarantine = file + '.stale.' + randomUUID()
    try {
      renameSync(file, quarantine)
    } catch {
      return false
    }
    if (!sameLockSnapshot(snapshot, quarantine)) {
      restoreQuarantine(file, quarantine)
      return false
    }
    try {
      unlinkSync(quarantine)
      return true
    } catch {
      restoreQuarantine(file, quarantine)
      return false
    }
  } finally {
    releaseCommitGuard(commit)
  }
}

export async function acquireStoreLock(file, options = {}) {
  const token = randomUUID()
  const started = Date.now()
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
    ? options.timeoutMs
    : LOCK_TIMEOUT_MS
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }) + '\n')
      } finally {
        closeSync(fd)
      }
      return { file, token }
    } catch (error) {
      if (!error || (error.code !== 'EEXIST' && error.code !== 'EISDIR')) throw error
      const snapshot = lockSnapshot(file)
      if (snapshot.stale) {
        if (beforeTakeoverHook) await beforeTakeoverHook(file, snapshot, 'async')
        if (takeOverStaleLock(file, snapshot)) continue
      }
      if (Date.now() - started >= timeoutMs) {
        throw new StoreError('store_busy', 'store 正被另一个进程写入，请稍后重试', 409, { retryAfterMs: LOCK_RETRY_MS })
      }
      await sleep(LOCK_RETRY_MS)
    }
  }
}

function commitGuardFile(lockPath) {
  return lockPath + '.commit'
}

export function releaseCommitGuard(guard) {
  if (!guard) return
  try {
    if (ownsLock(guard.file, guard.token)) unlinkSync(guard.file)
    else removeOwnLockArtifacts(guard.file, guard.token)
  } catch {
    /* best effort: a stale guard is recovered by the takeover path */
  }
}

// Commit guard: a second, very short-lived lock around the ownership check and
// the store rename. Every lock mutation that could move store.json.lock also
// takes this guard, so a live writer cannot be overtaken between the check and
// the commit; a crashed guard holder is recovered after the stale timeout.
export function acquireCommitGuardSync(lockPath) {
  const file = commitGuardFile(lockPath)
  const token = randomUUID()
  const started = Date.now()
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token, kind: 'commit' }) + '\n')
      } finally {
        closeSync(fd)
      }
      return { file, token }
    } catch (error) {
      if (!error || (error.code !== 'EEXIST' && error.code !== 'EISDIR')) throw error
      const snapshot = lockSnapshot(file)
      if (snapshot.stale && takeOverStaleLock(file, snapshot, { guard: false })) continue
      if (Date.now() - started >= 2000) {
        throw new StoreError('store_busy', 'store 提交保护锁正被占用，请稍后重试', 409, { retryAfterMs: 10 })
      }
      sleepSync(10)
    }
  }
}

export function touchStoreLock(lock) {
  if (!ownsLock(lock.file, lock.token)) return
  let fd = null
  try {
    fd = openSync(lock.file, 'r+')
    const current = readFileSync(fd, 'utf8')
    let currentLock = null
    try {
      currentLock = JSON.parse(current)
    } catch {
      currentLock = null
    }
    if (currentLock === null || currentLock.token !== lock.token) return
    const payload = Buffer.from(JSON.stringify({ pid: process.pid, at: Date.now(), token: lock.token }) + '\n', 'utf8')
    // readFileSync(fd) left the descriptor at EOF. Write at position 0 and
    // truncate afterwards; otherwise a same-length heartbeat keeps the old
    // bytes and a different-length one corrupts the JSON.
    writeSync(fd, payload, 0, payload.length, 0)
    ftruncateSync(fd, payload.length)
  } catch {
    /* a heartbeat write is best effort */
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        /* ignore */
      }
    }
  }
}

// A stale takeover may have moved this lock (and a later same-snapshot check
// may put it back) between release's ownership check and its rename. The token
// is unique to this writer, so after its work is finished it is safe to remove
// every artifact still carrying that token; otherwise a restored copy would
// look like a live owner forever and block the store.
function removeOwnLockArtifacts(file, token) {
  const dir = dirname(file)
  const prefix = basename(file) + '.'
  // A takeover restore can hard-link a quarantine copy back to the main path
  // after the first read. Repeat the whole path+directory sweep until it stops
  // finding our token, so a copy restored during the sweep is not left behind.
  for (let pass = 0; pass < 4; pass += 1) {
    let removed = false
    try {
      const parsed = readLock(file)
      if (parsed !== null && parsed.token === token) {
        unlinkSync(file)
        removed = true
      }
    } catch {
      /* best effort */
    }
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names) {
      if (!name.startsWith(prefix)) continue
      const candidate = join(dir, name)
      let parsed = null
      try {
        parsed = readLock(candidate)
      } catch {
        continue
      }
      if (parsed !== null && parsed.token === token) {
        try {
          unlinkSync(candidate)
          removed = true
        } catch {
          /* another owner may already have removed it */
        }
      }
    }
    if (!removed && pass > 0) break
  }
}

export function releaseStoreLock(lock) {
  if (lock === null || lock === undefined) return
  if (!ownsLock(lock.file, lock.token)) {
    // A stale takeover may have moved this lock aside. Its owner is finished, so
    // leaving a copy behind would make a later restore look like a live writer.
    markLockReleased(lock.file, lock.token)
    removeOwnLockArtifacts(lock.file, lock.token)
    return
  }
  let commit = null
  try {
    commit = acquireCommitGuardSync(lock.file)
  } catch {
    // Do not move a lock without the commit guard. Marking ourselves released
    // and sweeping our token is the fail-closed cleanup.
    markLockReleased(lock.file, lock.token)
    removeOwnLockArtifacts(lock.file, lock.token)
    return
  }
  try {
    if (beforeReleaseRenameHook) beforeReleaseRenameHook(lock.file, lock.token)
    const quarantine = lock.file + '.release.' + randomUUID()
    try {
      renameSync(lock.file, quarantine)
      const parsed = readLock(quarantine)
      if (parsed !== null && parsed.token === lock.token) {
        try {
          unlinkSync(quarantine)
        } catch {
          /* the sweep below removes a copy carrying this token */
        }
      } else {
        // We moved somebody else's lock. Mark ourselves released before putting
        // it back, so a delayed restore of our own token cannot resurrect it.
        markLockReleased(lock.file, lock.token)
        restoreQuarantine(lock.file, quarantine)
      }
    } catch {
      // The path was moved aside by a stale takeover before our rename. Record
      // the release so its restore refuses to link this finished token back.
      markLockReleased(lock.file, lock.token)
    }
    removeOwnLockArtifacts(lock.file, lock.token)
  } finally {
    releaseCommitGuard(commit)
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// loadStore() also migrates legacy assertion ids. That migration is a full
// document write, so it must take the same cross-process lock as mutate();
// otherwise a read path could replace a concurrent PATCH with its stale clone,
// or two exports could mint different ids. Read paths are synchronous, hence
// this blocking variant. A caller already holding the lock (mutate) must not
// acquire it again; loadStore() detects activeLock first.
export function acquireStoreLockSync(file, options = {}) {
  const token = randomUUID()
  const started = Date.now()
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
    ? options.timeoutMs
    : LOCK_TIMEOUT_MS
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }) + '\n')
      } finally {
        closeSync(fd)
      }
      return { file, token }
    } catch (error) {
      if (!error || (error.code !== 'EEXIST' && error.code !== 'EISDIR')) throw error
      const snapshot = lockSnapshot(file)
      if (snapshot.stale && takeOverStaleLock(file, snapshot)) continue
      if (Date.now() - started >= timeoutMs) {
        throw new StoreError('store_busy', 'store 正被另一个进程写入，请稍后重试', 409, { retryAfterMs: LOCK_RETRY_MS })
      }
      sleepSync(LOCK_RETRY_MS)
    }
  }
}


export function setLockLstatForTests(probe) {
  lockLstat = typeof probe === 'function' ? probe : lstatSync
}

export function setLockReadForTests(probe) {
  lockRead = typeof probe === 'function' ? probe : readFileSync
}

export function setLockBeforeTakeoverForTests(hook) {
  beforeTakeoverHook = typeof hook === 'function' ? hook : null
}

export function setLockBeforeReleaseForTests(hook) {
  beforeReleaseRenameHook = typeof hook === 'function' ? hook : null
}

export function setLockAfterRestoreLinkForTests(hook) {
  afterRestoreLinkHook = typeof hook === 'function' ? hook : null
}
