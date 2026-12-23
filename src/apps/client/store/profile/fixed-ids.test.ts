// @vitest-environment happy-dom
// The lists of the sync, a kept sign-in question and a copy of v0.71 by the ids that never change (fixed-ids.ts). What becomes
// of a whole save of that version is in store/old-saves.test.jsx.
import { describe, expect, it } from 'vitest'
import { asState } from './defaults.ts'
import { dayBefore, goWithDays, hadInFixedIds, inFixedIds, listsInFixedIds } from './fixed-ids.ts'
import { hadIn, splitSince } from './since.ts'
import type { Recs } from './types.ts'
import { deletion, type Marks, type TimedRecord } from '../../lib/edit-list.ts'
import { hashOf } from '../../lib/set-aside.ts'

const read = (id: string, w: number, t = 5) => ({ id, at: '07:00', w, t })
const S = asState({
  unit: 'kg',
  bodyweight: [
    { d: '2026-11-01', w: 80, t: 5, ins: [read('a', 80), read('b', 81)], gone: { x: 4 } },
    { d: '2026-11-02', w: 82, t: 7 }
  ],
  measurements: [{ d: '2026-11-01', t: 5, waist: 80 }]
})
const recs = (marks: Partial<Marks>): Recs => ({
  owner: 'me',
  server: '',
  cursor: 9,
  start: null,
  read: 9,
  unit: null,
  confirmed: {},
  pending: {},
  ...marks
})

describe('the lists', () => {
  it('say of each reading what they said of its day', () => {
    const r = listsInFixedIds(
      recs({
        confirmed: {
          'weigh_in:2026-11-01|5': { at: 10, ord: 0, movedAt: 3 },
          'weigh_in:2026-10-01|1': { at: 6, deleted: true },
          'measurement:2026-11-01|5': { at: 4, ord: 0, movedAt: 4 },
          'workout:w': { at: 1, ord: 2, movedAt: 1 }
        },
        // Brought in by a backup while the server could not be asked: that goes along.
        pending: { 'weigh_in:2026-11-02|7': { at: 0, ord: 1, movedAt: 0, brought: 77 } }
      }),
      S
    )
    expect(r.confirmed).toEqual({
      'weigh_in:2026-11-01.a': { at: 10 },
      'weigh_in:2026-11-01.b': { at: 10 },
      'weigh_in:2026-11-01.x': { at: 10, deleted: true },
      'measurement:2026-11-01|5': { at: 4 },
      'workout:w': { at: 1, ord: 2, movedAt: 1 }
    })
    expect(r.pending).toEqual({ 'weigh_in:2026-11-02.0': { at: 0, brought: 77 } })
    expect(r.days).toBeUndefined()
    // Once more changes nothing.
    expect(listsInFixedIds(r, inFixedIds(S))).toEqual(r)
  })

  it('take only what was touched since the server had the day for an edit, and one that was read in always', () => {
    const [d, was] = ['2026-11-05', 'weigh_in:2026-11-05|20']
    const ins = [read('old', 80, 20), read('new', 81, 21), { ...read('hub', 82, 3), src: 'hc' }]
    const day = asState({ bodyweight: [{ d, w: 80, t: 21, ins }] })
    const pending = { [was]: { at: 90, deleted: true as const }, [`weigh_in:${d}|21`]: { at: 90 } }
    const r = listsInFixedIds(recs({ confirmed: { [was]: { at: 10 } }, pending }), day)
    const key = (id: string) => `weigh_in:${d}.${id}`
    expect(r.pending).toEqual({ [key('old')]: { at: 10 }, [key('new')]: { at: 90 }, [key('hub')]: { at: 90 } })
    // The server may have got the edit all the same, and has the first by its time then. One made now is later than that.
    expect(r.confirmed[key('old')]).toEqual({ at: 90 })
    expect(deletion(r, key('old'), 50)).toEqual({ at: 91, deleted: true })
  })

  it('remember a day that was deleted until the server says what was in it, and take nothing else', () => {
    const r = listsInFixedIds(
      recs({
        confirmed: { 'weigh_in:2026-10-03|1': { at: 6 } },
        pending: {
          'weigh_in:2026-10-03|1': { at: 50, deleted: true },
          'weigh_in:2026-10-04|8': { at: 60, deleted: true }
        }
      }),
      S
    )
    expect([r.confirmed, r.pending]).toEqual([{}, {}])
    expect(Object.values(r.days ?? {}).map(g => [g.d, g.was, g.at])).toEqual([
      ['2026-10-03', 6, 50],
      ['2026-10-04', null, 60]
    ])
    const rec = (id: string, d: string, at: number, t: number): TimedRecord => ({
      kind: 'weigh_in',
      id,
      at,
      deleted: false,
      data: { id, d, w: 80, t },
      ord: null,
      movedAt: null
    })
    goWithDays(inFixedIds(S), r, [
      rec('2026-10-03.a', '2026-10-03', 6, 1),
      rec('later', '2026-10-03', 7, 1), // from elsewhere, or edited there since
      rec('2026-10-04.a', '2026-10-04', 55, 8), // the version that was sent and not answered
      rec('2026-10-04.b', '2026-10-04', 55, 2),
      rec('other', '2026-10-04', 40, 3)
    ])
    expect(r.pending).toEqual({
      'weigh_in:2026-10-03.a': { at: 50, deleted: true },
      'weigh_in:2026-10-04.a': { at: 60, deleted: true },
      'weigh_in:2026-10-04.b': { at: 60, deleted: true }
    })
  })
})

