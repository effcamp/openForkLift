// @vitest-environment happy-dom

/* The check-ins an earlier version of the app left on a device (#487): soreness and stress, where 5 was bad, become
   fresh and calm, where it is good. Turned round once and saved so, which is no edit: nothing is sent for it, what another
   device answered later stands, and a day that was not sent yet still goes out with its own time. Two real stores
   (two-devices.test-helper.js) on one server, each of them updated before or after it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { newDayForm, splitProfile } from '../lib/profile-records.ts'
import { hashOf } from '../lib/record-sync.ts'
import { flush, twoDevices } from './two-devices.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
const OLD = {
  '2026-11-01': { sleep: 2, energy: 3, sore: 4, stress: 1, lighter: 'load', _ts: 1 },
  '2026-11-02': { sleep: 5, sore: 2, _ts: 2 },
  '2026-11-03': { _ts: 3 },
  '2026-11-04': { sore: 9, stress: 'x', energy: 4, _ts: 4 },
}
const NEW = {
  '2026-11-01': { sleep: 2, energy: 3, fresh: 2, calm: 5, lighter: 'load', _ts: 1 },
  '2026-11-02': { sleep: 5, fresh: 4, _ts: 2 },
  '2026-11-03': { _ts: 3 },
  '2026-11-04': { energy: 4, _ts: 4 },
}
const DAY = '2026-11-01'

let clock, dev, a, b, server, refuse, listening
const later = (ms = 60_000) => { clock += ms }

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  refuse = () => false
  listening = []
  const listen = window.addEventListener
  vi.spyOn(window, 'addEventListener').mockImplementation(function (...x) { listening.push(x); return listen.apply(window, x) })
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const set = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (refuse(k)) throw new DOMException('quota', 'QuotaExceededError')
    set(k, v)
  })
  dev = await twoDevices(wire, () => clock, { restSec: 90 })
  ;({ a, b, server } = dev)
  later()
  await makeOld(a)
  await makeOld(b)
  server.posts.length = 0
})
afterEach(() => {
  refuse = () => false
  dev.close()
  vi.restoreAllMocks()
  for (const x of listening) window.removeEventListener(...x) // a closed app hears nothing
})

/** These days written on the server, their edits as old as they were. */
const serverRows = days => { const S = server.doc(); server.write({ ...S, dayForm: { ...S.dayForm, ...days } }, 5) }
/** The device as the version before left it, in step with the server: these days in its copy, in what it knows, and there. */
async function makeOld(d, days = OLD) {
  if (!server.recs.has('day_form:' + DAY)) serverRows(days)
  await d.on(async () => {
    const S = { ...JSON.parse(localStorage.getItem('gym_state_v1')), dayForm: clone(days) }
    const r = JSON.parse(localStorage.getItem('gym_records'))
    for (const x of splitProfile({ dayForm: days })) {
      const rec = server.recs.get('day_form:' + x.id)
      r.known['day_form:' + x.id] = { v: rec.version, h: hashOf(x.data), o: null }
    }
    r.cursor = Math.max(...[...server.recs.values()].map(x => x.seq))
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
    localStorage.setItem('gym_records', JSON.stringify(r))
  })
}
/** An answer given on a device before it was updated, and not sent. */
const answeredBefore = (d, id, data, at) => d.on(async () => {
  const S = JSON.parse(localStorage.getItem('gym_state_v1'))
  const r = JSON.parse(localStorage.getItem('gym_records'))
  S.dayForm[id] = data
  S._ts = at
  r.edits = { ...r.edits, ['day_form:' + id]: { at, h: hashOf(data) } }
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  localStorage.setItem('gym_records', JSON.stringify(r))
})
/** The server's own migration (src/packages/db/migrations/0009). */
const updateServer = () => {
  const rows = [...server.recs.values()].filter(r => r.kind === 'day_form')
  serverRows(Object.fromEntries(rows.filter(r => newDayForm(r.data) !== r.data).map(r => [r.id, newDayForm(r.data)])))
}
const saved = () => JSON.parse(localStorage.getItem('gym_state_v1')).dayForm
const settle = async (...ds) => {
  for (let i = 0; i < 3; i++) for (const d of ds) { later(10_000); await d.pull() }
}

