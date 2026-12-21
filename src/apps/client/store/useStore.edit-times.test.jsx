// @vitest-environment happy-dom

/* Which edit of a record counts when two devices edited it (#440, #443): the one made last, by the time of
   that very edit. This device's changes wait (no connection, an answer on its way or lost) while another
   device edits the same record, with a restart in between: the app loaded anew over what it saved. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { convertStateUnit } from '@forklift/core/units'

const clone = v => JSON.parse(JSON.stringify(v))
const lift = w => [{ id: 'bench', sets: [{ w, r: 5, done: true }] }]
const workout = (id, note, d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: lift(100), note })
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const recs = () => JSON.parse(localStorage.getItem('gym_records'))

let useStore, server, clock, skew
let link = 'up' // 'down': nothing arrives; 'deaf': it arrives, and the answer is lost; 'slow': the answer waits
let waiting = []
const store = () => useStore.getState()
const later = (ms = 10_000) => { clock += ms }

async function start() {
  vi.resetModules()
  ;({ useStore } = await import('./useStore.ts'))
  useStore.setState({ user: { id: 'me' }, ready: true })
}
/** The app closed and opened again. */
async function restart() {
  waiting = []
  useStore.setState({ user: null, ready: false }) // the old one is gone: nothing of it runs on
  await start()
}
const noRestart = async () => {}

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  skew = 0
  link = 'up'
  waiting = []
  vi.spyOn(Date, 'now').mockImplementation(() => clock + skew) // this device's; `clock` is the server's and the other's
  localStorage.clear()
  localStorage.setItem('gym_owner', 'me')
  let whole
  server = recordServer({ mockImplementation: f => { whole = f } },
    { ...clone(DEF), unit: 'kg', workouts: [workout('w1', 'first'), workout('w2', 'other', '2026-12-02')] })
  wire.answer = async (path, opts) => {
    if (link === 'down') throw new Error('offline')
    const post = opts?.method === 'POST'
    // As the server does: an edit cannot have been made after it arrived.
    const sent = post && { ...opts, body: JSON.stringify({ changes: JSON.parse(opts.body).changes.map(c => ({ ...c, at: Math.min(c.at, clock) })) }) }
    const a = { ...await whole(path, sent || opts), now: clock }
    if (link === 'deaf') throw new Error('offline')
    if (link === 'slow') return new Promise(resolve => { waiting.push(() => resolve(a)) })
    return a
  }
  await start()
  await store().pullState()
  await store().pushState()
  await store().pullState()
  server.posts.length = 0
  later()
})
afterEach(() => {
  vi.restoreAllMocks()
  useStore.setState({ user: null, ready: false })
  localStorage.clear()
})

/** An edit here, and the push that follows it. */
async function here(mut) {
  store().update(mut)
  await store().pushState()
  later()
}
/** An edit here with no push after it yet. */
const quietly = (mut) => { store().update(mut); later() }
function there(mut) {
  const S = server.doc()
  mut(S)
  server.write(S, clock)
  later()
}
const note = text => S => { S.workouts.find(w => w.id === 'w1').note = text }
const noteOther = text => S => { S.workouts.find(w => w.id === 'w2').note = text }
const rest = sec => S => { S.restSec = sec }
const drop = S => { S.workouts = S.workouts.filter(w => w.id !== 'w1') }

/** Connected again, everything sent and heard: both sides hold the same, and it stays so. */
async function settle() {
  link = 'up'
  for (let i = 0; i < 3; i++) await store().pullState()
  expect(store().unsyncedChanges().count).toBe(0)
  const doc = server.doc()
  expect([store().S.workouts, store().S.restSec, store().S.unit]).toEqual([doc.workouts, doc.restSec, doc.unit])
  expect(recs()).toMatchObject({ inflight: null, cursor: server.cursor() })
  expect(recs().edits ?? {}).toEqual({})
  const posts = server.posts.length
  await store().pullState()
  expect(server.posts.length).toBe(posts)
}
const w1 = () => store().S.workouts.find(w => w.id === 'w1')?.note

