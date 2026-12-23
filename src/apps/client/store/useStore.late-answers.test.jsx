// @vitest-environment happy-dom

/* Answers that reach the device late, or never (#435). One call runs at a time, so no two answers cross, but an edit can
   be made while one is on its way, and that answer was read before the edit. Here every request reaches the server as it
   is made and its answer waits until the test lets it in, so each order happens every time. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { recordServer } from './record-server.test-helper.js'
import { convertStateUnit } from '@forklift/core/units'

const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, note, d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [], ...(note ? { note } : {}) })
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const store = () => useStore.getState()
const note = (id = 'w1') => store().S.workouts.find(w => w.id === id)?.note
const edit = (id, text) => store().update(s => { s.workouts.find(w => w.id === id).note = text })
const drop = id => store().update(s => { s.workouts = s.workouts.filter(w => w.id !== id) })
const restore = () => store().update(s => { s.workouts.unshift(workout('w1', 'first')) })

let server, uid, n = 0
let held = null // the answers waiting, while they are held: { let: in it goes, lose: it never arrives }
/** The call under way: there is never more than one. */
const next = () => { expect(held.length).toBe(1); return held.pop() }
const letIn = async (c) => { c.let(); await flush() }
// Another device: its edit is on the server at once, later than any made here so far.
const elsewhere = (mut, at = Date.now() + 1000) => { const S = server.doc(); mut(S); server.write(S, at) }
const noteElsewhere = (text, id = 'w1') => elsewhere(S => { S.workouts.find(w => w.id === id).note = text })

/** Everything answered at once again, and the two sides level: what each of them shows is then for good. */
async function settle() {
  const waiting = held || []
  held = null
  for (const c of waiting) c.let()
  await flush()
  for (let i = 0; i < 3; i++) { await store().pushState(); await store().pullState() }
  await flush()
  expect(store().unsyncedChanges().count).toBe(0)
  expect(store().S.workouts).toEqual(server.doc().workouts)
  const posts = server.posts.length
  await store().pullState()
  expect(server.posts.length).toBe(posts)       // and it stays settled
  expect(server.calls.at(-1).since).toBe(server.cursor()) // asking only for what is new
}

const realNow = Date.now
beforeEach(async () => {
  // Two edits are never in the same millisecond, as they can't be when a person makes them: the later one is the one to count.
  let last = 0
  vi.spyOn(Date, 'now').mockImplementation(() => (last = Math.max(realNow(), last + 1)))
  localStorage.clear()
  held = null
  uid = 'late-' + ++n
  api.mockReset()
  server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [workout('w1', 'first'), workout('w2', 'other', '2026-12-02')] })
  const answer = api.getMockImplementation()
  api.mockImplementation(async (path, opts) => {
    const a = await answer(path, opts)
    if (!held) return a
    return new Promise((resolve, reject) => {
      held.push({ let: () => resolve(a), lose: () => reject(new Error('offline')) })
    })
  })
  useStore.setState({ S: { ...clone(DEF), unit: 'kg' }, user: { id: uid }, ready: true })
  await store().pullState()
  await store().pushState()
  await store().pullState()
  server.posts.length = 0
  held = []
})
afterEach(() => {
  vi.restoreAllMocks()
  held = null
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false })
})

/** A call that has been read on the server, `w1` in it as another device left it, its answer still on its way. */
async function slowAnswer(mut = S => { S.workouts.find(w => w.id === 'w1').note = 'second' }) {
  elsewhere(mut, Date.now() - 1000)
  void store().pullState()
  await flush()
  return next()
}
/** What was changed here, on the server and answered. */
async function pushed() {
  void store().pushState()
  await flush()
  while (held.length) await letIn(next())
}

/** Edits the server took and whose answer never came. */
async function lostPush() {
  void store().pushState()
  await flush()
  next().lose()
  await flush()
}
/** A call that never reached the server. */
async function unsent() {
  const answer = api.getMockImplementation()
  api.mockImplementation(async () => { throw new Error('offline') })
  await store().pushState()
  api.mockImplementation(answer)
}
/** A sync answered at once, from its first call to its last. */
async function pulled() {
  held = null
  await store().pullState()
}

