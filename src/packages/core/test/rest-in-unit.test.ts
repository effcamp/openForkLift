import { describe, expect, it } from 'vitest'
import type { Entry, ExCfg, SetRow, State } from '../model.ts'
import { defaultRest } from '../rest-defaults.ts'
import { restInUnit, restIntoNext } from '../rest-in-unit.ts'
import { timeLeft } from '../time-left.ts'

const [BENCH, RUN] = ['0025', '0685'] as const
const S: Partial<State> = { restSec: 90, compoundRestSec: 180, nextRestSec: 120, workouts: [] }
const cardio = (more: ExCfg = {}, sets = 1): Entry => ({
  id: RUN,
  target: { mode: 'cardio', ...more },
  sets: Array.from({ length: sets }, () => ({ min: 10, speed: 5, done: false }))
})
const lift = (more: Partial<SetRow> = {}): Entry => ({
  id: BENCH,
  target: { mode: 'reps' },
  sets: [{ w: 60, r: 5, done: false, ...more }]
})

describe('rest after cardio', () => {
  it('is none, between its sets and into the next exercise', () => {
    const entries = [cardio({}, 2), lift()]
    expect(defaultRest(S, RUN, { mode: 'cardio' })).toBe(0)
    expect(restInUnit(S, entries, [0], 0, 0)).toBe(0)
    expect(restIntoNext(S, entries, [0])).toBe(null)
  })

  it('is the one set for it', () => {
    const entries = [cardio({ restSec: 60, nextRestSec: 45 }, 2), lift()]
    expect(restInUnit(S, entries, [0], 0, 0)).toBe(60)
    expect(restIntoNext(S, entries, [0])).toBe(45)
  })

  it('leaves a lift, and a superset with a lift in it, as they were', () => {
    const entries = [lift(), cardio(), lift()]
    expect(restInUnit(S, entries, [0], 0, 0)).toBe(180)
    expect(restIntoNext(S, entries, [0])).toBe(120)
    expect(restIntoNext(S, entries, [0, 1])).toBe(120)
  })

  it('is out of the time left too', () => {
    const at = (entries: Entry[]) =>
      timeLeft(S, { id: 'w', d: '2026-12-22', start: 0, entries }, { clock: () => null, now: 0 }) ?? 0
    expect(at([cardio({ restSec: 60 }, 2)]) - at([cardio({}, 2)])).toBe(60_000)
  })
})
