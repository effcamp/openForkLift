// @vitest-environment happy-dom
/* Makes the saves beside this file: what a release of the app left on a phone, written by that release's own code.
   They are made once and never again, so this is not one of the tests. To add a release, unpack it with its packages
   installed, and put in its src/apps/client this file as store/make-old-saves.test.jsx (before v0.65.1 also
   store/simulator/world.js and test/utils/phone-files.ts, from v0.65.1). Then, in there:
     VITE_RELEASE=v0.65.1 VITE_OUT=<here> pnpm exec vitest run store/make-old-saves.test.jsx */
import { writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const sim = vi.hoisted(() => ({}))
vi.mock('../lib/api.ts', async original => {
  const { request } = sim
  const { trpcOverRest } = await import('../test/utils/trpc.ts')
  const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) })
  return { ...(await original()), api: request, trpcFetch: trpcOverRest(request), setRemoteAuth: () => {}, deviceSignIn: () => post('/api/login/device', {}) }
})
vi.mock('@capacitor/filesystem', () => ({ Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' }, Encoding: { UTF8: 'utf8' }, Filesystem: sim.Filesystem }))
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: sim.SecureStorage }))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'denied' }), schedule: async () => {} } }))
vi.mock('@capacitor/app', () => ({ App: { addListener: async () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: name => (name === 'SaveFile' ? sim.SaveFile : {}) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast() {}, stopRest() {}, abandonWork() {} }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: async () => true }))

import { BASE, Filesystem, SaveFile, SecureStorage, createWorld, installWorld, request } from './simulator/world.js'

Object.assign(sim, { request, Filesystem, SaveFile, SecureStorage })
vi.setConfig({ testTimeout: 200_000 })
vi.stubEnv('VITE_MOBILE', '1')
const world = installWorld()

const HOUR = 3_600_000
const set = (w, r, done = true) => ({ w, r, done })
const workout = (id, d, w) => ({ id, d, start: 1, end: 2, entries: [{ id: 'bench', sets: [set(w, 5)] }], note: 'made ' + id })
const PROFILE = {
  unit: 'kg', restSec: 90, exNotes: { bench: 'elbows in' },
  workouts: [workout('w1', '2026-11-20', 60), workout('w2', '2026-11-22', 62.5), workout('w3', '2026-11-24', 65)],
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: 'bench', sets: 3, reps: 5, weight: 65 }] }, { id: 'r2', name: 'Pull', ex: [{ id: 'row', sets: 3, reps: 8, weight: 50 }] }],
  bodyweight: [{ d: '2026-11-20', w: 80 }],
  customEx: [{ id: 'cx1', name: 'Sled push', group: 'Legs' }],
}

/** Plays it all, up to the running workout's last set, which the app is stopped at (`stopAt`: at which write). */
async function play(stopAt = null) {
  world.fresh()
  const w = createWorld()
  w.server.writeProfile(PROFILE, w.clock - HOUR)
  const d = w.device('phone', { phone: true })
  const p = w.boot(d)
  const inside = run => w.inside(p, run)
  // The clock of this world moves only when it is told to.
  async function go(run) {
    const at = { done: false }
    void inside(run).finally(() => { at.done = true })
    for (let i = 0; i < 50 && !at.done; i++) { await w.idle(); await w.pass(100) }
    expect(at.done).toBe(true)
  }
  vi.resetModules()
  const { useStore: store } = await inside(() => import('./useStore.ts'))
  await go(() => store.getState().boot())
  const update = async f => { inside(() => store.getState().update(f)); await w.idle(); await w.pass(5000) }
  await go(() => store.getState().connectToServer(BASE, 'password', async () => true))
  await w.pass(5000)
  await update(S => { S.workouts.push(workout('sent', '2026-11-28', 67.5)) })
  const before = w.server.snapshot()

  d.link = 'deaf' // it gets there, and the answer is lost
  await update(S => {
    S.workouts[0].note = 'corrected'
    S.workouts = S.workouts.filter(x => x.id !== 'w2')
    S.restSec = 75
  })
  const server = w.server.snapshot()
  expect(server.recs.find(r => r.id === 'w2').deleted).toBe(true)

  d.link = 'down'
  await update(S => {
    S.workouts.push(workout('waiting', '2026-12-01', 70))
    S.workouts[0].note = 'corrected twice'
    S.routines[1].name = 'Pull B'
    S.bodyweight.push({ d: '2026-12-01', w: 79.5 })
    S.exNotes = { ...S.exNotes, row: 'slowly' }
  })
  await update(S => { S.active = { id: 'running', name: 'Push', d: '2026-12-01', start: Date.now(), cur: 0, entries: [{ id: 'bench', target: { mode: 'reps' }, sets: [set(65, 5, false), set(65, 5, false), set(65, 5, false)] }] } })
  await update(S => { S.active.entries[0].sets[0].done = true })
  await update(S => { S.active.entries[0].sets[1].done = true })

  const left = () => ({ clock: w.clock, storage: Object.fromEntries(d.storage), files: Object.fromEntries(d.files), secrets: Object.fromEntries(d.secrets) })
  const waiting = left()
  if (stopAt !== null) {
    w.stopIn(d, stopAt)
    await update(S => { S.active.entries[0].sets[2].done = true })
    return p.dead ? left() : null
  }
  await go(() => store.getState().disconnectServer({ force: true }))
  await w.pass(5000)
  return { waiting, signedOut: left(), server, before }
}

it('writes them', async () => {
  const { VITE_RELEASE: release, VITE_OUT: out } = import.meta.env
  const { server, before, ...phones } = await play()
  // Stopped as the file is written, and once the new one is whole but does not count yet: in the middle of the move,
  // which until v0.65.0 deleted the old one first, and just before it since then.
  const [FILE, NEXT] = phones.waiting.files['DATA/forklift-save.json'] ? ['DATA/forklift-save.json', 'DATA/forklift-save.next.json'] : ['DATA/opengym-state.json', 'DATA/opengym-state.next.json']
  const moving = FILE.includes('forklift') ? left => left.files[FILE] : left => !left.files[FILE]
  const whole = text => { try { return !!JSON.parse(text) } catch { return false } }
  for (let at = 0, left; (left = await play(at)); at++) {
    if (left.files[NEXT] && !whole(left.files[NEXT])) phones.stoppedWriting ??= left
    if (left.files[NEXT] && whole(left.files[NEXT]) && moving(left)) phones.stoppedMoving ??= left
  }
  expect(Object.keys(phones)).toEqual(['waiting', 'signedOut', 'stoppedWriting', 'stoppedMoving'])
  writeFileSync(`${out}/${release}.json`, JSON.stringify({ server, before, phones }) + '\n')
})
