// The health tools against the real src/services/api/server.ts: records sent the way the phone sends them,
// read back through an MCP client with a scoped token. All of it is made up.
import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CONTRACT } from '../../../packages/contract/breaking.ts'
import { boundPort, tokenFor, withSessions, recordsReady, rpcMutate } from '../../api/test/helpers.mjs'
import { addDays } from '@forklift/core/time'
import { MAX_CHARS } from '../health-tools.ts'

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'api')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', 'web-push'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `pnpm install` (repo root) before the MCP tests in CI')

const A = 'u_health'
const WATCH = 'com.example.watch'
const HEALTH_TOOLS = ['get_health_day', 'get_health_days', 'get_health_overview', 'get_health_records', 'get_health_samples']
const phone = { Authorization: `Bearer ${tokenFor(`${A}:${Date.now() + 86400000}:0`)}` }

// Local times in Halifax (-3 in summer).
const at = (month, day, h, m = 0) => Date.UTC(2026, month - 1, day, h + 3, m)
let n = 0
const rec = (type, start, end, data) => ({ id: `r${++n}`, type, origin: WATCH, start, end, zoneOffset: -10800, modified: start, data })
const RECORDS = [
  rec('SleepSession', at(6, 3, 23, 30), at(6, 4, 7), { stages: [{ start: at(6, 3, 23, 30), end: at(6, 4, 6), stage: 4 }, { start: at(6, 4, 6), end: at(6, 4, 7), stage: 5 }] }),
  ...Array.from({ length: 8 }, (_, h) => rec('HeartRate', at(6, 4, h), at(6, 4, h, 59), { samples: Array.from({ length: 360 }, (_, i) => [at(6, 4, h) + i * 10000, 50 + (i % 10)]) })),
  // From May on, a day without any now and then.
  ...Array.from({ length: 80 }, (_, i) => i).filter(i => i % 9).map(i => rec('RestingHeartRate', at(5, 1 + i, 8), null, { bpm: 55 + (i % 5) })),
  rec('Vo2Max', at(6, 7, 8), null, { mlPerMinutePerKg: 44, note: 'made up '.repeat(20000) }),
  // A record long enough that a page of them does not fit.
  ...Array.from({ length: 30 }, (_, i) => rec('ExerciseSession', at(6, 5, 1) + i * 600000, at(6, 5, 1) + i * 600000 + 300000, { exerciseType: 56, notes: 'made up '.repeat(200) })),
  rec('MenstruationPeriod', at(6, 4, 0), at(6, 6, 0), {})
]

let child, dataDir, base, mcp, mcpUrl, log = ''
const clients = []
async function connect(scopes) {
  const made = await rpcMutate(base, 'tokens.create', { name: 'test', scopes }, { ...phone, 'Sec-Fetch-Site': 'same-origin' })
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: 'Bearer ' + made.body.token } } }))
  clients.push(client)
  return client
}
const call = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args })
  const text = r.content[0].text
  expect(text.length).toBeLessThan(MAX_CHARS * 1.3)
  return r.isError ? { error: text } : JSON.parse(text)
}
const toolNames = async c => (await c.listTools()).tools.map(t => t.name).filter(x => x.includes('health')).toSorted()

