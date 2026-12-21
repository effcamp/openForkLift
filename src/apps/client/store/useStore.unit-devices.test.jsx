// @vitest-environment happy-dom

/* The unit switched on one device while the other has something it does not know of yet (#442): every number ends
   in the unit chosen last, on both devices and the server, and of two edits of one record the later one stands,
   whatever was switched after them. Both devices are real stores (two-devices.test-helper.js). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { convertWeight } from '@forklift/core/units'
import { twoDevices } from './two-devices.test-helper.js'

const workout = (id, w, note = '', d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [{ id: 'bench', sets: [{ w, r: 5, done: true }] }], note })
const LB = kg => convertWeight(kg, 'kg', 'lb')

let clock, a, b, server, history, close
const later = (ms = 10_000) => { clock += ms }
const weightOf = (S, id) => S.workouts.find(w => w.id === id)?.entries[0].sets[0].w
const noteOf = (S, id) => S.workouts.find(w => w.id === id)?.note
const edit = (id, note, w) => S => {
  const o = S.workouts.find(x => x.id === id)
  o.note = note
  if (w) o.entries[0].sets[0].w = w
}

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // a push waits to be asked for
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  ;({ a, b, server, history, close } = await twoDevices(wire, () => clock, { workouts: [workout('w1', 100, 'first'), workout('w2', 60, 'other', '2026-12-02')] }))
  history.length = 0
  later()
})
afterEach(() => {
  close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Both connected again until nothing is left to send: they hold what the server does. */
async function settle() {
  a.link = b.link = 'up'
  for (let i = 0; i < 4; i++) for (const d of [a, b]) { await d.pull(); later(1000) }
  const doc = server.doc()
  for (const d of [a, b]) {
    expect(await d.on(s => s.unsyncedChanges().count)).toBe(0)
    expect([d.S.unit, d.S.workouts, d.S.bodyweight ?? [], d.S.exWeights]).toEqual([doc.unit, doc.workouts, doc.bodyweight ?? [], doc.exWeights ?? {}])
    expect(d.recs()).toMatchObject({ inflight: null, edits: {} })
  }
  const posts = server.posts.length
  for (const d of [a, b]) await d.pull()
  expect(server.posts.length).toBe(posts)
  return doc
}
/** The other device does not have to come back for it. */
async function convertedHere(id, kg) {
  a.link = 'up'
  await a.pull()
  for (const S of [a.S, server.doc()]) expect([S.unit, weightOf(S, id)]).toEqual(['lb', LB(kg)])
}
/** The server never held `id` with a number that says something else in the unit of the profile. */
function neverMixed(id, kg) {
  const seen = history.map(S => [S.unit, weightOf(S, id)]).filter(([, w]) => w !== undefined)
  expect(seen.filter(([unit, w]) => w !== (unit === 'lb' ? LB(kg) : kg))).toEqual([])
}

const between = { '': async () => {}, ', after a restart': async () => { await a.restart(); await b.restart() } }
describe.each(Object.entries(between))('a unit switch and a change the other device made%s', (_, restarts) => {
  it('logged before the switch, and not known to the device that switches: converted', async () => {
    await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')); S.bodyweight = [{ d: '2026-12-03', w: 80, t: clock }] })
    await b.push()
    later()
    await restarts()
    await a.setUnit('lb')
    await convertedHere('w3', 100)
    const doc = await settle()
    expect(doc.unit).toBe('lb')
    expect(weightOf(doc, 'w3')).toBe(LB(100))
    expect(doc.bodyweight[0].w).toBe(176.4)
  })

  it('logged there while the switch was on its way: converted', async () => {
    const answer = a.answer
    a.answer = async (path, opts) => {
      if (opts?.method === 'POST' && !weightOf(server.doc(), 'w3')) {
        const S = server.doc()
        S.workouts.push(workout('w3', 100, 'new', '2026-12-03'))
        server.sendFrom(server.seen(), S, clock)
      }
      return answer(path, opts)
    }
    await a.setUnit('lb')
    await restarts()
    await convertedHere('w3', 100)
    expect(weightOf(await settle(), 'w3')).toBe(LB(100))
  })

  it('logged before the switch, with the answer to the switch lost', async () => {
    await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
    await b.push()
    a.link = 'deaf'
    await a.setUnit('lb')
    later()
    await restarts()
    await convertedHere('w3', 100)
    expect(weightOf(await settle(), 'w3')).toBe(LB(100))
  })

  it('edited there before the switch: the edit stays, converted', async () => {
    await b.update(edit('w1', 'theirs', 110))
    await b.push()
    later()
    await restarts()
    await a.setUnit('lb')
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['theirs', LB(110)])
    expect(weightOf(doc, 'w2')).toBe(LB(60))
  })

  it('edited here, then there, then switched here: the later edit stays, converted', async () => {
    a.link = 'down'
    await a.update(edit('w1', 'mine', 105))
    later()
    await b.update(edit('w1', 'theirs', 110))
    await b.push()
    later()
    await a.setUnit('lb')
    a.link = 'up'
    await restarts()
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['theirs', LB(110)])
  })

  it('deleted there before the switch: it stays deleted', async () => {
    await b.update(S => { S.workouts = S.workouts.filter(w => w.id !== 'w1') })
    await b.push()
    later()
    await restarts()
    await a.setUnit('lb')
    expect(weightOf(await settle(), 'w1')).toBeUndefined()
  })

  it('logged after the switch by a device that does not know of it: never under the wrong unit', async () => {
    await a.setUnit('lb')
    later()
    await b.update(S => { S.workouts.push(workout('w3', 100, 'new', '2026-12-03')) })
    await restarts()
    await b.push()
    expect(weightOf(await settle(), 'w3')).toBe(LB(100))
    neverMixed('w3', 100)
  })

  // #449's description, "Why it is still open".
  it.each([['', true], [', with nothing else edited after it', false]])('edited there, later here, then switched there: the edit here stays%s', async (_, another) => {
    await b.update(edit('w1', 'theirs', 110))
    await b.push()
    later()
    a.link = 'down'
    await a.update(S => { S.restSec = 45 })
    await a.push()
    later()
    await a.update(edit('w1', 'mine', 105))
    await a.push()
    later()
    await b.setUnit('lb')
    later()
    await restarts()
    if (another) await a.update(S => { S.workouts.find(w => w.id === 'w2').note = 'else' })
    a.link = 'up'
    history.length = 0
    await a.push()
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['mine', LB(105)])
    expect(history.map(S => weightOf(S, 'w1')).filter(w => w !== LB(110) && w !== LB(105))).toEqual([])
  })

  it('edited here before that, it loses to the edit there', async () => {
    a.link = 'down'
    await a.update(edit('w1', 'mine', 105))
    later()
    await b.update(edit('w1', 'theirs', 110))
    await b.setUnit('lb')
    later()
    await restarts()
    const doc = await settle()
    expect([noteOf(doc, 'w1'), weightOf(doc, 'w1')]).toEqual(['theirs', LB(110)])
  })
})
