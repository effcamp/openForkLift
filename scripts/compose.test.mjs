import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEnv } from 'node:util'
import { composeEnv, toEnvFile } from './compose.mjs'

const root = '/repo'

const devVars = {
  HOST: '127.0.0.1',
  PORT: '1',
  DATA_DIR: '.data/gym',
  DATABASE_URL: 'postgres://forklift@127.0.0.1:5433/forklift',
  UPLOAD_DIR: '.data/uploads',
  GYM_API__PORT: '3000',
  GYM_API__TRUST_PROXY: '0',
  GYM_WEB__PORT: '8080',
  GYM_WEB__API_TARGET: 'http://localhost:3000',
  ORIGIN: 'http://localhost:8080',
  WEB_PORT: '8081',
  SESSION_DAYS: '30',
}

test('gym: native-only names are dropped, ORIGIN follows WEB_PORT', () => {
  const env = composeEnv('gym', devVars, { root })
  for (const k of ['PORT', 'HOST', 'DATA_DIR', 'DATABASE_URL', 'UPLOAD_DIR', 'API_TARGET', 'TRUST_PROXY']) {
    assert.equal(env[k], undefined, k)
  }
  assert.equal(env.ORIGIN, 'http://localhost:8081')
  assert.equal(env.WEB_PORT, '8081')
  assert.equal(env.SESSION_DAYS, '30')
  assert.equal(env.PUBLISH_HOST, '127.0.0.1')
  assert.equal(env.COMPOSE_PROJECT_NAME, 'forklift_gym')
  assert.equal(env.FORKLIFT_ENV_FILE, '/repo/.data/compose/gym.env')
})

test("a worktree's ports and project name carry through", () => {
  const wt = { ...devVars, COMPOSE_PROJECT_NAME: 'forklift-a', WEB_PORT: '20100' }
  const gym = composeEnv('gym', wt, { root })
  assert.equal(gym.COMPOSE_PROJECT_NAME, 'forklift-a_gym')
  assert.equal(gym.ORIGIN, 'http://localhost:20100')
})

test('PUBLISH_HOST falls back to loopback when HOST is unset', () => {
  const { HOST, ...rest } = devVars
  assert.equal(composeEnv('gym', rest, { root }).PUBLISH_HOST, '127.0.0.1')
  assert.equal(composeEnv('gym', { ...rest, HOST: '0.0.0.0' }, { root }).PUBLISH_HOST, '0.0.0.0')
})

test('toEnvFile round-trips through a dotenv parser, $ and # kept literal', () => {
  const vars = {
    PLAIN: 'http://localhost:8081/x,y+z@a',
    EMPTY: '',
    DOLLAR: '$http_cf_connecting_ip',
    HASH: 'a #b',
    SPACES: 'two words',
    REF: '${NOT_EXPANDED}',
    NUM: 3,
  }
  const text = toEnvFile(vars)
  assert.match(text, /^PLAIN=http:\/\/localhost:8081\/x,y\+z@a$/m)
  assert.match(text, /^DOLLAR='\$http_cf_connecting_ip'$/m)
  assert.ok(text.endsWith('\n'))
  assert.deepEqual({ ...parseEnv(text) }, { ...vars, NUM: '3' })
})

test("toEnvFile refuses values it can't quote", () => {
  assert.throws(() => toEnvFile({ Q: "it's" }), /Q:/)
  assert.throws(() => toEnvFile({ N: 'a\nb' }), /N:/)
})