describe('the copy on the device', () => {
  it('is turned round once and saved, with nothing to send for it', async () => {
    await a.restart()
    expect(a.S.dayForm).toEqual(NEW)
    await a.on(async s => { expect(saved()).toEqual(NEW); expect(s.unsyncedChanges().count).toBe(0) })
    await a.restart()
    expect(a.S.dayForm).toEqual(NEW)
    updateServer()
    await settle(a)
    await a.restart()
    await settle(a)
    expect(a.S.dayForm).toEqual(NEW)
    expect(server.doc().dayForm).toEqual(NEW)
    expect(server.sent()).toEqual([])
  })

  it('stays so beside a server that has not updated yet, before and after a pull', async () => {
    await a.restart()
    serverRows({ [DAY]: { sleep: 1, sore: 5, _ts: 9 } })
    await settle(a)
    expect(a.S.dayForm).toEqual({ ...NEW, [DAY]: { sleep: 1, fresh: 1, _ts: 9 } })
    updateServer()
    await settle(a)
    expect(a.S.dayForm[DAY]).toEqual({ sleep: 1, fresh: 1, _ts: 9 })
    expect(server.sent()).toEqual([])
  })

  it('stopped between the two writes, the next start goes on: still nothing to send', async () => {
    await a.on(async () => { refuse = k => k === 'gym_state_v1' })
    await a.restart()
    refuse = () => false
    await a.on(async () => { expect(saved()).toEqual(OLD) })
    await a.restart()
    expect(a.S.dayForm).toEqual(NEW)
    updateServer()
    await settle(a)
    expect(server.sent()).toEqual([])
  })

  it.each(['gym_state_v1', 'gym_records'])('without room for %s it is turned in memory, sent nowhere, and saved with the next change', async key => {
    await a.on(async () => { refuse = k => k === key })
    await a.restart()
    expect(a.S.dayForm).toEqual(NEW)
    updateServer()
    await settle(a)
    expect(server.sent()).toEqual([])
    refuse = () => false
    await a.update(s => { s.restSec = 75 })
    await a.on(async () => { expect(saved()).toEqual(NEW) })
    await a.restart()
    await settle(a)
    expect(a.S.dayForm).toEqual(NEW)
    expect(server.sent().filter(c => c.kind === 'day_form')).toEqual([])
    expect(server.doc().restSec).toBe(75)
  })
})

describe('a day that was not sent yet', () => {
  const mine = { sleep: 1, energy: 1, sore: 5, stress: 5, _ts: 50 }
  const mineNow = { sleep: 1, energy: 1, fresh: 1, calm: 1, _ts: 50 }

  it.each([['before', true], ['after', false]])('goes out in the new form with its own time, the server updated %s', async (_, first) => {
    const at = clock
    await answeredBefore(a, DAY, mine, at)
    await answeredBefore(a, '2026-11-09', mine, at)
    later()
    if (first) updateServer()
    await a.restart()
    await settle(a)
    if (!first) updateServer()
    await settle(a)
    const sent = server.sent().filter(c => c.kind === 'day_form')
    expect(sent.map(c => [c.id, c.at, c.data]).sort()).toEqual([[DAY, at, mineNow], ['2026-11-09', at, mineNow]])
    expect(server.doc().dayForm).toEqual({ ...NEW, [DAY]: mineNow, '2026-11-09': mineNow })
    await b.restart()
    await settle(b, a)
    expect(b.S.dayForm).toEqual(server.doc().dayForm)
    expect(a.S.dayForm).toEqual(server.doc().dayForm)
  })

  it('loses to an answer given later on another device', async () => {
    await answeredBefore(a, DAY, mine, clock)
    later()
    updateServer()
    await b.restart()
    await settle(b)
    const theirs = { sleep: 5, energy: 5, fresh: 5, calm: 5, _ts: 60 }
    await b.update(s => { s.dayForm[DAY] = theirs })
    await b.push()
    later()
    await a.restart()
    await settle(a, b)
    expect(server.doc().dayForm[DAY]).toEqual(theirs)
    expect(a.S.dayForm[DAY]).toEqual(theirs)
  })

  it('sent already, its answer lost: the same batch goes again and the day stays as it was answered', async () => {
    await answeredBefore(a, DAY, mine, clock)
    await a.on(async () => {
      const r = JSON.parse(localStorage.getItem('gym_records'))
      const c = { opId: 'lost', kind: 'day_form', id: DAY, baseVersion: r.known['day_form:' + DAY].v, at: clock, data: mine }
      await dev.reach('/api/gym/sync', { method: 'POST', body: JSON.stringify({ changes: [c] }) })
      localStorage.setItem('gym_records', JSON.stringify({ ...r, inflight: [c] }))
    })
    updateServer()
    later()
    await a.restart()
    await settle(a)
    expect(server.sent().map(c => c.opId)).toEqual(['lost', 'lost'])
    expect(server.doc().dayForm[DAY]).toEqual(mineNow)
    expect(a.S.dayForm[DAY]).toEqual(mineNow)
  })
})

