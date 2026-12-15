import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as e from '../index.ts'
import { foodRules, foodShape } from '../food.ts'

const problems = (read: () => unknown): string => {
  try {
    read()
  } catch (err) {
    if (err instanceof e.ConfigError) return err.message
    throw err
  }
  return ''
}
const one = (schema: e.Shape[string], value?: string) => e.loadConfig('x', { V: schema }, { V: value }).V
const refused = (schema: e.Shape[string], value?: string) => problems(() => one(schema, value))

void test('on and off, in the words people use', () => {
  for (const v of ['1', 'true', 'YES', ' on ']) assert.equal(one(e.onOff(), v), true, v)
  for (const v of ['0', 'false', 'No', 'off']) assert.equal(one(e.onOff(), v), false, v)
  assert.match(refused(e.onOff(), 'ture'), /V {2}"ture" is not on or off/)
})

void test('numbers', () => {
  assert.equal(one(e.whole({ min: 1 }), '90'), 90)
  assert.equal(one(e.number(), '0.5'), 0.5)
  for (const v of ['ninety', '0', '1.5', '-5', 'Infinity'])
    assert.match(refused(e.whole({ min: 1 }), v), /whole number of at least 1/, v)
  assert.equal(one(e.port(), '0'), 0)
  assert.match(refused(e.port(), '70000'), /from 0 to 65535/)
})

void test('addresses', () => {
  assert.equal(one(e.httpOrigin(), 'https://Gym.example.com/'), 'https://gym.example.com')
  assert.equal(one(e.httpOrigin(), 'https://gym.example.com:443'), 'https://gym.example.com')
  assert.equal(one(e.httpOrigin(), 'http://localhost:8080'), 'http://localhost:8080')
  for (const v of ['gym.example.com', 'localhost:8080', 'https://gym.example.com/app', 'ftp://gym.example.com'])
    assert.match(refused(e.httpOrigin(), v), /is not an address/, v)
  assert.equal(one(e.httpUrl(), 'http://api:3000/v1/'), 'http://api:3000/v1')
  assert.equal(one(e.basePath(), '/gym/'), '/gym')
  assert.equal(one(e.basePath(), '/'), '')
  assert.match(refused(e.basePath(), 'gym'), /starts with a slash/)
  // Characters a URL would want escaped are kept: the driver takes them.
  assert.equal(one(e.postgresUrl(), 'postgres://u:p#w@db/x'), 'postgres://u:p#w@db/x')
})

void test('blank is unset: compose passes NAME= for a setting left empty', () => {
  assert.equal(one(e.whole().default(7), ''), 7)
  assert.equal(one(e.whole().default(7), '  '), 7)
  assert.equal(one(e.text().optional(), ''), undefined)
  assert.match(refused(e.postgresUrl().describe('the database'), ''), /V {2}is required: the database/)
})

void test('every problem is in one message', () => {
  const shape = { A: e.onOff(), B: e.whole(), LONGER: e.text(), FINE: e.text().default('x') }
  const said = problems(() => e.loadConfig('svc', shape, { A: 'maybe', B: 'many' }))
  assert.match(
    said,
    /^svc: cannot start, 3 settings to fix:\n {2}A {7}"maybe" .*\n {2}B {7}"many" .*\n {2}LONGER {2}is required\n/
  )
})

void test('a secret is never in the message', () => {
  const shape = { API_KEY: e.whole(), DATABASE_URL: e.postgresUrl(), PLACE: e.httpOrigin() }
  const env = { API_KEY: 'hunter2', DATABASE_URL: 'postgress//me:hunter2', PLACE: 'me:hunter2@example.com' }
  const said = problems(() => e.loadConfig('svc', shape, env))
  assert.match(said, /3 settings/)
  assert.doesNotMatch(said, /hunter2/)
})

void test('while a check is new, only the strict ones stop the start', () => {
  const shape = { PORT: e.port(), DAYS: e.whole().default(90), LIMIT: e.whole().default(5), DB: e.text() }
  const warned: string[] = []
  const load = (env: e.Env) =>
    e.loadConfig('svc', shape, env, {
      warnOnly: { strict: ['PORT'], was: { LIMIT: () => 0 } },
      warn: m => warned.push(m)
    })
  const got = load({ PORT: '1', DAYS: 'x', LIMIT: 'y', DB: 'd' })
  // The default, or what the code made of it before.
  assert.deepEqual(got, { PORT: 1, DAYS: 90, LIMIT: 0, DB: 'd' })
  assert.equal(warned.length, 1)
  assert.match(warned[0] ?? '', /DAYS[^]*LIMIT/)
  // Once something does stop it, the rest is in the same message. A missing one always stops it.
  assert.match(
    problems(() => load({ PORT: 'x', DAYS: 'x', DB: 'd' })),
    /PORT[^]*DAYS/
  )
  assert.match(
    problems(() => load({ PORT: '1' })),
    /DB {2}is required/
  )
})

void test('food: a source that is on needs its key', () => {
  const load = (env: e.Env) => problems(() => e.loadConfig('food', foodShape, env, { rules: foodRules }))
  assert.equal(load({}), '')
  assert.equal(load({ USDA_ENABLED: '1', USDA_API_KEY: 'k' }), '')
  assert.match(load({ USDA_ENABLED: '1' }), /USDA_API_KEY {2}is missing/)
  assert.match(load({ COMMERCIAL_BARCODE_PROVIDER: 'x' }), /COMMERCIAL_BARCODE_API_KEY {2}is missing/)
})
