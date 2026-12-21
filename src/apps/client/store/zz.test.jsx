// @vitest-environment happy-dom

/* No room for the copy any more (#453): what was saved before stays as it was, the copy and what the sync knows of
   it (gym_records) together, so a restart goes on from there. An edit saved by then is not lost, and nothing is
   deleted on the server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { twoDevices } from './two-devices.test-helper.js'

const workout = (id, note, d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [], note })
const shown = S => S.workouts.map(w => [w.id, w.note])

let clock, dev, a, b, server
let refuse = () => false // which keys there is no room for
const realSet = Storage.prototype.setItem
beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  refuse = () => false
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, v) {
    if (refuse(k)) throw new DOMException('quota', 'QuotaExceededError')
    return realSet.call(this, k, v)
  })
  dev = await twoDevices(wire, () => clock, { workouts: [workout('w1', 'first'), workout('w2', 'other', '2026-12-02')] })
  ;({ a, b, server } = dev)
  server.posts.length = 0
})
afterEach(() => { refuse = () => false; dev.close(); vi.restoreAllMocks() })

const note = (id, text) => S => { S.workouts.find(w => w.id === id).note = text }
/** Pulls arrive, pushes do not. */
const pullsOnly = async run => {
  const whole = wire.answer
  wire.answer = (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return whole(path, opts) }
  await run()
  wire.answer = whole
}
const edit = async (d, mut) => { clock += 60_000; await d.update(mut) }
/** No room for the copy of device a while `run` runs. */
const noRoom = async run => {
  await a.on(async () => {}) // its storage in place first
  refuse = k => k === 'gym_state_v1'
  await run()
  refuse = () => false
}
const settle = async () => {
  for (let i = 0; i < 3; i++) for (const d of [a, b]) { clock += 10_000; await d.pull() }
  expect(a.S.workouts).toEqual(server.doc().workouts)
  expect(b.S.workouts).toEqual(server.doc().workouts)
}
const deletions = () => server.sent().filter(c => c.deleted).map(c => c.id)


const N = Number(import.meta.env.VITE_SWEEP) || 100
const RECS = import.meta.env.VITE_RECS === '1'
it.each(Array.from({ length: N }, (_, i) => i + 1))('order %i', async seed => {
  let x = seed * 7919
  const rnd = k => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % k }
  const last = new Map([['w1', 'first'], ['w2', 'other']])
  let made = 2
  const map = S => new Map(S.workouts.map(w => [w.id, w.note]))
  const change = (d, step) => S => {
    const w = S.workouts[rnd(S.workouts.length || 1)]
    const what = rnd(6)
    if (!w || what === 0) S.workouts.push(workout('w' + ++made, d.name + step, '2026-12-1' + rnd(9)))
    else if (what === 1) S.workouts = S.workouts.filter(o => o !== w)
    else w.note = d.name + step
  }
  const LOG = []
  for (let i = 0; i < 40; i++) {
    clock += 20_000
    const act = rnd(10)
    LOG.push([i, act, a.link, [...map(a.S)].join(' '), '|', [...map(b.S)].join(' '), 'SRV', [...map(server.doc())].join(' ')].join(' '))
    if (act < 4) {
      const d = act < 2 ? a : b
      const was = map(d.S)
      if (d === a) await d.on(async () => { refuse = k => RECS && k === 'gym_records' && rnd(4) === 0 })
      await d.update(change(d, i)); refuse = () => false
      const is = map(d.S)
      for (const id of new Set([...was.keys(), ...is.keys()])) if (was.get(id) !== is.get(id)) last.set(id, is.get(id))
      if (d === b) { await b.push(); await b.pull() }
    } else if (act < 8) {
      a.link = ['up', 'down', 'deaf', 'up'][rnd(4)]
      const full = rnd(2)
      await a.on(async () => {})
      if (full) refuse = k => k === 'gym_state_v1'
      if (rnd(3) === 0) await pullsOnly(() => a.pull()); else await (rnd(2) ? a.pull() : a.push())
      if (full && rnd(3)) await a.restart()
      refuse = () => false
      a.link = 'up'
    } else if (act === 8) await a.restart()
  }
  await settle()
  const ends = map(server.doc())
  const bad = [...last].filter(([id, is]) => ends.get(id) !== is).map(([id, is]) => [id, is, ends.get(id)])
  if (bad.length && N < 3) console.error(LOG.join('\n'))
  expect(bad).toEqual([])
})
