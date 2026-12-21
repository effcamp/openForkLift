// @vitest-environment happy-dom

/* Two tabs of one browser, both open and signed in, while another device edits the same records: in both, as
   on the server, the edit made last stands (lib/edit-times.ts), and what one tab pulled is not undone by the
   other's older copy (store/profile/tabs.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, note, d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [], note })
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const shown = S => new Map([...S.workouts.map(w => [w.id, w.note]), ['rest', S.restSec]])
/** The browser tells the tabs that one of them saved. */
const tell = () => window.dispatchEvent(Object.assign(new Event('storage'), { key: 'gym_state_wid', newValue: localStorage.getItem('gym_state_wid') }))

let tabs, server, clock, listening

async function openTab() {
  vi.resetModules()
  const { useStore } = await import('./useStore.ts')
  useStore.setState({ user: { id: 'me' }, ready: true })
  tabs.push(useStore)
}

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  tabs = []
  listening = []
  const listen = window.addEventListener
  vi.spyOn(window, 'addEventListener').mockImplementation(function (...a) { listening.push(a); return listen.apply(window, a) })
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  localStorage.clear()
  localStorage.setItem('gym_owner', 'me')
  let whole
  server = recordServer({ mockImplementation: f => { whole = f } },
    { ...clone(DEF), unit: 'kg', workouts: [workout('w1', 'first'), workout('w2', 'other', '2026-12-02')] })
  wire.answer = async (path, opts) => ({ ...await whole(path, opts), now: clock })
  await openTab()
  await settle()
  await openTab()
  server.posts.length = 0
})
afterEach(() => {
  vi.restoreAllMocks()
  for (const t of tabs) t.setState({ user: null, ready: false })
  for (const a of listening) window.removeEventListener(...a) // a closed tab hears nothing
  localStorage.clear()
})

/** Each tab asks a few times, in turn; the last round has nothing left to send. */
async function settle() {
  for (let i = 0; i < 5; i++) for (const t of tabs) {
    clock += 10_000
    await t.getState().pullState()
    tell()
    await flush()
  }
  const posts = server.posts.length
  for (const t of tabs) await t.getState().pullState()
  expect(server.posts.length).toBe(posts)
}
function there(mut) {
  const S = server.doc()
  mut(S)
  server.sendFrom(server.seen(), S, clock)
}
/** No room for the profile while `run` runs. */
async function withNoRoom(run) {
  const set = localStorage.setItem.bind(localStorage)
  const full = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (k === 'gym_state_v1') throw new Error('full')
    set(k, v)
  })
  await run()
  expect(full.mock.calls.some(([k]) => k === 'gym_state_v1')).toBe(true)
  full.mockRestore()
}
const everywhere = () => [...tabs.map(t => t.getState().S), server.doc()].map(shown)

it('what another device changed or deleted is taken by both, and neither puts it back', async () => {
  there(S => { S.restSec = 45; S.workouts = S.workouts.filter(w => w.id !== 'w1') })
  await tabs[0].getState().pullState()
  tell()
  await settle()
  for (const S of everywhere()) expect([...S]).toEqual([['w2', 'other'], ['rest', 45]])
  expect(server.sent()).toEqual([])
})