it('the copy is the same one when it has them, and what was deleted from a day is noted', () => {
  const now = inFixedIds(S)
  expect(now.weighInsGone).toEqual({ '2026-11-01.x': { _ts: 4 } })
  expect(inFixedIds(now)).toBe(now)
  // And back, for what a version of before noted of it.
  const [day] = S.bodyweight ?? []
  const { gone: _, ...whole } = (day ?? {}) as { gone?: unknown }
  expect(now.bodyweight?.map(dayBefore)).toEqual([whole, S.bodyweight?.[1]])
})

it('notes the deletions of the copy as it was saved, also when something else in it had to be mended, and whole days', () => {
  const { gone: _, ...mended } = (S.bodyweight?.[0] ?? {}) as { gone?: unknown }
  const sync = recs({ days: { x: { d: '2026-10-03', was: 1, at: 50 }, y: { d: '2026-11-01', was: 1, at: 60 } } })
  const now = inFixedIds(asState({ ...S, bodyweight: [mended] }), S, sync)
  // A day that is there again was written anew.
  expect(now.weighInsGone).toEqual({ '2026-11-01.x': { _ts: 4 }, '2026-10-03': { _ts: 50 } })
})

it('a question of a sign-in that was open knows what was there before it, and what was edited since', () => {
  const had = {
    'weigh_in:2026-11-01|5': hashOf(S.bodyweight?.[0]),
    'weigh_in:2026-11-02|6': hashOf({ d: '2026-11-02', w: 90, t: 6 }),
    'measurement:2026-11-01|5': hashOf(S.measurements?.[0]),
    'setting:unit': '"kg"'
  }
  const now = inFixedIds(S)
  const { since } = splitSince(now, { ...hadIn(now), ...hadInFixedIds(had, S), 'weigh_in:2026-11-02.0': 'other' })
  expect(since?.bodyweight?.map(b => b.d)).toEqual(['2026-11-02'])
  expect(since?.measurements).toBeUndefined()
  expect(Object.keys(hadInFixedIds(had, S) ?? {}).sort()).toEqual([
    'measurement:2026-11-01|5',
    'setting:unit',
    'weigh_in:2026-11-01.a',
    'weigh_in:2026-11-01.b'
  ])
})
