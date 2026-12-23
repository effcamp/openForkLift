// log_workout against the real src/services/api/server.ts in a child process, with a scoped token: what the
// server keeps as records when the MCP writes, read back through the server's own routes.
// Needs api/'s dependencies (`pnpm install` from the repo root). Without them it skips on a laptop and fails in CI,
// so a green run there always means it ran.
import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tokenFor, withSessions, recordsReady, readProfile, putProfile, rpcMutate, rpcQuery } from '../../api/test/helpers.mjs'

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'api')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', 'web-push'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `pnpm install` (repo root) before the MCP tests in CI')

const SECRET = crypto.randomBytes(32).toString('hex')
const UID = 'u_mcp_1'
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`
  return tokenFor(payload)
}
const SESSION = mint(UID)
const at = (d, hh) => new Date(`${d}T${hh}:00`).getTime()
// A document the way a device leaves it: settings, a routine, a workout, the records of edits.
const DOC = {
  unit: 'kg', restSec: 120, effort: 'rir', targetW: 80,
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 100, mode: 'reps' }], _ts: 1000 }],
  week: { 1: ['r1'] },
  workouts: [{ id: 'w-old', d: '2026-10-13', start: at('2026-10-13', '18:00'), end: at('2026-10-13', '19:00'), routineIds: ['r1'], routineId: 'r1', name: 'Push', prs: [], entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }], topW: 100, target: null }] }],
  exWeights: { '0025': { w: 100, d: '2026-10-13' } },
  customEx: [], bodyweight: [{ d: '2026-10-13', w: 80, t: 1000 }],
  deleted: {}, edited: { restSec: 900, effort: 900 },
  _rev: 5, _wid: 'w-seed', _ts: 1000,
}

let child, dataDir, base, TOKEN, log = ''
const owner = () => ({ Cookie: 'gymsid=' + SESSION, 'Sec-Fetch-Site': 'same-origin' })
const stored = async () => readProfile(base, owner())

describe.skipIf(!HAVE_API)('log_workout against the real api', () => {
  let logWorkout, TOOLS, withProfile, createRemoteProfile
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-e2e-'))
    fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 })
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify(withSessions({ users: [{ id: UID, name: 'Matt', created: new Date().toISOString(), admin: true, owner: true }], creds: [], subs: [], invites: [] })))
    // The owner's document from before records: the server imports it on start.
    fs.writeFileSync(path.join(dataDir, `state-${UID}.json`), JSON.stringify(DOC))
    child = spawn(process.execPath, ['server.ts'], {
      cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080' },
    })
    child.stderr.on('data', d => { log += d })
    // The boot line names the port the child bound (src/services/api/test/helpers.mjs boundPort): address and
    // readiness signal at once.
    const port = await new Promise((resolve, reject) => {
      const give = setTimeout(() => reject(new Error('server never announced a port:\n' + log)), 20000)
      child.stdout.on('data', d => {
        log += d
        const m = /gym-api on :(\d+)/.exec(log)
        if (m) { clearTimeout(give); resolve(+m[1]) }
      })
      child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${log}`)) })
    })
    base = `http://127.0.0.1:${port}`
    await recordsReady(base, owner())
    const made = await rpcMutate(base, 'tokens.create', { name: 'mcp', scopes: { workouts: 'apply', plans: 'view', bodyweight: 'view' } }, owner())
    TOKEN = made.body.token
    ;({ logWorkout } = await import('../write-tools.ts'))
    ;({ withProfile } = await import('../state.ts'))
    ;({ TOOLS } = await import('../tools.ts'))
    ;({ createRemoteProfile } = await import('../remote.ts'))
  }, 30000)
  afterAll(() => {
    child?.kill('SIGKILL')
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
  })

  const env = () => ({ FORKLIFT_URL: base, FORKLIFT_TOKEN: TOKEN })
  const CURLS = { exercises: [{ exercise: 'dumbbell curl', sets: [{ reps: 12, weight: 12 }, { reps: 12, weight: 12 }, { reps: 10, weight: 12 }] }] }

  test('stored: the device document as it was, plus one workout, at a new revision', async () => {
    const before = await stored()
    const r = await logWorkout.handler(CURLS, { env: env() })
    expect(r.logged).toBe(true)

    const { S: after, cursor } = await stored()
    expect(cursor).toBeGreaterThan(before.cursor)
    expect(r.revision).toBe(cursor)
    expect(after.workouts.map(w => w.id)).toEqual(['w-old', r.workout_id])
    for (const k of ['unit', 'restSec', 'effort', 'targetW', 'routines', 'week']) expect(after[k]).toEqual(DOC[k])
    expect(after.bodyweight).toEqual(before.S.bodyweight)
    expect(after.bodyweight).toMatchObject(DOC.bodyweight)
    // Only the workout (and the confirmed weight it moved) was written.
    const { body: changed } = await rpcQuery(base, 'sync.pull', { since: before.cursor }, owner())
    expect(changed.records.map(x => x.kind + ':' + x.id).sort()).toEqual([`map_entry:exWeights:0294`, `workout:${r.workout_id}`].sort())
    const w = after.workouts[1]
    expect(w.entries[0]).toMatchObject({ id: '0294', sets: [{ w: 12, r: 12, done: true }, { w: 12, r: 12, done: true }, { w: 12, r: 10, done: true }] })
  })

  test('read back by the read tools through the same server, straight away', async () => {
    const remote = createRemoteProfile({ base, token: TOKEN })
    await remote.refresh()
    const list = withProfile(remote.snapshot(), () => TOOLS.find(t => t.name === 'list_workouts').handler({ limit: 5 }))
    expect(list.workouts).toHaveLength(2)
    expect(JSON.stringify(list)).toContain('Workout')
  })

  test('the same call again stores nothing', async () => {
    const before = (await stored()).cursor
    const r = await logWorkout.handler(CURLS, { env: env() })
    expect(r).toMatchObject({ logged: false, duplicate: true })
    expect((await stored()).cursor).toBe(before)
  })

  test('a phone writing in between: both its change and the workout survive', async () => {
    let pushed = false
    // the phone's write lands after the MCP read the profile and before it writes
    const fetchImpl = async (url, opts) => {
      if (String(url).endsWith('/tokenData.put') && !pushed) {
        pushed = true
        const { S } = await stored()
        await putProfile(base, owner(), { ...S, restSec: 75 })
      }
      return fetch(url, opts)
    }
    const r = await logWorkout.handler({ date: '2026-10-14', exercises: [{ exercise: '0025', sets: [{ reps: 5, weight: 102.5 }] }] }, { env: env(), fetchImpl })
    expect(r.logged).toBe(true)
    const { S: after } = await stored()
    expect(after.restSec).toBe(75)
    const days = after.workouts.map(w => w.d)
    expect(days).toContain('2026-10-14')
    // into the past: a backfill, so the confirmed weight stays where the device left it
    expect(after.exWeights['0025']).toEqual(DOC.exWeights['0025'])
  })
})
