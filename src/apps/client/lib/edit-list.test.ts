import { describe, expect, it } from 'vitest'
import {
  allAgain,
  confirm,
  countWaiting,
  noteEdits,
  noteUnknown,
  sameData,
  takeRecords,
  toSend,
  type Edit,
  type Marks,
  type TimedRecord
} from './edit-list.ts'
import { hashOf } from './set-aside.ts'

const [W1, W2] = [
  { id: 'w1', d: '2026-12-01', entries: [] },
  { id: 'w2', d: '2026-12-02', entries: [] }
]
const doc = () => ({
  unit: 'kg',
  workouts: [W1, W2],
  routines: [{ id: 'r1', name: 'Push' }],
  exWeights: { squat: { w: 100 } },
  active: { id: 'running' },
  _ts: 5
})
type Doc = ReturnType<typeof doc>
const none = (): Marks => ({ confirmed: {}, pending: {} })
const NOBODY: ReadonlySet<string> = new Set()
/** In step with a server that has all of `S`, last edited at 10. */
function inStep(S: object): Marks {
  const m = none()
  noteEdits({}, S as Record<string, unknown>, m, 10)
  confirm(m, toSend(S as Record<string, unknown>, m, Infinity).edits, NOBODY)
  return m
}
const rec = (over: Partial<TimedRecord> & Pick<TimedRecord, 'kind' | 'id'>): TimedRecord => ({
  at: 20,
  deleted: false,
  data: null,
  ord: null,
  movedAt: null,
  ...over
})
const sent = (S: object, m: Marks) => toSend(S as Record<string, unknown>, m, Infinity).edits
const take = <S extends object>(S: S, m: Marks, records: TimedRecord[]) =>
  takeRecords(S, m, records, { confirmed: m.confirmed, pending: m.pending })
const ids = (S: object) => (S as Doc).workouts.map(w => w.id)

describe('what is edited here', () => {
  it('waits as the records it touched, each with its time, and nothing else does', () => {
    const S = doc()
    const m = inStep(S)
    const next = {
      ...S,
      workouts: [{ id: 'w0', d: '2026-11-30', entries: [] }, { ...W1, note: 'x' }, W2],
      routines: [],
      active: { id: 'other' }
    }
    noteEdits(S, next, m, 50)
    expect(sent(next, m)).toEqual([
      { kind: 'workout', id: 'w0', at: 50, data: next.workouts[0], ord: -1, movedAt: 50 },
      { kind: 'workout', id: 'w1', at: 50, data: next.workouts[1], ord: 0, movedAt: 10 },
      { kind: 'routine', id: 'r1', at: 50, deleted: true, ord: 0, movedAt: 10 }
    ])
  })

  it('is always later than what it was made on, whatever the clock says', () => {
    const S = doc()
    const m = inStep(S)
    const next = { ...S, routines: [{ id: 'r1', name: 'Pull' }] }
    noteEdits(S, next, m, 3) // the clock was put back
    expect(m.pending['routine:r1']?.at).toBe(11)
    noteEdits(next, S, m, 3)
    expect(m.pending['routine:r1']?.at).toBe(12)
  })

  it('in another order, only the place of what moved is edited', () => {
    const S = doc()
    const m = inStep(S)
    const next = { ...S, workouts: [...S.workouts].reverse() }
    noteEdits(S, next, m, 50)
    const moved = Object.values(m.pending)
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({ at: 10, movedAt: 50 })
  })

  it('a setting that is there no more is deleted, and one that holds nothing is not sent as null', () => {
    const S = { ...doc(), sound: true as boolean | undefined }
    const m = inStep(S)
    const next = { ...S, sound: undefined, sessionTargets: undefined }
    noteEdits(S, next, m, 50)
    // #502: after a workout without a target, `sessionTargets` went out as a setting with `data: null`.
    expect(sent(next, m)).toEqual([{ kind: 'setting', id: 'sound', at: 50, deleted: true }])
    confirm(m, sent(next, m), NOBODY)
    noteEdits(next, doc(), m, 60) // and only once
    expect(countWaiting(m)).toBe(0)
  })

  it('the unit is no edit', () => {
    const S = doc()
    const m = inStep(S)
    noteEdits(S, { ...S, unit: 'lb', unitSet: { at: 1, convert: true } }, m, 50)
    expect(countWaiting(m)).toBe(0)
  })

  it('a copy the server never heard of goes as edited by nobody, its defaults not at all', () => {
    const S = { ...doc(), restSec: 90, sound: false }
    const m = none()
    noteUnknown(S, m, { restSec: 90, sound: true })
    expect(sent(S, m).map(e => [e.id, e.at])).toEqual([
      ['w1', 0],
      ['w2', 0],
      ['r1', 0],
      ['exWeights:squat', 0],
      ['sound', 0]
    ])
  })
})

