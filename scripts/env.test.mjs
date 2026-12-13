import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expand, forScope, hasCredentials, loadLayers, looksSecret, scopeOf } from './env.mjs'

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'forklift-env-'))
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
  return dir
}

test('.env.local overrides .env, the shell overrides both', () => {
  const root = fixture({ '.env': 'A=env\nB=env\nC=env\n', '.env.local': 'B=local\nC=local\n' })
  const { vars } = loadLayers({ root, main: null, shell: { C: 'shell' } })
  assert.equal(vars.A, 'env')
  assert.equal(vars.B, 'local')
  assert.equal(vars.C, 'shell')
})

test('a missing .env.local is fine', () => {
  const root = fixture({ '.env': 'A=1\n' })
  const { vars, files } = loadLayers({ root, main: null, shell: {} })
  assert.equal(vars.A, '1')
  assert.equal(files.length, 1)
})

test("a worktree reads the main checkout's .env.local below its own", () => {
  const main = fixture({ '.env.local': 'SECRET=from-main\nPORT=1\n' })
  const root = fixture({ '.env': 'PORT=0\nSECRET=\n', '.env.local': 'PORT=2\n' })
  const { vars, files } = loadLayers({ root, main, shell: {} })
  assert.equal(vars.SECRET, 'from-main')
  assert.equal(vars.PORT, '2')
  assert.deepEqual(files, [join(root, '.env'), join(main, '.env.local'), join(root, '.env.local')])
})

test('${} references expand after the layers are merged', () => {
  const root = fixture({
    '.env': 'P=3000\nURL=http://localhost:${P}\nX=${MISSING:-dflt}\nY=${MISSING}\nZ=$literal\n',
    '.env.local': 'P=4000\n'
  })
  const { vars } = loadLayers({ root, main: null, shell: {} })
  assert.equal(vars.URL, 'http://localhost:4000')
  assert.equal(vars.X, 'dflt')
  assert.equal(vars.Y, '')
  assert.equal(vars.Z, '$literal')
})

test('expand follows chains and stops on cycles', () => {
  assert.equal(expand({ A: '${B}', B: '${C}', C: 'c' }).A, 'c')
  assert.doesNotThrow(() => expand({ A: '${B}', B: '${A}' }))
})

test('scoped names reach their service as the plain name and win over it', () => {
  const vars = { PORT: '1', GYM_API__PORT: '3000', NUTRITION__PORT: '3001', SHARED: 's' }
  const gym = forScope(vars, scopeOf('gym-api'))
  assert.equal(gym.PORT, '3000')
  assert.equal(gym.SHARED, 's')
  assert.equal(forScope(vars, scopeOf('nutrition')).PORT, '3001')
  assert.equal(forScope(vars, null).PORT, '1')
})

test('path variables become absolute against the repo root, keeping pglite:', () => {
  const env = forScope(
    { DATA_DIR: '.data/gym', DB: 'pglite:.data/db', MEM: 'pglite:memory://', ABS: '/srv/x', PG: 'postgres://h/db' },
    null,
    { root: '/repo', paths: ['DATA_DIR', 'DB', 'MEM', 'ABS', 'UNSET'] }
  )
  assert.equal(env.DATA_DIR, '/repo/.data/gym')
  assert.equal(env.DB, 'pglite:/repo/.data/db')
  assert.equal(env.MEM, 'pglite:memory://')
  assert.equal(env.ABS, '/srv/x')
})

test('the committed .env holds no secret values', async () => {
  const { readFileSync } = await import('node:fs')
  const { parseEnv } = await import('node:util')
  const env = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'))
  for (const [k, v] of Object.entries(env)) {
    if (looksSecret(k)) assert.equal(v, '', `${k} must be empty in .env`)
    assert.ok(!hasCredentials(v), `${k} carries credentials`)
  }
})

test('secret detection', () => {
  for (const n of ['OIDC_CLIENT_SECRET', 'POSTGRES_PASSWORD', 'USDA_API_KEY', 'GH_TOKEN']) assert.ok(looksSecret(n), n)
  for (const n of ['PASSWORD_LOGIN', 'TOKEN_READS_PER_MIN', 'API_TOKENS']) assert.ok(!looksSecret(n), n)
  assert.ok(hasCredentials('postgres://u:p@localhost/db'))
  assert.ok(!hasCredentials('postgres://localhost/db'))
  assert.ok(!hasCredentials('pglite:.data/x'))
})