it('a push of a tab that has not heard of the other yet deletes nothing that one pulled', async () => {
  there(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
  await tabs[0].getState().pullState()
  await tabs[1].getState().pushState()
  await settle()
  for (const S of everywhere()) expect(S.get('w3')).toBe('new')
})

describe('a pull of one tab that lands after the other has pushed', () => {
  /** Tab 0 asks, the server answers, and tab 1 pushes before that answer is there. */
  async function lateWhile(push) {
    const whole = wire.answer
    let land
    wire.answer = async (...a) => { const answer = await whole(...a); return new Promise(resolve => { land = () => resolve(answer) }) }
    const pull = tabs[0].getState().pullState()
    await flush()
    wire.answer = whole
    clock += 1000
    await push()
    land()
    await pull
    tell()
  }
  const edit = note => { tabs[1].getState().update(S => { S.workouts[0].note = note }); clock += 1000 }

  it('does not undo what that one sent', async () => {
    edit('A')
    await tabs[1].getState().pushState()
    edit('B')
    tell()
    await lateWhile(() => tabs[1].getState().pushState())
    for (const S of everywhere()) expect(S.get('w1')).toBe('B')
    tabs[0].getState().update(S => { S.workouts[0].end = 99 })
    await settle()
    for (const S of everywhere()) expect(S.get('w1')).toBe('B')
  })

  it.each([['edited', S => { S.workouts[0].note = 'theirs' }, 'theirs'], ['deleted', S => { S.workouts.shift() }, undefined]])('nor what another device %s, with no room for the copy of that one', async (_, mut, ends) => {
    there(mut)
    clock += 10_000
    await lateWhile(() => withNoRoom(async () => {
      tabs[1].getState().update(S => { S.restSec = 45 })
      clock += 1000
      await tabs[1].getState().pushState()
    }))
    clock += 1000
    tabs[0].getState().update(S => { S.warmupSec = 75 })
    tell()
    await settle()
    for (const S of everywhere()) expect([S.get('w1'), S.get('rest')]).toEqual([ends, 45])
  })

  it('nor bring back what that one deleted', async () => {
    edit('A')
    await tabs[1].getState().pushState()
    tell()
    await lateWhile(async () => {
      tabs[1].getState().update(S => { S.workouts = S.workouts.slice(1) })
      await tabs[1].getState().pushState()
    })
    for (const S of everywhere()) expect(S.has('w1')).toBe(false)
    await settle()
    for (const S of everywhere()) expect(S.has('w1')).toBe(false)
  })
})

it('an edit is made on what the tab shows, also when the other switched the unit just before', async () => {
  await tabs[0].getState().setUnit('lb')
  clock += 1000
  tabs[1].getState().update(S => { S.bodyweight.push({ d: '2026-12-01', w: 80, t: 5 }) })
  await settle()
  for (const S of [...tabs.map(t => t.getState().S), server.doc()]) {
    expect(S.unit).toBe('lb')
    expect(Math.round(S.bodyweight[0].w)).toBe(176)
  }
})

it('an edit saved in the same moment as the other tab saves a pull is not lost', async () => {
  there(S => { S.restSec = 45 })
  const before = Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])
  tabs[0].getState().update(S => { S.workouts[0].note = 'mine' })
  // What the other tab reads: nothing of that edit yet.
  localStorage.clear()
  for (const [k, v] of before) localStorage.setItem(k, v)
  await tabs[1].getState().pullState()
  tell()
  expect(tabs[0].getState().S.workouts[0].note).toBe('mine')
  await settle()
  for (const S of everywhere()) expect([S.get('w1'), S.get('rest')]).toEqual(['mine', 45])
})

it('a new workout one tab has just pulled stays, when the other saves an edit before it hears of that', async () => {
  there(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
  const before = Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))
  const getItem = localStorage.getItem.bind(localStorage)
  const setItem = localStorage.setItem.bind(localStorage)
  let own = null // what the other tab wrote, while it runs: of the rest it still sees what was there before
  let done = false
  vi.spyOn(localStorage, 'getItem').mockImplementation(k => own ? own[k] ?? before[k] ?? null : getItem(k))
  vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (own) own[k] = v
    // The pull has saved the copy, and not yet what is known of its records.
    else if (k === 'gym_records' && !done && getItem('gym_state_wid') !== before.gym_state_wid) {
      done = true
      own = {}
      tabs[1].getState().update(S => { S.restSec = 45 })
      own = null
    }
    setItem(k, v)
  })
  await tabs[0].getState().pullState()
  expect(done).toBe(true)
  clock += 1000
  tell()
  await settle()
  for (const S of everywhere()) expect([S.get('w3'), S.get('rest')]).toEqual(['new', 45])
})

describe('the same record edited in both, the later edit stays', () => {
  const edit = (i, mut) => { tabs[i].getState().update(mut); clock += 1000 }
  const first = text => S => { S.workouts[0].note = text }
  let answer
  beforeEach(() => { answer = wire.answer; wire.answer = async () => { throw new Error('offline') } })
  const ends = async () => {
    tell()
    wire.answer = answer
    await settle()
    return everywhere().map(S => S.get('w1'))
  }

  it.each([['waiting', async () => {}], ['on its way', () => tabs[1].getState().pushState()]])('with no room for the earlier one, and the later one %s', async (_, then) => {
    await withNoRoom(async () => edit(0, first('earlier')))
    edit(1, first('later'))
    await then()
    expect(await ends()).toEqual(['later', 'later', 'later'])
  })

  it('with no room for the later one, and the earlier one on its way and lost to another device', async () => {
    edit(1, first('earlier'))
    tell()
    there(first('theirs'))
    clock += 1000
    await withNoRoom(async () => edit(0, first('later')))
    await tabs[1].getState().pushState()
    edit(1, S => { S.restSec = 45 })
    expect(await ends()).toEqual(['later', 'later', 'later'])
  })

  it.each([['an edit', first('later'), 'later'], ['a deletion', S => { S.workouts.shift() }, undefined]])('%s, with more saves since than are remembered', async (_, mut, want) => {
    edit(0, first('earlier'))
    tell()
    edit(1, mut)
    for (let i = 0; i < 25; i++) edit(1, S => { S.restSec = 100 + i })
    expect(await ends()).toEqual([want, want, want])
  })
})