describe('an answer that was read before an edit made here', () => {
  it('leaves the edit as it is, and that goes with the next call', async () => {
    const answer = await slowAnswer()
    edit('w1', 'mine')
    void store().pushState() // waits for the one under way
    await flush()
    expect(held).toEqual([])
    const w1 = store().S.workouts.find(w => w.id === 'w1')
    await letIn(answer)
    expect(note()).toBe('mine')
    expect(store().S.workouts.find(w => w.id === 'w1')).toBe(w1)
    await letIn(next())
    expect(store().unsyncedChanges().count).toBe(0)
    await settle()
    expect(note()).toBe('mine')
  })

  it('still brings the other records', async () => {
    const answer = await slowAnswer(S => { S.workouts[0].note = 'second'; S.workouts[1].note = 'news' })
    edit('w1', 'mine')
    await letIn(answer)
    expect([note('w1'), note('w2')]).toEqual(['mine', 'news'])
    await settle()
  })

  it('does not bring back a record deleted here meanwhile', async () => {
    const answer = await slowAnswer()
    drop('w1')
    await letIn(answer)
    expect(store().S.workouts.map(w => w.id)).toEqual(['w2'])
    await settle()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w2'])
  })

  it('nor one made here just before', async () => {
    store().update(s => { s.workouts.push(workout('w3', 'new', '2026-12-03')) })
    void store().pushState()
    await flush()
    drop('w3')
    await letIn(next())
    expect(store().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    await settle()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
  })

  // What was sent is confirmed by the answer, and what was done here since then is on top of it.
  it.each([
    ['a deletion taken back, answered', () => drop('w1'), () => restore(), true, 'first'],
    ['a deletion taken back, unheard', () => drop('w1'), () => restore(), false, 'first'],
    ['an edit taken back, answered', () => edit('w1', 'mine'), () => edit('w1', 'first'), true, 'first'],
    ['an edit taken back, unheard', () => edit('w1', 'mine'), () => edit('w1', 'first'), false, 'first'],
    ['an edit on to what they chose too', () => edit('w1', 'mine'), () => edit('w1', 'second'), true, 'second'],
  ])('and what was done here after an edit was sent stays: %s', async (_, first, then, answered, now) => {
    elsewhere(S => { S.workouts[0].note = 'second' }, Date.now() - 1000)
    first()
    void store().pushState()
    await flush()
    const push = next()
    then()
    if (answered) push.let()
    else push.lose()
    await flush()
    expect(note()).toBe(now)
    await settle()
    expect(note()).toBe(now)
  })

  it('takes a record deleted here and made again elsewhere', async () => {
    drop('w1')
    await pushed()
    elsewhere(S => { S.workouts.unshift(workout('w1', 'again')) })
    void store().pullState()
    await flush()
    await letIn(next())
    expect(note()).toBe('again')
    await settle()
  })

  // Its versions start lower again: what it holds is still the server's to say.
  it('takes a lower version from a server put back from a backup', async () => {
    for (const text of ['a', 'b', 'c']) { edit('w1', text); await pushed() }
    const w1 = server.recs.get('workout:w1')
    server.recs.set('workout:w1', { ...w1, version: 2, seq: server.cursor() + 1, data: workout('w1', 'restored') })
    await pulled()
    expect(note()).toBe('restored')
  })
})

describe('an answer that meets an edit not on the server yet', () => {
  it('keeps the edit, and the server decides', async () => {
    const answer = await slowAnswer()
    edit('w1', 'mine')
    await letIn(answer)
    expect(note()).toBe('mine')
    await settle()
    expect(note()).toBe('mine')
  })

  // The answer is lost, and the edit goes again later, with the time it had: it loses to what was written on top of it.
  it('brings the later edit made elsewhere on top of one whose answer was lost', async () => {
    edit('w1', 'mine')
    await lostPush()
    noteElsewhere('theirs, later')
    await pulled()
    await settle()
    expect(note()).toBe('theirs, later')
  })

  it('takes its deletion there too', async () => {
    edit('w1', 'mine')
    await lostPush()
    elsewhere(S => { S.workouts.shift() })
    await pulled()
    await settle()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w2'])
  })

  it('keeps an edit taken back after its push landed unheard', async () => {
    edit('w1', 'mine')
    await lostPush()
    edit('w1', 'first')
    await lostPush()
    await pulled()
    expect(note()).toBe('first')
    await settle()
    expect(note()).toBe('first')
  })

  it('but not over what was written on top of it elsewhere, whatever else was edited here since', async () => {
    edit('w1', 'mine')
    await lostPush()
    edit('w1', 'first')
    await lostPush()
    noteElsewhere('theirs, later')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000)
    edit('w2', 'something else')
    await lostPush()
    await pulled()
    await settle()
    vi.restoreAllMocks()
    expect(note()).toBe('theirs, later')
  })

  it('keeps a workout put back after its deletion landed unheard', async () => {
    const w1 = store().S.workouts[0]
    drop('w1')
    await lostPush()
    store().update(s => { s.workouts.unshift(clone(w1)) })
    await lostPush()
    await pulled()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    await settle()
    expect(note()).toBe('first')
  })

  it('keeps a new workout deleted again after it landed unheard', async () => {
    store().update(s => { s.workouts.push(workout('w3', 'new', '2026-12-03')) })
    await lostPush()
    drop('w3')
    await lostPush()
    await pulled()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    await settle()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
  })
})

describe('the first sync of a profile', () => {
  it('leaves what was made and edited here while its answer was on its way', async () => {
    held = null
    localStorage.clear()
    server = recordServer(api, null)
    const answer = api.getMockImplementation()
    let open
    api.mockImplementationOnce(async (...a) => { const got = await answer(...a); await new Promise(r => { open = r }); return got })
    useStore.setState({ S: { ...clone(DEF), unit: 'kg' }, user: { id: uid + '-new' }, ready: true })
    const pull = store().pullState()
    await flush()
    store().update(s => { s.workouts.push(workout('w1', 'one')) })
    void store().pushState()
    edit('w1', 'two')
    open()
    await pull
    expect(note()).toBe('two')
    await settle()
    expect(note()).toBe('two')
  })
})

