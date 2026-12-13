import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEnv } from 'node:util'
import { composeEnv, toEnvFile } from './compose.mjs'

const root = '/repo'

const devVars = {
  HOST: '127.0.0.1',
  PORT: '1',
  DATA_DIR: '.data/gym',
  DATABASE_URL: 'pglite:.data/nutrition',
  UPLOAD_DIR: '.data/uploads',
  GYM_API__PORT: '3000',
  GYM_API__TRUST_PROXY: '0',
  GYM_WEB__PORT: '8080',
  GYM_WEB__API_TARGET: 'http://localhost:3000',
  NUTRITION__PORT: '3001',
  NUTRITION__TRUST_PROXY: 'false',
  ORIGIN: 'http://localhost:8080',
  APP_URL: 'http://localhost:3001',
  WEB_PORT: '8081',
  APP_PORT: '3002',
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

test('nutrition: APP_URL follows APP_PORT, scoped TRUST_PROXY is kept, a dev password is set', () => {
  const env = composeEnv('nutrition', devVars, { root })
  assert.equal(env.APP_URL, 'http://localhost:3002')
  assert.equal(env.PORT, undefined)
  assert.equal(env.TRUST_PROXY, 'false')
  assert.equal(env.POSTGRES_PASSWORD, 'forklift-dev')
  assert.equal(env.COMPOSE_PROJECT_NAME, 'forklift_nutrition')
  assert.equal(composeEnv('nutrition', { ...devVars, POSTGRES_PASSWORD: 'mine' }, { root }).POSTGRES_PASSWORD, 'mine')
})

test("a worktree's ports and project name carry through", () => {
  const wt = { ...devVars, COMPOSE_PROJECT_NAME: 'forklift-a', WEB_PORT: '20100', APP_PORT: '20101' }
  const gym = composeEnv('gym', wt, { root })
  assert.equal(gym.COMPOSE_PROJECT_NAME, 'forklift-a_gym')
  assert.equal(gym.ORIGIN, 'http://localhost:20100')
  const nut = composeEnv('nutrition', wt, { root })
  assert.equal(nut.COMPOSE_PROJECT_NAME, 'forklift-a_nutrition')
  assert.equal(nut.APP_URL, 'http://localhost:20101')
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