/* The same start mends what is damaged (#489, useStore.damaged-rows.test.jsx) and turns the days of what is left. */
describe('in a copy with a damaged row', () => {
  const WORKOUTS = [1, 2].map(n => ({ id: 'w' + n, d: '2026-11-0' + n, start: n, end: n + 1, entries: [], note: 'n' + n }))
  const mine = { sleep: 1, energy: 1, sore: 5, stress: 5, _ts: 50 }
  const mineNow = { sleep: 1, energy: 1, fresh: 1, calm: 1, _ts: 50 }
  /** The copy as the version before left it, then damaged. `edits` false: from before edits had their times. */
  const damage = async (mut, { edits = true } = {}) => {
    server.write({ ...server.doc(), workouts: WORKOUTS }, 5)
    await a.on(async () => {
      const S = JSON.parse(localStorage.getItem('gym_state_v1'))
      const r = JSON.parse(localStorage.getItem('gym_records'))
      S.workouts = clone(WORKOUTS)
      for (const x of splitProfile({ workouts: WORKOUTS })) r.known['workout:' + x.id] = { v: server.recs.get('workout:' + x.id).version, h: hashOf(x.data), o: x.ord ?? null }
      r.cursor = Math.max(...[...server.recs.values()].map(x => x.seq))
      if (!edits) delete r.edits
      mut(S)
      localStorage.setItem('gym_state_v1', JSON.stringify(S))
      localStorage.setItem('gym_records', JSON.stringify(r))
    })
  }
  const lost = S => { S.workouts[1] = null }
  const ways = {
    'another record': lost,
    'a check-in': S => { S.dayForm['2026-11-02'] = 7 },
    'a check-in and another record': S => { S.dayForm['2026-11-02'] = 7; S.workouts[0] = {} },
  }
  for (const [way, mut] of Object.entries(ways))
    it.each([['before', true], ['after', false]])(way + ': the days are turned once, nothing is sent, the server updated %s', async (_, first) => {
      await damage(mut)
      if (first) updateServer()
      await a.restart()
      await a.on(async () => { for (const d of Object.values(saved())) expect(newDayForm(d)).toBe(d) })
      await settle(a)
      if (!first) updateServer()
      await settle(a)
      await a.restart()
      await settle(a)
      expect(a.S.dayForm).toEqual(NEW)
      await a.on(async () => { expect(saved()).toEqual(NEW) })
      expect(a.S.workouts).toEqual(WORKOUTS)
      expect(server.doc().dayForm).toEqual(NEW)
      expect(server.sent()).toEqual([])
    })

  it.each([['', {}], [', from before edits had times', { edits: false }]])('a day not sent yet goes out once, turned%s', async (_, opts) => {
    const at = clock
    await answeredBefore(a, '2026-11-09', mine, at)
    await damage(lost, opts)
    later()
    updateServer()
    await a.restart()
    await settle(a)
    expect(server.sent().map(c => [c.id, c.at, c.data])).toEqual([['2026-11-09', at, mineNow]])
    expect(a.S.dayForm).toEqual({ ...NEW, '2026-11-09': mineNow })
    expect(a.S.workouts).toEqual(WORKOUTS)
  })

  it.each([['gym_records'], ['gym_state_v1'], ['gym_set_aside']])('without room for %s at the start: turned in memory, and saved so later', async key => {
    const at = clock
    await answeredBefore(a, '2026-11-09', mine, at)
    await damage(lost)
    later()
    updateServer()
    await a.on(async () => { refuse = k => k === key })
    await a.restart()
    expect(a.S.dayForm).toEqual({ ...NEW, '2026-11-09': mineNow })
    refuse = () => false
    await a.update(s => { s.restSec = 75 })
    await a.restart()
    await settle(a)
    expect(a.S.dayForm).toEqual({ ...NEW, '2026-11-09': mineNow })
    expect(a.S.workouts).toEqual(WORKOUTS)
    expect(server.doc().dayForm).toEqual(a.S.dayForm)
    expect(server.sent().filter(c => c.kind !== 'setting').map(c => [c.id, c.at, c.data])).toEqual([['2026-11-09', at, mineNow]])
  })
})