describe('an edit answered, or sent again, late', () => {
  // #322: what a unit switch converts is not edited by that, though another edit here came after theirs.
  it.each([true, false])('a change that lost and was only converted since stays lost (it had arrived: %s)', async arrived => {
    const lift = w => [{ id: 'bench', sets: [{ w, r: 5, done: true }] }]
    let clock = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    noteElsewhere('before', 'w1')
    store().update(s => { s.workouts[0].entries = lift(100) })
    if (arrived) await lostPush()
    else await unsent()
    clock += 5000
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at: clock, convert: true } }, clock)
    clock += 5000
    elsewhere(S => { Object.assign(S.workouts[0], { entries: lift(300), note: 'theirs, last' }) }, clock)
    clock += 5000
    edit('w2', 'something else')
    await unsent()
    await pulled()
    await settle()
    vi.restoreAllMocks()
    expect([store().S.unit, note(), store().S.workouts[0].entries[0].sets[0].w]).toEqual(['lb', 'theirs, last', 300])
  })

  it('an old answer does not bring back what was deleted elsewhere since', async () => {
    noteElsewhere('theirs')
    edit('w1', 'mine')
    await lostPush()
    edit('w1', 'first')
    await lostPush()
    elsewhere(S => { S.workouts.shift() })
    await pulled()
    await settle()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w2'])
  })

  it('an edit made after the first push of a new profile stays, its answer lost', async () => {
    held = null
    localStorage.clear()
    api.mockReset()
    server = recordServer(api, null)
    const answer = api.getMockImplementation()
    useStore.setState({ S: { ...clone(DEF), unit: 'kg', workouts: [workout('w1', 'one')] }, user: { id: uid + '-new' }, ready: true })
    api.mockImplementation(async (path, opts) => {
      const a = await answer(path, opts)
      if (opts?.method === 'POST') throw new Error('offline')
      return a
    })
    await store().pushState()
    edit('w1', 'two')
    await store().pushState()
    api.mockImplementation(answer)
    await store().pullState()
    await settle()
    expect(note()).toBe('two')
  })

  it('an edit sent again does not go over the later one of the same words', async () => {
    noteElsewhere('theirs')
    edit('w1', 'same')
    await lostPush()
    noteElsewhere('same')
    await pulled()
    await settle()
    expect(note()).toBe('same')
  })
})

// Everything above in orders nobody thought of: a request may also reach the server late, and either way be lost.
describe('any order', () => {
  /** `steps` random ones; `others`: another device edits too. Returns this device's workouts as last left here. */
  async function play(seed, others) {
    let x = seed
    const rnd = k => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % k }
    const pick = list => list[rnd(list.length)]
    const wire = [] // requests and answers on their way
    const whole = api.getMockImplementation()
    // Two records to a page on every other seed, and few different notes, so that both sides often agree.
    if (seed % 2) server.page = 2
    held = null
    api.mockImplementation((path, opts) => new Promise((resolve, reject) => {
      const lose = () => reject(new Error('offline'))
      wire.push({ lose, go: async () => {
        const a = await whole(path, opts)
        wire.push({ lose, go: async () => resolve(a) })
      } })
    }))
    let clock = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    let made = 2
    const change = (S, who, step) => {
      const w = pick(S.workouts)
      const what = rnd(7)
      if (what === 5) S.workouts.reverse()
      else if (what === 6) S.restSec = pick([DEF.restSec, 45, 60])
      else if (!w || what === 0) S.workouts.push(workout('w' + ++made + who, who + step, '2026-12-1' + rnd(9)))
      else if (what === 1) S.workouts = S.workouts.filter(o => o !== w)
      else w.note = what === 2 ? 'first' : pick(['a', 'b', who + step])
    }
    for (let i = 0; i < 60; i++) {
      clock += 1000
      const act = rnd(others ? 10 : 8)
      if (act < 2) store().update(S => change(S, 'here', i))
      else if (act === 2) void store().pushState()
      else if (act === 3) void store().pullState()
      else if (act < 8 && wire.length) {
        const [m] = wire.splice(rnd(wire.length), 1)
        if (rnd(6)) await m.go()
        else m.lose()
      } else if (act >= 8) elsewhere(S => change(S, 'there', i), clock)
      await flush()
    }
    const last = clone([store().S.workouts, store().S.restSec])
    while (wire.length) { await wire.shift().go(); await flush() }
    api.mockImplementation(whole)
    await settle()
    vi.restoreAllMocks()
    return last
  }
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1)

  it.each(seeds)('two devices end up with the same records (%i)', async seed => {
    await play(seed, true)
    expect(store().S.restSec).toBe(server.doc().restSec)
  })

  it.each(seeds)('nothing done on the only device is undone (%i)', async seed => {
    expect(await play(seed, false)).toEqual([store().S.workouts, store().S.restSec])
  })
})