it('a push under way in a tab with no room goes on from where it was, when the other tab saves', async () => {
  server.write({ ...server.doc(), workouts: [...server.doc().workouts, workout('w3', 'third', '2026-12-03')] }, clock)
  await settle()
  server.posts.length = 0
  const whole = wire.answer
  let land
  const pushes = []
  await withNoRoom(async () => {
    tabs[0].getState().update(S => { S.workouts[0].note = 'mine' })
    clock += 1000
    wire.answer = async (...a) => { const answer = await whole(...a); return new Promise(resolve => { land = () => resolve(answer) }) }
    pushes.push(tabs[0].getState().pushState())
    await flush()
  })
  wire.answer = whole
  there(S => { S.workouts[1].note = 'theirs'; S.workouts.pop() })
  clock += 1000
  tabs[1].getState().update(S => { S.restSec = 45 })
  tell()
  // Closed: what is left to send is the first tab's.
  tabs.pop().setState({ user: null, ready: false })
  clock += 1000
  land()
  await Promise.all(pushes)
  await settle()
  for (const S of everywhere()) expect([S.get('w1'), S.get('w2'), S.has('w3'), S.get('rest')]).toEqual(['mine', 'theirs', false, 45])
  expect(server.sent().length).toBeLessThan(20)
})

it('an edit saved in one tab is not lost when the other has no room for what it pulled, and both are closed (#453)', async () => {
  const whole = wire.answer
  wire.answer = async (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return whole(path, opts) }
  tabs[1].getState().update(S => { S.workouts[0].note = 'mine' })
  clock += 1000
  tell()
  there(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
  await withNoRoom(() => tabs[0].getState().pullState())
  for (const t of tabs.splice(0)) t.setState({ user: null, ready: false })
  for (const a of listening.splice(0)) window.removeEventListener(...a) // a closed tab hears nothing
  await openTab()
  wire.answer = whole
  await settle()
  for (const S of everywhere()) expect([S.get('w1'), S.get('w3')]).toEqual(['mine', 'new'])
})

it('what a tab without room pulled is not deleted when the other saves its copy alone', async () => {
  there(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
  await withNoRoom(() => tabs[0].getState().pullState())
  tabs[1].getState().update(S => { S.active = { id: 'a', start: 1, entries: [] } }) // no record: gym_records stays as it is
  tell()
  await settle()
  for (const S of everywhere()) expect(S.get('w3')).toBe('new')
  expect(server.sent().filter(c => c.deleted)).toEqual([])
})

describe('any order', () => {
  // VITE_SWEEP and VITE_SWEEP_FROM: more of them, and which.
  const N = Number(import.meta.env.VITE_SWEEP) || 20
  const from = Number(import.meta.env.VITE_SWEEP_FROM) || 0
  const seeds = Array.from({ length: N }, (_, i) => from + i + 1)
  it.each([...seeds.map(seed => [seed, '']), ...seeds.map(seed => [seed, ', with no room for a copy now and then'])])('each record ends as its last edit left it (%i%s)', async (seed, full) => {
    let x = seed
    const rnd = k => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % k }
    const whole = wire.answer
    const onWay = []
    wire.answer = (path, opts) => new Promise((resolve, reject) => {
      const lose = () => reject(new Error('offline'))
      onWay.push({ lose, go: async () => { const a = await whole(path, opts); onWay.push({ lose, go: async () => resolve(a) }) } })
    })
    let room = true
    const set = localStorage.setItem.bind(localStorage)
    if (full) vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (!room && k === 'gym_state_v1') throw new Error('full')
      set(k, v)
    })
    const last = new Map()
    let made = 2
    const edited = (S, mut) => {
      const was = shown(S())
      mut()
      const is = shown(S())
      for (const id of new Set([...was.keys(), ...is.keys()])) if (was.get(id) !== is.get(id)) last.set(id, is.get(id))
    }
    const change = (S, who, step) => {
      const w = S.workouts[rnd(S.workouts.length || 1)]
      const what = rnd(8)
      if (what > 5) S.restSec = 100 + step
      else if (!w || what === 0) S.workouts.push(workout('w' + ++made + who, who + step, '2026-12-1' + rnd(9)))
      else if (what === 1) S.workouts = S.workouts.filter(o => o !== w)
      else w.note = who + step
    }
    for (let i = 0; i < 50; i++) {
      clock += 20_000
      if (full) room = rnd(3) > 0
      const tab = tabs[rnd(2)]
      const act = rnd(12)
      // An edit is made on what the tab shows: it has heard of the other one by then.
      if (act < 3) { tell(); edited(() => tab.getState().S, () => tab.getState().update(S => change(S, 'here', i))) }
      else if (act === 3) void tab.getState().pushState()
      else if (act === 4) void tab.getState().pullState()
      else if (act < 10 && onWay.length) {
        const [m] = onWay.splice(rnd(onWay.length), 1)
        if (rnd(6)) await m.go()
        else m.lose()
      } else if (act >= 10) edited(() => server.doc(), () => there(S => change(S, 'there', i)))
      await flush()
      if (rnd(3)) tell()
      await flush()
    }
    while (onWay.length) { await onWay.shift().go(); await flush() }
    wire.answer = whole
    room = true
    await settle()
    const ends = everywhere()
    expect([...last].filter(([id, is]) => ends.some(S => S.get(id) !== is)).map(([id, is]) => [id, is, ...ends.map(S => S.get(id))])).toEqual([])
  })
})
