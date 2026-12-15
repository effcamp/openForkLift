// Warm-ups of your own at weights you picked, and "Like last time" (#164).
import { describe, expect, it } from 'vitest'
import { lastWarmupsFor, liveReramp } from '@forklift/core/history'
import { ownWarmupsChange, replaceSlotExercise } from '@forklift/core/routines'
import { checkProfile } from './saved-data.ts'
import { buildSessionEntries, buildSessionEntry } from '@forklift/core/session-start'
import { convertStateUnit } from '@forklift/core/units'
import { cleanOwnRow, ownRowsLine, ownRowsOf, rampOf, warmupSource } from '@forklift/core/warmup-ramp'
import { isWarmupRow } from '@forklift/core/workout-model'
import type { Entry, ExCfg, SetRow, State, Workout } from '@forklift/core/model'

const BENCH = '0025'
const MINE = [
  { w: 20, r: 10 },
  { w: 60, r: 5 },
  { w: 100, r: 3 }
]
const slot = (more: Partial<ExCfg> = {}): ExCfg => ({
  id: BENCH,
  sets: 2,
  reps: 5,
  weight: 120,
  mode: 'reps',
  prog: 'off',
  ...more
})
const own = (more: Partial<ExCfg> = {}) => slot({ warmup: 'own', warmupRows: MINE, ...more })
const warm = (w: number, r: number, more: Partial<SetRow> = {}): SetRow => ({
  w,
  r,
  done: true,
  phase: 'warmup',
  warmup: true,
  ...more
})
const work = (w = 120, r = 5): SetRow => ({ w, r, done: true })
const done = (id: string, sets: SetRow[], rid = 'A', more: Partial<Workout> = {}): Workout => ({
  id,
  d: '2026-12-0' + id,
  routineIds: [rid],
  entries: [{ id: BENCH, rid, target: slot(), sets }],
  ...more
})
const state = (cfg: ExCfg, workouts: Workout[] = [], more: Partial<State> = {}): State =>
  ({
    unit: 'kg',
    exWeights: {},
    routines: [{ id: 'A', name: 'A', ex: [cfg] }],
    workouts,
    week: {},
    dayPlan: {},
    ...more
  }) as unknown as State
const built = (st: State): Entry => buildSessionEntries(st, st.routines[0])[0] as Entry
const warmups = (e: Pick<Entry, 'sets'>) => e.sets.filter(isWarmupRow).map(s => [s.w, s.r])

describe('a warm-up row at a weight you picked', () => {
  it('is cleaned like the others, and junk is dropped', () => {
    expect(ownRowsOf({ warmupRows: MINE })).toEqual(MINE)
    expect(cleanOwnRow({ w: '62.5', r: 5 })).toEqual({ w: 62.5, r: 5 })
    expect(cleanOwnRow({ w: 0, r: 12 })).toEqual({ w: 0, r: 12 })
    for (const w of [-5, 'heavy', Number.NaN, Infinity]) expect(cleanOwnRow({ w, r: 5 })).toBeNull()
    expect(cleanOwnRow({ w: 60 })).toBeNull()
  })

  it('leaves the bar and percent rows as they were', () => {
    const old = [
      { wb: true, r: 10 },
      { wp: 60, r: 3 }
    ]
    expect(ownRowsOf({ warmupRows: old })).toEqual(old)
    expect(ownRowsLine([...ownRowsOf({ warmupRows: old }), { w: 100, r: 2 }])).toMatch(/Bar × 10.*60% × 3.*100 × 2/)
  })

  it('never comes from the ramp in Settings, which is for every exercise', () => {
    expect(
      rampOf({
        warmupRamp: [
          { w: 60, r: 5 },
          { wp: 50, r: 5 }
        ]
      } as unknown as State)
    ).toEqual([{ wp: 50, r: 5 }])
  })

  it('opens the workout exactly as picked, not done, before the work sets', () => {
    const e = built(state(own()))
    expect(warmups(e)).toEqual([
      [20, 10],
      [60, 5],
      [100, 3]
    ])
    expect(e.sets.map(isWarmupRow)).toEqual([true, true, true, false, false])
    expect(e.sets.every(s => s.done === false)).toBe(true)
  })

  it('is not rounded or left out next to a light or missing work weight', () => {
    const odd = [
      { w: 21.3, r: 10 },
      { w: 60, r: 5 }
    ]
    for (const weight of [40, 0])
      expect(warmups(built(state(own({ weight, warmupRows: odd }))))).toEqual([
        [21.3, 10],
        [60, 5]
      ])
  })

  it('stays put when the work weight changes mid-workout, while a percent row follows', () => {
    const rows = [...MINE.slice(0, 2), { wp: 80, r: 2 }]
    const sets = built(state(own({ weight: 100, warmupRows: rows }))).sets
    const heavier = sets.map(s => (isWarmupRow(s) ? s : { ...s, w: 140 }))
    expect(
      liveReramp(heavier, 2.5, 20)
        .filter(isWarmupRow)
        .map(s => s.w)
    ).toEqual([20, 60, 110])
  })

  it('opens the same next time, however the last session went', () => {
    const last = done('1', [warm(30, 10, { edited: true }), work(125)])
    expect(warmups(built(state(own(), [last])))).toEqual([
      [20, 10],
      [60, 5],
      [100, 3]
    ])
  })

  it('is converted with the other weights, and back', () => {
    const lb = convertStateUnit(state(own()), 'lb')
    const rows = lb.routines[0]?.ex[0]?.warmupRows ?? []
    expect(rows.map(r => r.w)).toEqual([44, 132.5, 220.5])
    expect(rows.map(r => r.r)).toEqual([10, 5, 3])
  })

  it('passes the check on saved data; a weight that is no number does not', () => {
    const profile = (rows: unknown) => ({
      workouts: [],
      routines: [{ id: 'A', name: 'A', ex: [{ ...slot(), warmup: 'own', warmupRows: rows }] }]
    })
    expect(checkProfile(profile(MINE)).broken).toEqual([])
    expect(checkProfile(profile([{ w: { kg: 60 }, r: 5 }])).broken).toHaveLength(1)
  })
})