describe.skipIf(!HAVE_API)('the health tools', () => {
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-health-'))
    fs.writeFileSync(path.join(dataDir, 'secret'), crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: [{ id: A, name: 'Ana', created: new Date().toISOString(), admin: true, owner: true }], creds: [], subs: [] })))
    fs.writeFileSync(path.join(dataDir, `state-${A}.json`), JSON.stringify({ unit: 'kg', tz: 'America/Halifax', workouts: [], routines: [] }))
    child = spawn(process.execPath, ['server.ts'], {
      cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', MCP: 'on' }
    })
    child.stdout.on('data', d => { log += d })
    child.stderr.on('data', d => { log += d })
    base = `http://127.0.0.1:${await boundPort(child, () => log)}`
    await recordsReady(base, phone)
    const sent = await rpcMutate(base, `health.upload?contract=${CONTRACT}`, { source: 'phone-one', stream: 'All', from: null, to: 'c1', records: RECORDS, deleted: [] }, phone)
    if (sent.body.applied !== true) throw new Error(JSON.stringify(sent.body))
    const { createMcpHandler } = await import('../http.ts')
    const handle = createMcpHandler({ apiUrl: base, allowedOrigins: [] })
    mcp = http.createServer((req, res) => { void handle(req, res) })
    await new Promise(r => mcp.listen(0, '127.0.0.1', r))
    mcpUrl = `http://127.0.0.1:${mcp.address().port}/mcp`
  }, 60000)
  afterAll(async () => {
    for (const c of clients) await c.close()
    child?.kill('SIGKILL')
    mcp?.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  test('a token without health data has none of the tools, and calling one is refused', async () => {
    const c = await connect({ workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', nutrition: 'apply', reports: 'apply' })
    expect(await toolNames(c)).toEqual([])
    for (const name of HEALTH_TOOLS) {
      const r = await c.callTool({ name, arguments: { type: 'HeartRate', from: '2026-06-04', date: '2026-06-04' } }).catch(e => ({ isError: true, content: [{ text: String(e) }] }))
      expect(r.isError, name).toBe(true)
      expect(JSON.stringify(r)).not.toMatch(/com\.example|bpm/)
    }
  })

  test('health data and cycle tracking are apart', async () => {
    const health = await connect({ health: 'view' })
    expect(await toolNames(health)).toEqual(HEALTH_TOOLS)
    const all = await call(health, 'get_health_overview')
    expect(all.types.map(t => t.type)).not.toContain('MenstruationPeriod')
    expect(all.not_allowed_to_see).toEqual(['cycle tracking'])
    expect((await call(health, 'get_health_records', { type: 'MenstruationPeriod', from: '2026-06-01' })).error).toMatch(/may not see that.*Cycle tracking/)

    const cycle = await connect({ cycle: 'view' })
    expect(await toolNames(cycle)).toEqual(['get_health_overview', 'get_health_records'])
    expect((await call(cycle, 'get_health_overview')).types.map(t => t.type)).toEqual(['MenstruationPeriod'])
    expect((await call(cycle, 'get_health_records', { type: 'MenstruationPeriod', from: '2026-06-01' })).records).toHaveLength(1)
    expect((await call(cycle, 'get_health_records', { type: 'HeartRate', from: '2026-06-01' })).error).toMatch(/may not see that/)
  })

  test('what is there, the days from May on, and last night’s heart rate', async () => {
    const c = await connect({ health: 'view' })
    const resting = (await call(c, 'get_health_overview')).types.find(t => t.type === 'RestingHeartRate')
    expect(resting).toMatchObject({ unit: 'bpm', records: 71, first: '2026-05-02', last: '2026-07-19', days: 71, missing_days: 8, apps: [`${WATCH}: 71 records on 71 days`] })

    const days = await call(c, 'get_health_days', { from: '2026-05-01', to: '2026-07-19' })
    expect(days.columns).toBe('day,asleepMinutes,sleepStart,sleepEnd,deepMinutes,remMinutes,restingHeartRateBpm,nightHeartRateBpm,heartRateAverageBpm,workouts')
    expect(days.rows).toHaveLength(80)
    expect(days.rows[0], 'nothing measured is empty, not 0').toBe('2026-05-01,,,,,,,,,')
    expect(days.rows.find(r => r.startsWith('2026-06-04'))).toBe('2026-06-04,450,23:30,07:00,60,0,59,54.5,54.5,')
    expect(days.sources).toMatchObject({ sleep: WATCH, restingHeartRateBpm: WATCH })
    expect(days.nothing_measured).toContain('steps')
    expect(days.cut).toBeUndefined()

    const one = await call(c, 'get_health_day', { date: '2026-06-04' })
    expect(one).toMatchObject({ day: '2026-06-04', asleepMinutes: 450, nightHeartRateBpm: 54.5, sleep: [{ stages: ['23:30-06:00 light', '06:00-07:00 deep'] }] })
    expect(one.heart_rate[0]).toBe('0,54.5,50,59,360')

    const night = { from: '2026-06-03T23:00', to: '2026-06-04T07:00' }
    const beats = await call(c, 'get_health_samples', { ...night, bucket_minutes: 60 })
    expect(beats).toMatchObject({ type: 'HeartRate', unit: 'bpm', app: WATCH, columns: 'start,average,min,max,readings' })
    expect(beats.rows).toHaveLength(7)
    expect(beats.rows[0]).toBe('2026-06-04T00:00-03:00,54.5,50,59,360')
  })

  test('every reading of a night comes in parts that go on where the last stopped', async () => {
    const c = await connect({ health: 'view' })
    const rows = []
    let from = '2026-06-03T23:00', parts = 0
    while (from) {
      const a = await call(c, 'get_health_samples', { from, to: '2026-06-04T07:00', bucket_minutes: 0 })
      rows.push(...a.rows)
      from = /from: "([^"]+)"/.exec(a.cut ?? '')?.[1]
      expect(++parts).toBeLessThan(20)
    }
    expect(parts).toBeGreaterThan(1)
    expect(rows).toHaveLength(7 * 360)
    expect(new Set(rows).size).toBe(rows.length)
  })

  test('records too long for one answer are cut, and the cursor gives the rest once', async () => {
    const c = await connect({ health: 'view' })
    const starts = []
    const page = cursor => call(c, 'get_health_records', { type: 'ExerciseSession', from: '2026-06-05', to: '2026-06-05', limit: 100, ...(cursor ? { cursor } : {}) })
    const first = await page()
    expect(first.cut).toMatch(/There are more/)
    for (let a = first; ; a = await page(a.next_cursor)) {
      starts.push(...a.records.map(r => r.start))
      if (!a.next_cursor) break
    }
    expect(starts).toHaveLength(30)
    expect(new Set(starts).size).toBe(30)
    expect((await call(c, 'get_health_records', { type: 'Vo2Max', from: '2026-06-07' })).records[0].note).toMatch(/cut, 160000 characters/)
    const night = await call(c, 'get_health_records', { type: 'SleepSession', from: '2026-06-03' })
    expect(night.records[0]).toMatchObject({ start: '2026-06-03T23:30:00-03:00', app: WATCH, stages: [{ at: '23:30-06:00 light' }, { at: '06:00-07:00 deep' }].map(s => s.at) })
  })

  test('a question that makes no sense says what is wrong', async () => {
    const c = await connect({ health: 'view' })
    expect((await call(c, 'get_health_records', { type: 'Nope', from: '2026-06-01' })).error).toMatch(/no health record type "Nope"/)
    expect((await call(c, 'get_health_samples', { from: 'last night' })).error).toMatch(/YYYY-MM-DD/)
    expect((await call(c, 'get_health_days', { from: '2026-07-01', to: addDays('2026-07-01', -1) })).error).toBeTruthy()
    expect(log).not.toMatch(/made up made up/)
  })
})
