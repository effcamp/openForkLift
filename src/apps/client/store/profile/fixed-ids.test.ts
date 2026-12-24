// @vitest-environment happy-dom
// The lists of the sync and a copy of v0.71 by the ids that never change (fixed-ids.ts). What becomes
// of a whole save of that version is in store/old-saves.test.jsx.
import { describe, expect, it } from 'vitest'
import { asState } from './defaults.ts'
import { deletedDays, inFixedIds, listsInFixedIds } from './fixed-ids.ts'
import type { Recs } from './types.ts'
import { type Marks } from '../../lib/edit-list.ts'
import { dayBefore } from '../../test/utils/saved.ts'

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
      S,
      []
    )
    expect(r.confirmed).toEqual({
      'weigh_in:2026-11-01.a': { at: 10 },
      'weigh_in:2026-11-01.b': { at: 10 },
      'weigh_in:2026-11-01.x': { at: 10, deleted: true },
      'measurement:2026-11-01|5': { at: 4 },
      'workout:w': { at: 1, ord: 2, movedAt: 1 }
    })
    expect(r.pending).toEqual({ 'weigh_in:2026-11-02.0': { at: 0, brought: 77 } })
    // Once more changes nothing.
    expect(listsInFixedIds(r, inFixedIds(S), [])).toEqual(r)
  })

  it('know when a whole day was deleted, whose readings only the server can name', () => {
    const gone = { at: 50, deleted: true as const }
    // The day is there in another version: it was corrected.
    expect(deletedDays({ 'weigh_in:2026-11-01|4': gone, 'workout:w': gone }, S, [])).toBe(false)
    expect(deletedDays({ 'weigh_in:2026-10-03|1': gone }, S, [])).toBe(true)
    expect(deletedDays({ 'weigh_in:2026-10-03.a': gone }, S, [])).toBe(false) // a name of now
    const r = listsInFixedIds(recs({ pending: { 'weigh_in:2026-10-03|1': gone } }), S, [])
    expect(r.pending).toEqual({})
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

it('a broken value in a day stops nothing', () => {
  const none = JSON.parse('{"toString":1}') as object
  const d = '2026-11-03'
  const days = [
    { d: none, gone: { x: none } },
    { d, w: 80, t: none, ins: [null, { id: 'a', w: 80, t: none }] }
  ]
  const doc = { unit: 'kg', bodyweight: days }
  expect(inFixedIds(asState({ unit: 'kg' }), doc).weighInsGone).toEqual({ '.x': { _ts: 0 } })
  const r = listsInFixedIds(recs({ pending: { [`weigh_in:${d}|`]: { at: 3 } } }), doc, [`weigh_in:${d}|5`])
  expect(r.pending[`weigh_in:${d}.a`]).toEqual({ at: 3 })
  const gone = { at: 50, deleted: true as const }
  for (const key of [`weigh_in:${d}`, `weigh_in:${d}|5`]) expect(deletedDays({ [key]: gone }, doc, [key])).toBe(true)
})

it('notes the deletions of the copy as it was saved, also when something else in it had to be mended', () => {
  const { gone: _, ...mended } = (S.bodyweight?.[0] ?? {}) as { gone?: unknown }
  const now = inFixedIds(asState({ ...S, bodyweight: [mended] }), S)
  expect(now.weighInsGone).toEqual({ '2026-11-01.x': { _ts: 4 } })
})