describe('what is sent', () => {
  it('is the record as it is now, a part at a time', () => {
    const S = doc()
    const m = inStep(S)
    const next = { ...S, routines: [], exWeights: { squat: { w: 105 } } }
    noteEdits(S, next, m, 50)
    expect(toSend(next, m, 1).edits).toHaveLength(1)
    expect(toSend(next, m, 2).edits).toHaveLength(2)
  })

  it('waits on when it was edited since, or refused', () => {
    const S = doc()
    const m = inStep(S)
    const one = { ...S, routines: [{ id: 'r1', name: 'one' }], exWeights: { squat: { w: 105 } } }
    noteEdits(S, one, m, 50)
    const first = sent(one, m)
    const two = { ...one, routines: [{ id: 'r1', name: 'two' }] }
    noteEdits(one, two, m, 60)
    confirm(m, first, new Set(['map_entry:exWeights:squat']))
    expect(m.confirmed['routine:r1']?.at).toBe(50)
    expect(m.pending['routine:r1']?.at).toBe(60)
    expect(m.pending['map_entry:exWeights:squat']?.at).toBe(50)
  })

  it('and is not there though nobody deleted it, says so and deletes nothing', () => {
    const S = doc()
    const m = inStep(S)
    const next = { ...S, routines: [{ id: 'r1', name: 'Pull' }] }
    noteEdits(S, next, m, 50)
    expect(toSend({ ...next, routines: [] }, m, Infinity)).toEqual({ edits: [], lost: ['routine:r1'] })
  })
})

