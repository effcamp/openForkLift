// The MCP on the profile's clock (#92). In a container the process runs in UTC, where a Halifax
// evening is already tomorrow: "today" and a start time the user said must be Halifax's, read from
// the zone the phone stamps on the profile (S.tz).
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import http from 'node:http'
import { asTrpc } from './trpc-stub.js'
import { withProfile, zoneOf } from '../src/state.ts'
import { TOOLS } from '../src/tools.ts'
import { logWorkout, _resetWriteWindow } from '../src/write-tools.ts'

const HFX = 'America/Halifax'
const TOKEN = 'ogt_' + 'secret-value'.padEnd(43, 'x')
// 21:05 on Monday 2026-12-14 in Halifax, 01:05 on Tuesday the 15th in UTC.
const EVENING = new Date('2026-12-15T01:05:00Z')
const DOC = over => ({ unit: 'kg', workouts: [], routines: [{ id: 'r1', name: 'Push', ex: [] }], week: { 1: 'r1' }, customEx: [], exWeights: {}, _wid: 'w-abc', _ts: 1, ...over })

let TZ
beforeEach(() => {
  TZ = process.env.TZ
  process.env.TZ = 'UTC'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(EVENING)
  _resetWriteWindow()
})
afterEach(() => {
  vi.useRealTimers()
  if (TZ === undefined) delete process.env.TZ
  else process.env.TZ = TZ
})

const weekPlan = state => withProfile({ state, user: { id: 'u1', name: 'Me' } }, () => TOOLS.find(t => t.name === 'get_week_plan').handler())

describe('get_week_plan', () => {
  test('today is the profile\'s day, not the process\'s', () => {
    const r = weekPlan(DOC({ tz: HFX }))
    expect(r.today).toBe('2026-12-14')
    expect(r.today_routine_name).toBe('Push')
    expect(r.days[0]).toMatchObject({ date: '2026-12-14', weekday: 1 })
  })

  test('a profile without a zone of its own reads a reminder\'s', () => {
    expect(weekPlan(DOC({ reminder: { on: true, time: '08:00', tz: HFX } })).today).toBe('2026-12-14')
  })

  test('a profile without any zone leaves the process\'s', () => {
    expect(weekPlan(DOC()).today).toBe('2026-12-15')
  })
})

test('zoneOf skips what is not a zone', () => {
  expect(zoneOf({ tz: 'Nope/Nowhere', reminder: { tz: HFX } })).toBe(HFX)
  expect(zoneOf({})).toBe(null)
})

// A stand-in for the api's token routes, as in write-tools.test.js: it keeps what it is sent.
function stubApi(doc) {
  const s = { doc: structuredClone(doc), rev: 7 }
  const server = http.createServer(asTrpc(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.url === '/api/token/me') return send(200, { user: { id: 'u1', name: 'Me' }, token: { id: 't1', scopes: null } })
    if (req.url === '/api/token/data' && req.method === 'GET') return send(200, { state: s.doc, rev: s.rev })
    if (req.url === '/api/token/data' && req.method === 'PUT') {
      let raw = ''
      for await (const c of req) raw += c
      s.doc = JSON.parse(raw).state
      s.rev++
      return send(200, { ok: true, rev: s.rev })
    }
    send(404, { error: 'not found' })
  }))
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    s.server = server
    s.env = { FORKLIFT_URL: `http://127.0.0.1:${server.address().port}`, FORKLIFT_TOKEN: TOKEN }
    resolve(s)
  }))
}
const CURLS = { exercises: [{ exercise: 'dumbbell curl', sets: [{ reps: 12, weight: 12 }] }] }

describe('log_workout', () => {
  let api
  afterEach(() => api?.server.close())

  test('an evening session with no date lands on the profile\'s today', async () => {
    api = await stubApi(DOC({ tz: HFX }))
    const r = await logWorkout.handler(CURLS, { env: api.env })
    expect(r.logged).toBe(true)
    expect(r.date).toBe('2026-12-14')
    expect(api.doc.workouts.at(-1).d).toBe('2026-12-14')
  })

  test('"I trained at 18:00" is 18:00 on the profile\'s clock', async () => {
    api = await stubApi(DOC({ tz: HFX }))
    const r = await logWorkout.handler({ ...CURLS, date: '2026-12-14', start: '18:00' }, { env: api.env })
    expect(r.logged).toBe(true)
    // 18:00 AST is 22:00 UTC
    expect(new Date(api.doc.workouts.at(-1).start).toISOString()).toBe('2026-12-14T22:00:00.000Z')
  })
})
