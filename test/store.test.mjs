import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'hrv-store-'))
process.env.DSH_HOME = join(root, 'dsh')
process.env.DSH_HTTP_VISUAL_DIR = join(root, 'data')
mkdirSync(process.env.DSH_HTTP_VISUAL_DIR, { recursive: true })

const store = await import('../src/host/store.js')
const service = await import('../src/host/service.js')

test('empty store starts at revision 0 with current schema', () => {
  store.resetStoreForTests()
  const current = store.loadStore()
  assert.equal(current.schemaVersion, store.SCHEMA_VERSION)
  assert.equal(current.revision, 0)
  assert.deepEqual(current.projects, [])
  assert.equal(store.storeStats().projects, 0)
})

test('project and request CRUD enforce duplicate names and revision conflicts', async () => {
  const projectDir = join(root, 'proj-a')
  mkdirSync(projectDir, { recursive: true })
  const ensured = await service.ensureProjectByCwd(projectDir)
  assert.equal(ensured.created, true)
  assert.equal(ensured.project.name, 'proj-a')

  const created = await service.createRequest({
    projectRef: ensured.project.id,
    input: {
      name: '获取用户',
      method: 'GET',
      url: 'https://example.com/users/{{id}}',
      purpose: '查询用户详情',
      expectation: '200 且返回 id',
      variables: [{ key: 'id', value: '1' }],
    },
  })
  assert.equal(created.request.name, '获取用户')
  assert.equal(created.request.method, 'GET')

  await assert.rejects(
    () => service.createRequest({ projectRef: ensured.project.id, input: { name: '获取用户', url: 'https://example.com/other' } }),
    (error) => {
      assert.equal(error.code, 'duplicate_name')
      assert.equal(error.status, 409)
      assert.equal(error.details.id, created.request.id)
      return true
    },
  )

  await assert.rejects(
    () => service.updateRequest(created.request.id, { baseRev: 999, url: 'https://example.com/v2' }),
    (error) => {
      assert.equal(error.code, 'conflict')
      assert.equal(error.status, 409)
      return true
    },
  )

  const updated = await service.updateRequest(created.request.id, { baseRev: created.request.rev, url: 'https://example.com/v2' })
  assert.equal(updated.request.rev, created.request.rev + 1)
  assert.equal(updated.request.url, 'https://example.com/v2')
})

test('public projections mask secrets but raw storage keeps them', async () => {
  const current = store.loadStore()
  const project = current.projects[0]
  const created = await service.createRequest({
    projectRef: project.id,
    input: {
      name: '带密钥',
      url: 'https://example.com/secure',
      headers: [{ key: 'Authorization', value: 'Bearer abc123' }],
      auth: { type: 'bearer', token: 'tok-123456' },
      variables: [{ key: 'apiKey', value: 'secret-value', secret: true }],
    },
  })
  assert.equal(created.request.auth.token, '***')
  const secretVariable = created.request.variables.find((item) => item.key === 'apiKey')
  assert.equal(secretVariable.value, '')
  assert.equal(secretVariable.masked, true)
  const authHeader = created.request.headers.find((item) => item.key.toLowerCase() === 'authorization')
  assert.equal(authHeader.value, '***')

  const raw = store.loadStore({ reload: true })
  const stored = raw.requests.find((item) => item.id === created.request.id)
  assert.equal(stored.auth.token, 'tok-123456')
  assert.equal(stored.variables.find((item) => item.key === 'apiKey').value, 'secret-value')
})

test('history is pruned to 200 entries per store', async () => {
  const current = store.loadStore()
  const project = current.projects[0]
  let firstId = ''
  await store.mutate((draft) => {
    for (let index = 0; index < 205; index += 1) {
      const entry = store.appendHistory(draft, {
        projectId: project.id,
        method: 'GET',
        url: 'https://example.com/' + index,
        status: 200,
        ok: true,
        createdAt: new Date(1700000000000 + index * 1000).toISOString(),
      })
      if (index === 0) firstId = entry.id
    }
  })
  const reloaded = store.loadStore({ reload: true })
  assert.equal(reloaded.history.length, 200)
  assert.equal(reloaded.history.some((entry) => entry.id === firstId), false)
})

test('legacy v1 store migrates into an unpinned project with backup', () => {
  const legacyRoot = mkdtempSync(join(tmpdir(), 'hrv-legacy-'))
  process.env.DSH_HOME = join(legacyRoot, 'dsh')
  process.env.DSH_HTTP_VISUAL_DIR = join(legacyRoot, 'data')
  const legacyDir = join(legacyRoot, 'dsh', 'postman-desktop')
  mkdirSync(legacyDir, { recursive: true })
  const legacyFile = join(legacyDir, 'store.json')
  writeFileSync(legacyFile, JSON.stringify({
    version: 1,
    collections: [{
      name: '旧集合',
      requests: [{ name: '旧请求', method: 'POST', url: 'https://legacy.example/api', body: { type: 'json', raw: '{"a":1}' } }],
    }],
    environments: [{ name: 'Dev', variables: [{ key: 'host', value: 'legacy.example' }] }],
    history: [{ method: 'GET', url: 'https://legacy.example/ping', status: 200, ok: true, at: '2025-01-01T00:00:00.000Z' }],
  }), 'utf8')

  store.resetStoreForTests()
  const migrated = store.loadStore()
  assert.equal(migrated.schemaVersion, store.SCHEMA_VERSION)
  assert.equal(migrated.projects.length, 1)
  assert.equal(migrated.projects[0].name, '发包台导入')
  assert.equal(migrated.collections.length, 1)
  assert.equal(migrated.requests.length, 1)
  assert.equal(migrated.requests[0].collectionId, migrated.collections[0].id)
  assert.equal(migrated.environments.length, 1)
  assert.equal(migrated.environments[0].projectId, null)
  assert.equal(migrated.history.length, 1)
  assert.equal(migrated.history[0].source, 'panel')
  assert.equal(existsSync(store.storeFile() + '.v1.bak'), true)

  const second = store.migrateLegacy(legacyFile)
  assert.equal(second.migrated, true)
  assert.equal(second.store.requests.length, 1)
  assert.equal(second.store.projects.length, 1)
})