describe('a block of weights on a slot that changed', () => {
  it('is left behind when the slot gets another exercise, which brings its own from last time', () => {
    const next = replaceSlotExercise(own(), '0289')
    expect(next.warmup).toBe('last')
    expect(next.warmupRows).toBeUndefined()
    const shares = replaceSlotExercise(own({ warmupRows: [{ wp: 50, r: 5 }] }), '0289')
    expect(shares.warmup).toBe('own')
  })
  it('opens no rep rows on a timed hold', () => {
    expect(warmups(built(state(own({ mode: 'time', sec: 30, weight: 0 }))))).toEqual([])
  })
})

describe('"Like last time"', () => {
  const like = (more: Partial<ExCfg> = {}) => slot({ warmup: 'last', ...more })
  it('opens with the warm-ups you ticked last time, whoever set them up', () => {
    const last = done('1', [warm(20, 10), warm(70, 4, { wp: 60 }), warm(90, 2, { done: false }), work()])
    const st = state(like({ weight: 150 }), [last])
    expect(warmupSource(st, like())).toEqual({ kind: 'last' })
    const e = built(st)
    expect(warmups(e)).toEqual([
      [20, 10],
      [70, 4]
    ])
    expect(e.sets.every(s => s.done === false)).toBe(true)
    // ...and none of them follows the work weight from there.
    const heavier = e.sets.map(s => (isWarmupRow(s) ? s : { ...s, w: 200 }))
    expect(
      liveReramp(heavier, 2.5, 20)
        .filter(isWarmupRow)
        .map(s => s.w)
    ).toEqual([20, 70])
  })

  it('has none the first time, and passes over a session without any', () => {
    expect(warmups(built(state(like())))).toEqual([])
    const st = state(like(), [done('1', [warm(50, 5), work()]), done('2', [work()])])
    expect(warmups(built(st))).toEqual([[50, 5]])
  })

  it('reads this routine’s own sessions before another’s', () => {
    const st = state(like(), [done('1', [warm(50, 5), work()]), done('2', [warm(80, 3), work()], 'B')])
    expect(lastWarmupsFor(st, BENCH, 'A').map(s => s.w)).toEqual([50])
    expect(lastWarmupsFor(st, BENCH).map(s => s.w)).toEqual([80])
    expect(lastWarmupsFor(st, 'other', 'A')).toEqual([])
  })

  it('works for an exercise added to a workout on its own', () => {
    const st = state(like(), [done('1', [warm(50, 5), work()])])
    expect(warmups(buildSessionEntry(st, BENCH, like(), null))).toEqual([[50, 5]])
    expect(warmups(buildSessionEntry(st, BENCH, own(), null))).toHaveLength(3)
  })

  it('keeps a routine’s warm-ups when it is kept out of progression', () => {
    const w = done('1', [warm(50, 5), work()], 'A', { excludeFromProgression: true })
    const st = state(like(), [w])
    Object.assign(st.routines[0] ?? {}, { excludeFromProgression: true })
    expect(warmups(built(st))).toEqual([[50, 5]])
  })
})

describe('keeping a session’s warm-ups', () => {
  const entry = {
    id: BENCH,
    rid: 'A',
    target: slot(),
    sets: [warm(25, 8, { edited: true }), warm(60, 5, { edited: true }), work(100)]
  } as Entry
  it('keeps the weights for a block that holds weights', () => {
    expect(ownWarmupsChange(own(), entry, 20)).toEqual([
      { w: 25, r: 8 },
      { w: 60, r: 5 }
    ])
  })
  it('keeps shares for a block that holds shares', () => {
    const shares = own({ warmupRows: [{ wp: 50, r: 5 }] })
    expect(ownWarmupsChange(shares, entry, 20)).toEqual([
      { wp: 25, r: 8 },
      { wp: 60, r: 5 }
    ])
  })
  it('keeps every row as a weight, a generated one too', () => {
    const sets = [warm(20, 10, { wb: true }), warm(40, 5, { wp: 40 }), warm(70, 3, { edited: true }), work(100)]
    expect(ownWarmupsChange(own(), { ...entry, sets }, 20)).toEqual([
      { w: 20, r: 10 },
      { w: 40, r: 5 },
      { w: 70, r: 3 }
    ])
  })
  it('offers nothing for what a trip through lb costs', () => {
    const sets = [warm(19.9998, 10, { edited: true }), work(100)]
    expect(ownWarmupsChange(own({ warmupRows: [{ w: 20, r: 10 }] }), { ...entry, sets }, 20)).toBeNull()
  })
  it('asks nothing for "Like last time", which keeps them by itself', () => {
    const slotLast = slot({ warmup: 'last' })
    expect(ownWarmupsChange(slotLast, entry, 20)).toBeNull()
    expect(ownWarmupsChange(slotLast, entry, 20, { force: true })).toEqual([
      { w: 25, r: 8 },
      { w: 60, r: 5 }
    ])
  })
})