it('a tab still open in the version from before adds a day: it is turned round when this one hears of it', async () => {
  await a.restart()
  updateServer()
  await settle(a)
  const at = clock
  await a.on(async () => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1'))
    const r = JSON.parse(localStorage.getItem('gym_records'))
    S.dayForm['2026-11-10'] = { energy: 2, sore: 4, _ts: 70 }
    S._ts = at
    r.edits['day_form:2026-11-10'] = { at, h: hashOf(S.dayForm['2026-11-10']) }
    r.wid = 'old-tab'
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
    localStorage.setItem('gym_state_wids', localStorage.getItem('gym_state_wids') + ' old-tab')
    localStorage.setItem('gym_records', JSON.stringify(r))
    localStorage.setItem('gym_state_wid', 'old-tab')
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'gym_state_wid', newValue: 'old-tab' }))
    await flush()
    expect(saved()['2026-11-10']).toEqual({ energy: 2, fresh: 2, _ts: 70 })
  })
  expect(a.S.dayForm['2026-11-10']).toEqual({ energy: 2, fresh: 2, _ts: 70 })
  later()
  await settle(a)
  expect(server.sent().filter(c => c.kind === 'day_form').map(c => [c.at, c.data])).toEqual([[at, { energy: 2, fresh: 2, _ts: 70 }]])
})

it('and what is taken out here right after that stays out: the turned copy is this tab\'s own save', async () => {
  for (const x of listening.splice(0)) window.removeEventListener(...x) // the tab as it was before the restart is closed
  await a.restart()
  await a.update(s => { s.exUnit = { bench: 'lb', squat: 'lb' } })
  await a.push()
  await a.on(async () => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1'))
    S.dayForm['2026-11-10'] = { energy: 2, sore: 4, _ts: 70 }
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
    localStorage.setItem('gym_state_wids', localStorage.getItem('gym_state_wids') + ' old-tab')
    localStorage.setItem('gym_state_wid', 'old-tab')
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'gym_state_wid', newValue: 'old-tab' }))
    a.useStore.getState().update(s => { delete s.exUnit.bench })
    await flush()
  })
  expect(a.S.exUnit).toEqual({ squat: 'lb' })
  await settle(a)
  expect(server.doc().exUnit).toEqual({ squat: 'lb' })
})

it('a copy kept at a sign-out before the update comes back turned round, its unsent day with its own time', async () => {
  await a.restart()
  updateServer()
  await settle(a)
  const at = clock
  a.link = 'down'
  await a.update(s => { s.dayForm['2026-11-11'] = { energy: 1, calm: 2, _ts: 50 } })
  await a.on(s => s.signOut({ force: true }))
  const was = { ...OLD, '2026-11-11': { energy: 1, stress: 4, _ts: a.S.dayForm['2026-11-11']?._ts ?? at } }
  // As the version before kept it: the days in their old form, and what the sync knew of them.
  await a.on(async () => {
    const all = JSON.parse(localStorage.getItem('gym_stash'))
    const [kept] = Object.values(all)
    for (const [d, data] of Object.entries(was)) {
      const key = 'day_form:' + d
      const now = hashOf(kept.state.dayForm[d])
      for (const map of [kept.sync.known, kept.sync.edits]) if (map[key]?.h === now) map[key].h = hashOf(data)
    }
    for (const c of kept.sync.inflight ?? []) if (was[c.id]) c.data = was[c.id]
    kept.state.dayForm = clone(was)
    localStorage.setItem('gym_stash', JSON.stringify(all))
  })
  later()
  a.link = 'up'
  await a.on(async s => { s.setUser({ id: 'me' }, { adopt: true }); await s.adoptProfile(async () => true) })
  await settle(a)
  expect(a.S.dayForm).toEqual({ ...NEW, '2026-11-11': { energy: 1, calm: 2, _ts: a.S.dayForm['2026-11-11']._ts } })
  const sent = server.sent().filter(c => c.kind === 'day_form')
  expect(sent.map(c => [c.id, c.at])).toEqual([['2026-11-11', at]])
})