describe('what the server answers', () => {
  it('is taken, but not over a later edit that waits here', () => {
    const S = doc()
    const m = inStep(S)
    const mine = { ...S, routines: [{ id: 'r1', name: 'Push (mine)' }] }
    noteEdits(S, mine, m, 50)
    const out = take(mine, m, [
      rec({ kind: 'routine', id: 'r1', data: { id: 'r1', name: 'Push (theirs)' }, ord: 0, movedAt: 10 }),
      rec({ kind: 'workout', id: 'w2', deleted: true, ord: 1, movedAt: 10 }),
      rec({ kind: 'workout', id: 'w3', ord: 0.5, movedAt: 20, data: { id: 'w3', d: '2026-12-01', entries: [] } }),
      rec({ kind: 'map_entry', id: 'exWeights:bench', data: { w: 80 } })
    ])
    expect(out.S.routines).toEqual([{ id: 'r1', name: 'Push (mine)' }])
    expect(ids(out.S)).toEqual(['w1', 'w3'])
    expect(out.S.exWeights).toEqual({ squat: { w: 100 }, bench: { w: 80 } })
    expect(out.S.active).toEqual({ id: 'running' })
    expect(out.lost).toEqual([])
    expect(m.confirmed['routine:r1']?.at).toBe(20)
    expect(sent(out.S, m).map(e => [e.id, e.at])).toEqual([['r1', 50]])
  })

  it('goes over an earlier edit that waits here, and that is given back to be kept', () => {
    const S = doc()
    const m = inStep(S)
    const mine = { ...S, routines: [{ id: 'r1', name: 'mine' }] }
    noteEdits(S, mine, m, 15)
    const out = take(mine, m, [
      rec({ kind: 'routine', id: 'r1', data: { id: 'r1', name: 'theirs' }, ord: 0, movedAt: 10 })
    ])
    expect(out.S.routines).toEqual([{ id: 'r1', name: 'theirs' }])
    expect(out.lost).toEqual([{ key: 'routine:r1', data: { id: 'r1', name: 'mine' } }])
    expect(countWaiting(m)).toBe(0)
  })

  it('that says the same as was edited here loses nothing', () => {
    const S = doc()
    const m = inStep(S)
    const mine = { ...S, routines: [{ id: 'r1', name: 'Pull' }] }
    noteEdits(S, mine, m, 15)
    const out = take(mine, m, [
      rec({ kind: 'routine', id: 'r1', data: { name: 'Pull', id: 'r1' }, ord: 0, movedAt: 10 })
    ])
    expect([out.lost, countWaiting(m)]).toEqual([[], 0])
    expect(out.S).toBe(mine) // the very same copy: nothing to show or save
  })

  it('weighs the place by itself: moved here and edited there, both stand', () => {
    const S = doc()
    const m = inStep(S)
    const moved = { ...S, workouts: [...S.workouts].reverse() }
    noteEdits(S, moved, m, 50)
    const key = Object.keys(m.pending)[0] ?? ''
    const id = key.slice(key.indexOf(':') + 1)
    const data = { ...(id === 'w1' ? W1 : W2), note: 'theirs' }
    const out = take(moved, m, [rec({ kind: 'workout', id, at: 60, data, ord: id === 'w1' ? 0 : 1, movedAt: 10 })])
    expect(out.S.workouts.find(w => w.id === id)).toEqual(data)
    expect(ids(out.S)).toEqual(ids(moved))
    expect(m.pending[key]).toMatchObject({ at: 60, movedAt: 50 })
  })

  it('two records of one place stand by their names, on every device', () => {
    const w = (id: string) => ({ id, d: '2026-12-03', entries: [] })
    for (const order of [
      ['a', 'b'],
      ['b', 'a']
    ]) {
      const S = doc()
      const news = order.map(id => rec({ kind: 'workout', id, ord: 2, movedAt: 20, data: w(id) }))
      expect(ids(take(S, inStep(S), news).S)).toEqual(['w1', 'w2', 'a', 'b'])
    }
  })

  it('keeps the entries of a map it does not know (a newer app added it), instead of deleting them', () => {
    const S = doc()
    const m = inStep(S)
    const out = take(S, m, [
      rec({ kind: 'map_entry', id: 'fromTheFuture:a:1', data: { v: 1 } }),
      rec({ kind: 'map_entry', id: 'fromTheFuture:b', data: { v: 2 } })
    ]).S as Doc & { fromTheFuture?: unknown }
    expect(out.fromTheFuture).toEqual({ 'a:1': { v: 1 }, b: { v: 2 } })
    const next = { ...out, restSec: 75 }
    noteEdits(out, next, m, 50)
    expect(sent(next, m).map(e => e.id)).toEqual(['restSec'])
  })

  it('is kept as unread when this version cannot read it, and is not sent back', () => {
    const S = doc()
    const m = inStep(S)
    take(S, m, [rec({ kind: 'workout', id: 'w9', unread: true, ord: 5, movedAt: 20 })])
    allAgain(m)
    expect(m.confirmed['workout:w9']).toMatchObject({ unread: true })
    expect(m.pending['workout:w9']).toBeUndefined()
  })
})

it('what a backup brought is still known as that when a server put back gets it again', () => {
  const S = doc()
  const m = inStep(S)
  m.confirmed['workout:w1'] = { at: 0, ord: 0, movedAt: 0, brought: 30 }
  allAgain(m)
  expect(m.pending['workout:w1']).toMatchObject({ at: 0, brought: 30 })
  const { lost } = takeRecords(S, m, [rec({ kind: 'workout', id: 'w1', at: 20, deleted: true, data: null })], m)
  expect(lost.map(l => l.key)).toEqual(['workout:w1'])
})

