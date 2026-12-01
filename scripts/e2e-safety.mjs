import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const E2E_WORK_MARKER = '.dsh-http-request-visual-e2e-work'

export class E2EWorkError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'E2EWorkError'
    this.code = code
  }
}

function samePath(left, right) {
  return path.resolve(left) === path.resolve(right)
}

export function isMarkedWorkDir(work) {
  try {
    const target = path.resolve(work)
    return fs.statSync(target).isDirectory() && fs.existsSync(path.join(target, E2E_WORK_MARKER))
  } catch {
    return false
  }
}

/**
 * Refuse to use a work directory that may contain caller data.
 *
 * A directory is disposable only when it is absent, empty, or already carries
 * this runner's marker. Root, the user's home directory and the repository
 * itself are always refused, before anything is removed.
 */
export function assertSafeWorkDir(work, options = {}) {
  const target = path.resolve(work)
  const repo = options.repo ? path.resolve(options.repo) : ''
  const root = path.parse(target).root
  if (target === root) throw new E2EWorkError('unsafe_work_dir', 'refusing to use a filesystem root as E2E work: ' + target)
  if (samePath(target, os.homedir())) throw new E2EWorkError('unsafe_work_dir', 'refusing to use the home directory as E2E work: ' + target)
  if (repo !== '' && samePath(target, repo)) throw new E2EWorkError('unsafe_work_dir', 'refusing to use the repository as E2E work: ' + target)

  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) throw new E2EWorkError('unsafe_work_dir', 'E2E work is not a directory: ' + target)
    const entries = fs.readdirSync(target)
    if (entries.length > 0 && !isMarkedWorkDir(target)) {
      throw new E2EWorkError('unsafe_work_dir', 'refusing to clean a non-empty directory without the E2E marker: ' + target)
    }
  } else {
    fs.mkdirSync(target, { recursive: true })
  }

  if (!isMarkedWorkDir(target)) {
    fs.writeFileSync(path.join(target, E2E_WORK_MARKER), JSON.stringify({
      tool: 'dsh-http-request-visual-e2e',
      createdAt: new Date().toISOString(),
    }, null, 2) + '\n')
  }
  return target
}

export function assertInsideWork(work, target) {
  const base = path.resolve(work)
  const candidate = path.resolve(target)
  const relative = path.relative(base, candidate)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new E2EWorkError('outside_work', 'refusing to remove a path outside E2E work: ' + candidate)
  }
  return candidate
}