describe.each([['', noRestart], [', after a restart', restart]])('an edit made while an earlier one waits%s', (_, between) => {
  it('wins, being the last, though the earlier one lost', async () => {
    link = 'down'
    await here(note('3'))
    there(note('4'))
    await here(note('12'))
    await between()
    await settle()
    expect(w1()).toBe('12')
  })

  it('loses to a later one from another device, whatever else is edited here since', async () => {
    link = 'down'
    await here(note('3'))
    await here(note('12'))
    there(note('4'))
    await here(noteOther('mine'))
    await between()
    later()
    await settle()
    expect(w1()).toBe('4')
    expect(server.doc().workouts[1].note).toBe('mine')
  })

  it('does not bring back what another device deleted later', async () => {
    link = 'down'
    await here(note('3'))
    await here(note('12'))
    there(drop)
    await here(noteOther('mine'))
    await between()
    await settle()
    expect(w1()).toBeUndefined()
  })

  it('nor wins with the time of another edit when it was in no batch yet', async () => {
    link = 'down'
    await here(noteOther('mine'))
    quietly(note('12'))
    there(note('4'))
    quietly(noteOther('mine too'))
    await between()
    await settle()
    expect(w1()).toBe('4')
    expect(server.doc().workouts[1].note).toBe('mine too')
  })

  it('may be a deletion, or take one back', async () => {
    link = 'down'
    await here(note('3'))
    there(note('4'))
    await here(drop)
    await between()
    await settle()
    expect(w1()).toBeUndefined()

    link = 'down'
    await here(S => { S.workouts.unshift(workout('w1', 'again')) })
    there(noteOther('4'))
    await here(S => { S.workouts = S.workouts.filter(w => w.id !== 'w1') })
    await here(S => { S.workouts.unshift(workout('w1', 'and again')) })
    await between()
    await settle()
    expect([w1(), store().S.workouts.at(-1).note]).toEqual(['and again', '4'])
  })

  it('is not made by a unit switch from another device', async () => {
    link = 'down'
    await here(S => { note('3')(S); S.workouts[0].entries = lift(60) })
    there(S => { Object.assign(S, convertStateUnit(S, 'lb'), { unitSet: { at: clock, convert: true } }) })
    there(S => { note('4')(S); S.workouts[0].entries = lift(300) })
    await here(noteOther('mine'))
    await between()
    await settle()
    expect([store().S.unit, w1(), store().S.workouts[0].entries[0].sets[0].w]).toEqual(['lb', '4', 300])
  })

  it('stays the last one through a unit switch from another device', async () => {
    link = 'down'
    await here(note('3'))
    there(note('4'))
    there(S => { Object.assign(S, convertStateUnit(S, 'lb'), { unitSet: { at: clock, convert: true } }) })
    await here(note('12'))
    await between()
    await settle()
    expect([store().S.unit, w1(), Math.round(store().S.workouts[0].entries[0].sets[0].w)]).toEqual(['lb', '12', 221])
  })

  it('that puts the record back as it was is the last edit too (#443)', async () => {
    const before = store().S.restSec
    link = 'down'
    await here(rest(45))
    there(rest(60))
    await here(rest(before))
    await between()
    await settle()
    expect(store().S.restSec).toBe(before)
  })

  it('that puts it back loses to a later one, and both sides agree', async () => {
    link = 'down'
    await here(rest(45))
    await here(rest(DEF.restSec))
    there(rest(60))
    await here(noteOther('mine'))
    await between()
    await settle()
    expect(store().S.restSec).toBe(60)
  })

  it('and lands on what another device has: nothing is left to send', async () => {
    link = 'down'
    await here(rest(45))
    there(rest(60))
    await here(rest(60))
    await between()
    await settle()
    expect(store().S.restSec).toBe(60)
  })

  it('counts when the answer to the earlier one was lost, and the other device wrote on top', async () => {
    link = 'deaf'
    await here(note('3'))
    there(note('4'))
    link = 'down'
    await here(note('12'))
    await between()
    await settle()
    expect(w1()).toBe('12')
  })

  it('a new one, taken off again before the answer, stays off', async () => {
    link = 'deaf'
    await here(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
    there(S => { S.workouts.at(-1).note = 'seen elsewhere' })
    link = 'down'
    await here(S => { S.workouts = S.workouts.filter(w => w.id !== 'w3') })
    await between()
    await settle()
    expect(store().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
  })
})

it('an edit taken back while its push is on its way is judged by its own time (#443)', async () => {
  there(rest(60))
  clock -= 20_000 // the push below was made before theirs
  store().update(rest(45))
  clock += 20_000
  link = 'slow'
  const push = store().pushState()
  await flush()
  later()
  store().update(rest(DEF.restSec))
  link = 'up'
  waiting.shift()()
  await push
  await settle()
  expect(store().S.restSec).toBe(DEF.restSec)
})

it('a pull that lands while a taken back edit is on its way leaves it', async () => {
  link = 'down'
  await here(rest(45))
  there(rest(60))
  quietly(rest(DEF.restSec))
  link = 'slow'
  const push = store().pushState()
  await flush()
  waiting.shift()() // 45 lost
  await flush()
  link = 'up'
  waiting.shift()() // the pull that asks for what it lost to
  await push
  link = 'down'
  await store().pullState()
  await settle()
  expect(store().S.restSec).toBe(DEF.restSec)
})

it('an edit to what an older pull holds still counts against what was written after that pull', async () => {
  there(rest(60))
  link = 'slow'
  const pull = store().pullState()
  await flush()
  later()
  there(rest(45))
  link = 'down'
  quietly(rest(60))
  waiting.shift()()
  await pull
  await settle()
  expect(store().S.restSec).toBe(60)
})

// Two devices that each add a workout give both the same place, and one of them is then placed anew.
it('an item only placed anew does not win over an edit of it', async () => {
  link = 'down'
  quietly(S => { S.workouts.push(workout('w3', 'here', '2026-12-03')) })
  server.sendFrom(server.seen(), { ...server.doc(), workouts: [...server.doc().workouts, workout('w4', 'there', '2026-12-04')] }, clock)
  later()
  link = 'up'
  await store().pushState()
  link = 'deaf'
  await store().pullState()
  link = 'down'
  const w4 = server.recs.get('workout:w4')
  server.sendFrom(server.seen(), { ...server.doc(), workouts: server.doc().workouts.map(w => (w.id === 'w4' ? { ...w, note: 'edited there' } : w)) }, clock)
  expect(server.recs.get('workout:w4').version).toBe(w4.version + 1)
  later()
  await here(noteOther('mine'))
  await settle()
  expect(store().S.workouts.map(w => [w.id, w.note])).toContainEqual(['w4', 'edited there'])
})

it('adding, removing and moving: only what the user moved is edited', async () => {
  link = 'down'
  const noted = () => Object.keys(recs().edits).sort()
  quietly(S => { S.workouts.unshift(workout('w0', 'new')) })
  expect(noted()).toEqual(['workout:w0'])
  quietly(S => { S.workouts.shift() })
  expect(noted()).toEqual([])
  quietly(S => { S.workouts.reverse() })
  expect(noted()).toEqual(['workout:w1'])
  await settle()
  expect(store().S.workouts.map(w => w.id)).toEqual(['w2', 'w1'])
})

it('an edit taken back before it was ever sent is none: what another device chose is taken', async () => {
  link = 'down'
  there(rest(60))
  quietly(rest(45))
  quietly(rest(DEF.restSec))
  await settle()
  expect(store().S.restSec).toBe(60)
})

it('a record only mended on load is not an edit', async () => {
  link = 'down'
  await here(note('3'))
  there(note('4'))
  quietly(note('12'))
  const S = JSON.parse(localStorage.getItem('gym_state_v1'))
  S.workouts[0].entries = 'broken'
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  await restart()
  await settle()
  expect(w1()).toBe('4')
})

it('unchanged records stay the same objects, and nothing is noted for a tick in the running workout', async () => {
  const S = store().S
  quietly(rest(45))
  expect(Object.keys(recs().edits)).toEqual(['setting:restSec'])
  for (const f of ['workouts', 'routines', 'exWeights']) expect(store().S[f]).toBe(S[f])
  const saved = localStorage.getItem('gym_records')
  store().update(s => { s.active = { id: 'a', d: '2026-12-01', start: 1, entries: lift(50) } })
  expect(localStorage.getItem('gym_records')).toBe(saved)
  await store().pushState()
  for (const c of server.sent()) expect(Object.keys(c).sort()).toEqual(['at', 'baseVersion', 'data', 'id', 'kind', 'opId', 'ord', 'unit'])
  await settle()
})

it('an edit of another tab counts as one made since, with the push of this tab on its way', async () => {
  link = 'down'
  store().update(note('3'))
  there(note('4'))
  link = 'slow'
  const push = store().pushState()
  await flush()
  const first = useStore
  await start() // a second tab, over the same storage
  link = 'down'
  store().update(note('12'))
  link = 'up'
  waiting.shift()()
  await push
  first.setState({ user: null, ready: false })
  await settle()
  expect(w1()).toBe('12')
})

describe('a clock that is off', () => {
  it.each([-3_600_000, 3_600_000])('by %i ms still tells which edit was last', async off => {
    skew = off
    await store().pullState()
    link = 'down'
    await here(note('3'))
    there(note('4'))
    await here(note('12'))
    await settle()
    expect(w1()).toBe('12')
    link = 'down'
    await here(note('13'))
    await here(note('14'))
    there(note('5'))
    await restart()
    await settle()
    expect(w1()).toBe('5')
  })

  it.each([['pull', async () => {}], ['push', () => store().pushState()]])('put back a day while offline: the edits after that are still the last (first a %s)', async (_, first) => {
    link = 'down'
    await here(note('3'))
    there(note('4'))
    skew = -86_400_000
    await here(note('12'))
    await here(rest(45))
    await restart()
    link = 'up'
    await first()
    await settle()
    expect([w1(), store().S.restSec]).toEqual(['12', 45])
  })

  it('set right after an edit made while it was ahead: an edit made later elsewhere wins', async () => {
    link = 'down'
    skew = 86_400_000 // changed since the last answer
    await here(note('3'))
    await here(note('12'))
    there(note('4'))
    await restart()
    later()
    await settle()
    expect(w1()).toBe('4')
  })
})

describe('a clock put back', () => {
  it('by less than the time since the last answer, after another edit: the edits after that are still the last', async () => {
    later(3 * 3_600_000)
    link = 'down'
    await here(rest(45))
    there(rest(60))
    skew = -3_600_000
    await here(rest(75))
    await restart()
    await settle()
    expect(store().S.restSec).toBe(75)
  })

  it('a day, on a connection too slow to tell the time by', async () => {
    link = 'down'
    there(rest(60))
    skew = -86_400_000
    await here(rest(75))
    const quick = wire.answer
    wire.answer = async (...a) => { later(6_000); const r = await quick(...a); later(6_000); return r }
    link = 'up'
    await store().pushState()
    wire.answer = quick
    await settle()
    expect(store().S.restSec).toBe(75)
  })
})

it('a backup put in place is chosen then, also what of it was here already', async () => {
  link = 'down'
  await here(rest(45))
  const backup = clone(store().S)
  there(rest(60))
  store().replaceState({ ...backup, workouts: backup.workouts.slice(0, 1) }, true, { known: recs().known })
  later()
  await restart()
  await settle()
  expect(store().S.restSec).toBe(45)
})

it.each([['deleted', drop, undefined], ['edited', note('later'), 'later']])('a record only converted to a unit another device switched to loses to one %s meanwhile', async (_, mut, ends) => {
  there(S => { Object.assign(S, convertStateUnit(S, 'lb'), { unitSet: { at: clock, convert: true } }) })
  await here(note('mine')) // sent and answered, with nothing said of the switch
  const seen = server.seen(), at = clock
  const other = server.doc()
  mut(other) // on a device without a connection
  later()
  await store().pullState()
  await store().pullState()
  await restart()
  server.sendFrom(seen, other, at)
  await settle()
  expect([store().S.unit, w1()]).toEqual(['lb', ends])
})

describe.each([['', async () => {}], [', with a restart', restart]])('a unit switch elsewhere is no edit of what it converts%s', (_, between) => {
  const lbThere = () => there(S => { Object.assign(S, convertStateUnit(S, 'lb'), { unitSet: { at: clock, convert: true } }) })
  const shown = S => [S.unit, ...S.workouts.map(w => `${w.id} ${w.note} ${Math.round(w.entries[0].sets[0].w)}`)]
  /** What both sides hold in the end: the same, or both. */
  const ends = async () => {
    await between()
    await settle()
    expect(shown(server.doc())).toEqual(shown(store().S))
    return shown(store().S)
  }

  it.each([['waiting', async () => {}], ['made while another waited', () => here(rest(45))]])('an edit here from before it, %s, stays', async (_, first) => {
    link = 'down'
    await first()
    await here(note('corrected'))
    lbThere()
    expect(await ends()).toEqual(['lb', 'w1 corrected 221', 'w2 other 221'])
  })

  it('a deletion too', async () => {
    link = 'down'
    await here(drop)
    lbThere()
    expect(await ends()).toEqual(['lb', 'w2 other 221'])
  })

  it('an edit made there after it wins over an earlier one here', async () => {
    link = 'down'
    await here(note('corrected'))
    lbThere()
    there(note('later'))
    expect(await ends()).toEqual(['lb', 'w1 later 221', 'w2 other 221'])
  })

  it('also one made after the switch was read here, and before it was taken in', async () => {
    link = 'down'
    await here(note('corrected'))
    lbThere()
    link = 'slow'
    const pull = store().pullState()
    await flush()
    later()
    link = 'up'
    there(note('later'))
    waiting.shift()()
    await pull
    expect(await ends()).toEqual(['lb', 'w1 later 221', 'w2 other 221'])
  })

  it.each([['edit', note('later'), ['w1 later 221', 'w2 other 221']], ['deletion', drop, ['w2 other 221']]])('also a later %s sent only after the switch was taken in here', async (_, mut, left) => {
    link = 'down'
    await here(note('corrected'))
    lbThere()
    const [seen, S, at] = [server.seen(), server.doc(), clock]
    mut(S)
    later(60_000)
    link = 'up'
    await store().pullState()
    server.sendFrom(seen, S, at)
    expect(await ends()).toEqual(['lb', ...left])
  })

  it('also one made there before it, sent along with it', async () => {
    link = 'down'
    await here(note('corrected'))
    const S = server.doc()
    note('later')(S)
    server.write(Object.assign(S, convertStateUnit(S, 'lb'), { unitSet: { at: clock, convert: true } }), clock)
    later()
    expect(await ends()).toEqual(['lb', 'w1 later 221', 'w2 other 221'])
  })

  it('the last edit here stays when the answer to the one before it was lost', async () => {
    link = 'deaf'
    await here(note('one'))
    link = 'down'
    quietly(note('two'))
    lbThere()
    expect(await ends()).toEqual(['lb', 'w1 two 221', 'w2 other 221'])
  })

  it('a new one taken off again stays off, when the answer to its first push was lost', async () => {
    link = 'deaf'
    await here(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
    link = 'down'
    quietly(S => { S.workouts = S.workouts.filter(w => w.id !== 'w3') })
    lbThere()
    expect(await ends()).toEqual(['lb', 'w1 first 221', 'w2 other 221'])
  })

  it('an edit here stays through a second one, back to the unit before', async () => {
    link = 'down'
    await here(note('corrected'))
    lbThere()
    link = 'up'
    // The switch is taken in, and the push after it does not arrive.
    const whole = wire.answer
    wire.answer = (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return whole(path, opts) }
    await store().pullState()
    wire.answer = whole
    there(S => { Object.assign(S, convertStateUnit(S, 'kg'), { unitSet: { at: clock, convert: true } }) })
    expect(await ends()).toEqual(['kg', 'w1 corrected 100', 'w2 other 100'])
  })

  it.each(['kg', 'lb'])('an edit here from before it stays with an exercise that is always in %s', async unit => {
    there(S => { S.exUnit = { bench: { unit, _ts: 1 } } })
    await store().pullState()
    link = 'deaf'
    await here(note('one'))
    link = 'down'
    quietly(note('two'))
    quietly(noteOther('mine'))
    lbThere()
    await ends()
    expect(store().S.workouts.map(w => w.note)).toEqual(['two', 'mine'])
  })

  it('an edit made after it stays, also when there was no room for its time', async () => {
    link = 'down'
    lbThere()
    const set = localStorage.setItem.bind(localStorage)
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => { if (k === 'gym_records') throw new Error('full'); set(k, v) })
    quietly(note('corrected'))
    expect(full.mock.calls.some(([k]) => k === 'gym_records')).toBe(true)
    full.mockRestore()
    expect(await ends()).toEqual(['lb', 'w1 corrected 221', 'w2 other 221'])
  })

  it('an edit taken back while its push waited for an answer stays taken back', async () => {
    link = 'deaf'
    await here(note('one'))
    link = 'down'
    quietly(note('first'))
    lbThere()
    expect(await ends()).toEqual(['lb', 'w1 first 221', 'w2 other 221'])
  })

  describe('a record sent in the old unit after it, and converted here since', () => {
    /** It is sent, the switch is taken in, and the push after that does not get through. */
    async function sentThenConverted(mut) {
      server.anyUnit = true // or it would not have been written
      lbThere()
      link = 'slow'
      store().update(mut)
      const push = store().pushState()
      await flush()
      waiting.shift()()
      await push
      later()
      const pull = store().pullState()
      await flush()
      link = 'down'
      waiting.shift()()
      await pull
    }
    /** The other device's change of one record, on the version there is. */
    async function sends(key, change) {
      const { kind, id, version, ord, data } = server.recs.get(key)
      link = 'up'
      await wire.answer('/api/gym/sync', { method: 'POST', body: JSON.stringify({ changes: [{ opId: 'theirs' + version, kind, id, baseVersion: version, at: clock, ord, data, ...change }] }) })
      later()
    }

    it.each([['only placed anew', 0, 1, ['w1 first 221', 'w2 other 221', 'w3 new 221']], ['moved', undefined, -5, ['w3 new 221', 'w1 first 221', 'w2 other 221']]])('%s there: in that place, and converted', async (_n, at, by, list) => {
      await sentThenConverted(S => { S.workouts.push(workout('w3', 'new', '2026-12-03')) })
      await sends('workout:w3', { ord: server.recs.get('workout:w3').ord + by, ...(at === 0 && { at }) })
      expect(await ends()).toEqual(['lb', ...list])
    })

    it('chosen there with the very same number: it stays that', async () => {
      await sentThenConverted(S => { S.targetW = 80 })
      await sends('setting:targetW', { data: 176.4 })
      await sends('setting:targetW', { data: 80 })
      await ends()
      expect([store().S.targetW, server.doc().targetW]).toEqual([80, 80])
    })
  })

  it('switched here and back meanwhile, everything is in the unit chosen last', async () => {
    link = 'down'
    await store().setUnit('lb')
    later()
    lbThere()
    await store().setUnit('kg')
    later()
    expect(await ends()).toEqual(['kg', 'w1 first 100', 'w2 other 100'])
  })

  it('switched here and back with nothing switched there, an edit made there stays', async () => {
    link = 'down'
    await store().setUnit('lb')
    later()
    there(note('theirs'))
    await store().setUnit('kg')
    later()
    expect(await ends()).toEqual(['kg', 'w1 theirs 100', 'w2 other 100'])
  })
})

it('of more converted records than one push takes, each loses to an edit made elsewhere', async () => {
  there(S => { for (let i = 0; i < 700; i++) S.workouts.push(workout('x' + i, 'old', '2026-11-01')) })
  await store().pullState()
  const seen = server.seen(), at = clock
  const other = server.doc()
  for (const w of other.workouts) if (w.id === 'x10' || w.id === 'x650') w.note = 'later'
  later()
  await here(rest(45))
  there(S => { Object.assign(S, convertStateUnit(S, 'lb'), { unitSet: { at: clock, convert: true } }) })
  // The switch alone has come through: the workouts here are the ones to convert.
  for (const r of server.recs.values()) if (r.kind === 'workout') Object.assign(r, { ...seen.find(o => o.id === r.id), seq: r.seq, version: 1, at: 0 })
  await store().pullState()
  await store().pushState()
  server.sendFrom(seen, other, at)
  await settle()
  expect(['x10', 'x650'].map(id => store().S.workouts.find(w => w.id === id).note)).toEqual(['later', 'later'])
})

it('a unit switched and switched back before the first push was answered keeps its time', async () => {
  link = 'slow'
  const push = store().setUnit('lb')
  await flush()
  later()
  link = 'down'
  void store().setUnit('kg')
  later()
  there(note('later'))
  quietly(rest(45))
  link = 'up'
  waiting.shift()()
  await push
  await settle()
  expect(w1()).toBe('later')
})

it('a time there was no room for is saved once there is', async () => {
  link = 'down'
  const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full') })
  await here(note('mine'))
  set.mockRestore()
  there(note('later'))
  store().update(S => { S.active = { id: 'a', d: '2026-12-01', start: 1, entries: [] } })
  await restart()
  await settle()
  expect(w1()).toBe('later')
})

it('nothing done in the tour touches the times of the real edits', async () => {
  link = 'down'
  await here(rest(45))
  const saved = localStorage.getItem('gym_records')
  await store().enterTourSandbox()
  store().setUnit('lb')
  store().update(rest(75))
  expect(localStorage.getItem('gym_records')).toBe(saved)
  store().leaveTourSandbox()
  await settle()
  expect(store().S.restSec).toBe(45)
})

// What the version before kept says nothing of when a record was edited.
describe('a phone that updates with changes not sent', () => {
  async function update() {
    const { edits: _, ...old } = recs()
    localStorage.setItem('gym_records', JSON.stringify(old))
    await restart()
  }

  it('sends them, and they win over what is older', async () => {
    link = 'down'
    there(note('4'))
    quietly(note('12'))
    await update()
    await settle()
    expect(w1()).toBe('12')
  })

  it('as made when the copy was last changed, not when it was updated', async () => {
    link = 'down'
    quietly(note('12'))
    there(note('4'))
    await update()
    await here(noteOther('mine'))
    await settle()
    expect(w1()).toBe('4')
  })

  it('and one made while an earlier one waited is not lost', async () => {
    link = 'down'
    await here(note('3'))
    there(note('4'))
    await here(note('12'))
    await update()
    await settle()
    expect(w1()).toBe('12')
  })

  it('a deletion included', async () => {
    link = 'down'
    await here(note('3'))
    there(note('4'))
    await here(drop)
    await update()
    await settle()
    expect(w1()).toBeUndefined()
  })
})

// All of it in orders nobody thought of. Every edit has a time of its own, so what each record ends as is
// known: what the last edit of it left, whichever device that was made on.
describe('any order', () => {
  async function play(seed, { restarts = false, clocks = false } = {}) {
    let x = seed
    const rnd = k => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % k }
    const whole = wire.answer
    const onWay = []
    wire.answer = (path, opts) => new Promise((resolve, reject) => {
      const lose = () => reject(new Error('offline'))
      onWay.push({ lose, go: async () => {
        const a = await whole(path, opts)
        if (seed % 2 && a.records) {
          const records = a.records.slice(0, 2)
          Object.assign(a, { records, more: a.records.length > 2, cursor: records.at(-1)?.seq ?? a.cursor })
        }
        onWay.push({ lose, go: async () => resolve(a) })
      } })
    })
    const last = new Map() // what the last edit of each record left, or what it may have been
    const all = new Map()
    const shown = S => new Map([...S.workouts.map(w => [w.id, w.note]), ['rest', S.restSec]])
    let made = 2
    const edited = (mut, S, who) => {
      const was = shown(S())
      mut()
      const is = shown(S())
      for (const id of new Set([...was.keys(), ...is.keys()])) {
        if (was.get(id) === is.get(id)) continue
        all.set(id, [...(all.get(id) ?? [was.get(id)]), is.get(id)])
        // Taken back here before it was ever sent, an edit is none: then one before it counts.
        const e = recs().edits[id === 'rest' ? 'setting:restSec' : 'workout:' + id]
        const none = who === 'here' && !e
        last.set(id, none ? all.get(id) : [is.get(id)])
      }
    }
    const change = (S, who, step) => {
      const w = S.workouts[rnd(S.workouts.length || 1)]
      const what = rnd(8)
      if (what > 5) S.restSec = [DEF.restSec, 45, 60][rnd(3)]
      else if (!w || what === 0) S.workouts.push(workout('w' + ++made + who, who + step, '2026-12-1' + rnd(9)))
      else if (what === 1) S.workouts = S.workouts.filter(o => o !== w)
      else w.note = who + step
    }
    for (let i = 0; i < 60; i++) {
      clock += 20_000 // an answer is so late that it says nothing of the clock (clockOffset)
      const act = rnd(restarts ? 13 : 12)
      if (act < 3) edited(() => store().update(S => change(S, 'here', i)), () => store().S, 'here')
      else if (act === 3) void store().pushState()
      else if (act === 4) void store().pullState()
      else if (act < 10 && onWay.length) {
        const [m] = onWay.splice(rnd(onWay.length), 1)
        if (rnd(6)) await m.go()
        else m.lose()
      } else if (act === 10 || act === 11) {
        edited(() => { const S = server.doc(); change(S, 'there', i); server.sendFrom(server.seen(), S, clock) }, () => server.doc(), 'there')
      } else if (act === 12 && rnd(2)) {
        onWay.length = 0
        await restart()
      }
      if (clocks && !rnd(15)) skew = [0, 3_600_000, -3_600_000][rnd(3)]
      await flush()
    }
    while (onWay.length) { await onWay.shift().go(); await flush() }
    wire.answer = whole
    later()
    await settle()
    const ends = shown(store().S)
    // The records that ended as something else than their last edit left them.
    return [...last].filter(([id, may]) => !may.includes(ends.get(id))).map(([id, may]) => ({ id, may, is: ends.get(id) }))
  }
  const N = Number(import.meta.env.VITE_SWEEP) || 20
  const from = Number(import.meta.env.VITE_SWEEP_FROM) || 0
  const seeds = Array.from({ length: N }, (_, i) => from + i + 1)

  it.each(seeds)('each record ends as its last edit left it (%i)', async seed => expect(await play(seed)).toEqual([]))
  it.each(seeds.slice(0, N / 4))('with restarts in between (%i)', async seed => expect(await play(seed, { restarts: true })).toEqual([]))
  it.each(seeds)('and both sides agree whatever the clock does (%i)', async seed => expect(await play(seed, { clocks: true })).toBeDefined())
})