it('a server put back gets all of it again, each with the time it had; what waited stays as it is', () => {
  const S = doc()
  const m = inStep(S)
  const next = { ...S, routines: [] }
  noteEdits(S, next, m, 50)
  allAgain(m)
  expect(sent(next, m).map((e: Edit) => [e.id, e.at, !!e.deleted])).toEqual([
    ['r1', 50, true],
    ['w1', 10, false],
    ['w2', 10, false],
    ['exWeights:squat', 10, false]
  ])
})

it('a record whose keys come back in another order is the same record', () => {
  const [a, b] = [
    { a: 1, b: [{ c: 2, d: 3 }] },
    { b: [{ d: 3, c: 2 }], a: 1, e: undefined }
  ]
  expect(sameData(a, b)).toBe(true)
  expect(sameData(a, { ...b, a: 2 })).toBe(false)
  expect(sameData([1, 2], [2, 1])).toBe(false)
  expect(hashOf(a)).toBe(hashOf({ b: [{ d: 3, c: 2 }], a: 1 }))
  expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }))
})

// Found by the rules' own runs (store/sync-exchange.test.js, 303372).
it('an edit in a list with two on one place, as one half read can have, moves neither of them', () => {
  const S = { routines: ['r1', 'r2', 'r3'].map(id => ({ id, name: '' })) }
  const m = inStep(S)
  Object.assign(m.confirmed['routine:r3'] ?? {}, { ord: 1 })
  noteEdits(S, { routines: S.routines.map(r => (r.id === 'r1' ? { ...r, name: 'Push' } : r)) }, m, 20)
  expect(Object.keys(m.pending)).toEqual(['routine:r1'])
})

describe('a time that is only the latest it can be', () => {
  const guessed = (S: object) => {
    const m = inStep(S)
    for (const c of Object.values(m.confirmed)) c.guess = true
    return m
  }
  const S = { routines: ['r1', 'r2'].map(id => ({ id })) }

  it('goes out with no edit: the half that was not edited goes as 0', () => {
    const m = guessed(S)
    noteEdits(S, { routines: [{ id: 'r2' }, { id: 'r1' }] }, m, 5)
    expect(Object.values(m.pending)).toMatchObject([{ at: 0, movedAt: 11 }])
    const n = guessed(S)
    noteEdits(S, { routines: [{ id: 'r1', name: 'Push' }] }, n, 5)
    expect(n.pending).toEqual({
      'routine:r1': { at: 11, ord: 0, movedAt: 0 },
      'routine:r2': { at: 11, ord: 1, movedAt: 0, deleted: true }
    })
  })

  it('and is not later than what the server has: that stands, and nothing was lost', () => {
    const m = guessed(S)
    const got = take(S, m, [
      rec({ kind: 'routine', id: 'r1', at: 3, data: { id: 'r1', name: 'theirs' }, ord: 0, movedAt: 3 })
    ])
    expect((got.S as unknown as Doc).routines[0]).toEqual({ id: 'r1', name: 'theirs' })
    expect(got.lost).toEqual([])
    expect(m.confirmed['routine:r1']).toEqual({ at: 3, ord: 0, movedAt: 3 })
  })

  it('stands for a server that lost it, and is 0 where that is not sure', () => {
    const [m, n] = [guessed(S), guessed(S)]
    m.pending = { 'routine:r1': { at: 0, ord: 1, movedAt: 20 } }
    allAgain(m)
    expect(m.pending).toEqual({
      'routine:r1': { at: 10, ord: 1, movedAt: 20 },
      'routine:r2': { at: 10, ord: 1, movedAt: 10 }
    })
    allAgain(n, { sure: false })
    expect(n.pending['routine:r2']).toEqual({ at: 0, ord: 1, movedAt: 0 })
  })
})
