// A stand-in for an openGym server (e2e and screenshots): public health and config, pairing, /api/me
// and /api/data with five weeks of push/pull/legs on a cut where every lift slowly slips. Dates are relative
// to today, so the check-in's strength card always has two windows to compare.
import { createServer } from 'node:http'

const port = Number(process.env.MOCK_OPENGYM_PORT ?? 3298)
const iso = (n) => {
  const d = new Date(Date.now() + n * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const at = (n, h) => new Date(`${iso(n)}T${String(h).padStart(2, '0')}:00:00`).getTime()

function state() {
  const workouts = []
  for (let n = -34; n <= 0; n++) {
    const kind = ((n % 3) + 3) % 3
    if (n % 7 === -1 || n % 7 === -4) continue // two rest days a week
    const age = -n
    // a cut that is costing strength: every lift drifts down about 4 % over the five weeks
    const f = 1 - (34 - age) * 0.002
    const kg = (w) => Math.round(w * f * 4) / 4
    const entries =
      kind === 0
        ? [{ id: '0025', sets: [{ w: 40, r: 10, phase: 'warmup', done: true }, { w: kg(82.5), r: 5, done: true }, { w: kg(82.5), r: 5, done: true }, { w: kg(80), r: 4, done: true }] }, { id: 'c-landmine', sets: [{ w: kg(30), r: 8, done: true }, { w: kg(30), r: 8, done: true }] }]
        : kind === 1
          ? [{ id: '0027', sets: [{ w: kg(70), r: 8, done: true }, { w: kg(70), r: 8, done: true }, { w: kg(70), r: 7, done: true }] }, { id: '0652', sets: [{ w: 0, r: 8, done: true }] }]
          : [{ id: '0043', sets: [{ w: kg(100), r: 5, done: true }, { w: kg(100), r: 5, done: true }, { w: kg(100), r: 5, done: true }] }, { id: '0085', sets: [{ w: kg(90), r: 8, done: true }, { w: kg(90), r: 8, done: true }] }]
    workouts.push({ d: iso(n), name: ['Push', 'Pull', 'Legs'][kind], start: at(n, 17), end: at(n, 17) + 62 * 60_000, prs: n === 0 ? ['0043'] : [], entries })
  }
  const bodyweight = []
  for (let n = -34; n <= -1; n += 2) bodyweight.push({ d: iso(n), w: Math.round((68.6 + n * 0.035) * 10) / 10 })
  return {
    unit: 'kg',
    targetW: 65,
    workouts,
    bodyweight,
    customEx: [{ id: 'c-landmine', name: 'Landmine press' }],
    routines: [{ id: 'push', name: 'Push' }, { id: 'pull', name: 'Pull' }, { id: 'legs', name: 'Legs' }],
    week: { 1: 'push', 2: 'pull', 3: 'legs', 4: 'rest', 5: 'push', 6: 'pull', 0: 'legs' },
    dayPlan: {},
  }
}

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
createServer((req, res) => {
  const url = req.url ?? ''
  if (url === '/health') return res.end('ok')
  if (url === '/api/health') return json(res, 200, { ok: true, users: 1, writable: true })
  if (url === '/api/config') return json(res, 200, { invite_only: true })
  if (url === '/api/pair/redeem' && req.method === 'POST') {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const code = (() => { try { return JSON.parse(raw).code } catch { return '' } })()
      if (String(code).toUpperCase() !== 'GYM12345') return json(res, 400, { error: 'invalid code' })
      json(res, 200, { token: 'mock-token', user: { name: 'Mara' } })
    })
    return
  }
  if (!String(req.headers.authorization ?? '').includes('mock-token')) return json(res, 401, { error: 'signed out' })
  if (url === '/api/me') return json(res, 200, { user: { name: 'Mara' } })
  if (url === '/api/data') return json(res, 200, { state: state(), rev: 1 })
  json(res, 404, { error: 'not found' })
}).listen(port, () => console.log(`mock openGym on ${port}`))
