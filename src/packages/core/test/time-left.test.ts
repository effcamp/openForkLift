import { describe, expect, it } from 'vitest'
import type { Entry, ExCfg, SetRow, State, Workout } from '../model.ts'
import { paceOf, sessionMinutes, timeLeft, timelineOf, type ClockRule, type Pace } from '../time-left.ts'
import { pauseWorkout, resumeWorkout } from '../workout-pause.ts'
import { trainedHistory, type TRAINEES } from './fixtures/trainees.ts'

const T0 = Date.UTC(2026, 9, 23, 17, 0)
const SEC = 1000
const MIN = 60 * SEC
// Bench and curl, a plank, a run: 90 s of rest unless said otherwise.
const [BENCH, ROW, CURL, PLANK, RUN] = ['0025', '0027', '0294', '0463', '0685'] as const
const S: Partial<State> = { restSec: 90, compoundRestSec: 90, workouts: [] }
const noClock: ClockRule = () => null

const reps = (n: number, r = 10, more: Partial<SetRow> = {}): SetRow[] =>
  Array.from({ length: n }, () => ({ w: 50, r, done: false, ...more }))
const entry = (id: string, sets: SetRow[], target: ExCfg = {}, more: Partial<Entry> = {}): Entry => ({
  id,
  sets,
  target,
  ...more
})
const running = (entries: Entry[], more: Partial<Workout> = {}): Workout => ({
  id: 'w',
  d: '2026-10-23',
  start: T0,
  entries,
  ...more
})
const tick = (w: Workout, idx: number, i: number, sec: number): Workout => {
  Object.assign(w.entries[idx]?.sets[i] ?? {}, { done: true, at: T0 + sec * SEC })
  return w
}
const left = (w: Workout, sec = 0, st = S): number | null => {
  const ms = timeLeft(st, w, { clock: noClock, now: T0 + sec * SEC })
  return ms === null ? null : Math.round(ms / SEC)
}

describe('time left by the plan', () => {
  it('is setting up, the sets, and a rest between them but not after the last', () => {
    expect(left(running([entry(BENCH, reps(3))]))).toBe(90 + 3 * 40 + 2 * 90)
    expect(left(running([entry(BENCH, reps(1)), entry(CURL, reps(1))]))).toBe(2 * (90 + 40))
    expect(left(running([entry(BENCH, reps(2), { restSec: 200 })]))).toBe(90 + 2 * 40 + 200)
  })

  it('rests once a round in a superset', () => {
    const pair = running([entry(ROW, reps(3), {}, { sg: 'a' }), entry(CURL, reps(3), {}, { sg: 'a' })])
    expect(left(pair)).toBe(90 + 6 * 40 + 2 * 90)
    // One member has a set more: it goes on alone, with its rest.
    pair.entries[0]?.sets.push(...reps(1))
    expect(left(pair)).toBe(90 + 7 * 40 + 3 * 90)
  })

  it('has shorter warm-ups, with their own rests', () => {
    const warm: SetRow = { w: 20, r: 5, phase: 'warmup' }
    // 20 s each, 45 between them, 90 into the work set.
    expect(left(running([entry(BENCH, [{ ...warm }, { ...warm }, ...reps(1)])]))).toBe(90 + 20 + 45 + 20 + 90 + 40)
  })

  it('counts both sides of a per-side set, and only the open one once it is half done', () => {
    const side = (done = false): SetRow => ({ w: 20, r: 8, done })
    const row = (l = false): SetRow => ({ w: 20, r: 16, done: false, sides: { L: side(l), R: side() } })
    expect(left(running([entry(CURL, [row()], { side: true })]))).toBe(90 + 70)
    const w = running([entry(CURL, [{ ...row(true), at: T0 + 100 * SEC }, row()], { side: true })])
    expect(left(w, 100)).toBe(35 + 90 + 70)
  })

  it('takes holds and cardio at their length', () => {
    const hold = (sec: number, side?: string): SetRow => ({ sec, done: false, ...(side ? { side } : {}) })
    expect(left(running([entry(PLANK, [hold(60), hold(60)], { mode: 'time' })]))).toBe(90 + 60 + 90 + 60)
    // Left, 10 s to turn over, right.
    const sides = [hold(30, 'L'), hold(30, 'R'), hold(30, 'L'), hold(30, 'R')]
    expect(left(running([entry(PLANK, sides, { mode: 'time', side: true })]))).toBe(90 + 70 + 90 + 70)
    expect(left(running([entry(RUN, [{ min: 25, speed: 8, done: false }], { mode: 'cardio' })]))).toBe(90 + 25 * 60)
    // By distance, with no minutes yet: 5 km at 10 km/h.
    expect(left(running([entry(RUN, [{ km: 5, speed: 10, done: false }], { mode: 'cardio' })]))).toBe(90 + 30 * 60)
  })

  it('leaves a group on the clock to its own rule', () => {
    const emom = { mode: 'emom', every: 60, count: 10 }
    const w = running([entry(ROW, reps(10), { sgCircuit: emom }, { sg: 'a' }), entry(CURL, reps(1))])
    const ms = timeLeft(S, w, { clock: (_a, unit) => (unit[0] === 0 ? { left: 600, step: 60 } : null), now: T0 })
    expect(ms).toBe((90 + 600 + 90 + 40) * SEC)
  })

  it('waiting for a group on the clock uses up its first step only', () => {
    const w = running([entry(ROW, reps(10), { sgCircuit: { mode: 'emom' } }, { sg: 'a' })])
    const at = (sec: number, more = {}) =>
      timeLeft(S, w, { clock: () => ({ left: 600, step: 60, ...more }), now: T0 + sec * SEC })
    expect(at(60)).toBe((90 - 60 + 600) * SEC)
    expect(at(900)).toBe((45 + 540) * SEC)
    // Its clock on, it says itself what is left now.
    expect(at(900, { running: true, step: 600 })).toBe(600 * SEC)
  })

  it('counts a rest nobody times, and none where the set was told so', () => {
    const off: Partial<State> = { restSec: 0, workouts: [] }
    expect(left(running([entry(CURL, reps(2))]), 0, off)).toBe(90 + 40 + 90 + 40)
    expect(left(running([entry(CURL, [...reps(1, 10, { restSec: 0 }), ...reps(1)])]))).toBe(90 + 80)
  })

  it('takes no time for a skipped exercise, and is null with nothing left', () => {
    const w = running([entry(BENCH, reps(3), {}, { skipped: true }), entry(CURL, reps(1))])
    expect(left(w)).toBe(130)
    Object.assign(w.entries[1] ?? {}, { skipped: true })
    expect(left(w)).toBeNull()
    expect(left(running([]))).toBeNull()
  })

  it('gives a session that has not started its whole length', () => {
    const entries = [entry(BENCH, reps(3)), entry(CURL, reps(3))]
    expect(sessionMinutes(S, entries, noClock)).toBe(Math.round((2 * (90 + 300)) / 60))
    expect(sessionMinutes(S, [], noClock)).toBe(0)
  })
})

describe('time left while training', () => {
  it('counts down through the rest and the set, then stands at what the sets need', () => {
    const w = tick(running([entry(BENCH, reps(3))]), 0, 0, 130)
    expect(left(w, 130)).toBe(2 * 130)
    expect(left(w, 190)).toBe(2 * 130 - 60)
    // Ten minutes over: this set and the next are still to do.
    expect(left(w, 730)).toBe(40 + 130)
  })

  it('stands still while paused, and goes on from there', () => {
    const w = tick(running([entry(BENCH, reps(3))]), 0, 0, 130)
    pauseWorkout(w, T0 + 190 * SEC)
    expect(left(w, 190)).toBe(200)
    expect(left(w, 3000)).toBe(200)
    resumeWorkout(w, T0 + 3000 * SEC)
    expect(left(w, 3000)).toBe(200)
    expect(left(w, 3010)).toBe(190)
    // Before the first set, where the pause moves the start.
    const fresh = running([entry(BENCH, reps(1))])
    pauseWorkout(fresh, T0 + 30 * SEC)
    resumeWorkout(fresh, T0 + 500 * SEC)
    expect(left(fresh, 500)).toBe(100)
  })

  it('leans towards today after a few sets, within limits, and not for what has a stated length', () => {
    const slow = (gap: number, sets: number): Workout => {
      const w = running([entry(BENCH, reps(10)), entry(PLANK, [{ sec: 60, done: false }], { mode: 'time' })])
      for (let i = 0; i < sets; i++) tick(w, 0, i, 130 + i * gap)
      return w
    }
    const at = (gap: number, sets: number) => left(slow(gap, sets), 130 + (sets - 1) * gap)
    const plank = 90 + 60
    // Two gaps are not a pace yet; five of 195 s against 130 are half as slow again, leant on for 5/9.
    expect(at(195, 3)).toBe(7 * 130 + plank)
    expect(at(195, 6)).toBe(Math.round(4 * 130 * (1 + 0.5 * (5 / 9))) + plank)
    expect(at(1000, 9)).toBe(Math.round(130 * 1.4) + plank)
  })

  it('compares a superset by its rounds, so ticking both at the end of one is no pace of its own', () => {
    const w = running([entry(ROW, reps(6), {}, { sg: 'a' }), entry(CURL, reps(6), {}, { sg: 'a' })])
    // Rounds of 170 s, as planned, the second tick 4 s after the first.
    for (let i = 0; i < 4; i++) {
      tick(w, 0, i, 170 + i * 170)
      tick(w, 1, i, 174 + i * 170)
      expect(left(w, 174 + i * 170)).toBe(170 * (5 - i))
    }
  })

  it('reads no pace from a break or a burst', () => {
    const w = running([entry(BENCH, reps(12))])
    const at = [130, 260, 390, 520, 520 + 25 * 60, 2025, 2030, 2035, 2040]
    at.forEach((sec, i) => tick(w, 0, i, sec))
    expect(left(w, 2040)).toBe(3 * 130)
  })
})

describe('your own pace', () => {
  const past = (id: string, ids: string[], gaps: number[], sg?: string): Workout => {
    // The exercises in rounds when `sg` ties them, else one after the other.
    const n = gaps.length / ids.length
    const entries = ids.map(x => entry(x, reps(n), {}, sg ? { sg } : {}))
    const w: Workout = { ...running(entries), id }
    let sec = 0
    gaps.forEach((gap, k) =>
      tick(w, sg ? k % ids.length : Math.floor(k / n), sg ? Math.floor(k / ids.length) : k % n, (sec += gap))
    )
    return w
  }

  it('is the median from tick to tick, and between exercises', () => {
    const w = past('a', [BENCH, CURL], [100, 200, 210, 160, 100, 900, 110, 100])
    const pace = paceOf([w])
    expect(pace.steps.get(`${BENCH}>${BENCH}`)).toBe(200)
    // 100 s from the last bench to the first curl, 40 of them the set.
    expect(pace.setup).toBeNull()
    expect(paceOf([w, past('b', [BENCH, CURL], [100, 200, 200, 200, 140, 90, 90, 90])]).setup).toBe(80)
    const next = running([entry(BENCH, reps(3))])
    expect(left(next, 0, { ...S, workouts: [w] })).toBe(90 + 40 + 2 * 200)
  })

  it('knows a superset by its rounds, also when both are ticked at the end of one', () => {
    const w = past('a', [ROW, CURL], [100, 5, 180, 5, 190, 5, 200, 5], 'x')
    const pace = paceOf([w])
    expect(pace.steps.get(`${ROW}>${CURL}`)).toBe(5)
    expect(pace.steps.get(`${CURL}>${ROW}`)).toBe(190)
    // Never as the pace of either on its own.
    expect(pace.steps.get(`${ROW}>${ROW}`)).toBeUndefined()
  })

  it('leaves out a log caught up in one go, and workouts without tick times', () => {
    expect(paceOf([past('a', [BENCH], [100, 3, 3, 3])]).steps.size).toBe(0)
    expect(paceOf([past('a', [ROW, CURL], [100, 3, 3, 3, 3, 3], 'x')]).steps.size).toBe(0)
    expect(paceOf([{ ...running([entry(BENCH, reps(3, 10, { done: true }))]) }]).steps.size).toBe(0)
    expect(paceOf(undefined).steps.size).toBe(0)
  })

  it('goes by the last sessions, not by how it was long ago', () => {
    const old = Array.from({ length: 9 }, (_, i) => ({ ...past('o' + i, [BENCH], [90, 400, 400]), start: T0 - 1e9 }))
    const now = Array.from({ length: 5 }, (_, i) => past('n' + i, [BENCH], [90, 150, 150]))
    expect(paceOf([...old, ...now]).steps.get(`${BENCH}>${BENCH}`)).toBe(150)
  })
})

describe('what the header shows', () => {
  const w = running([entry(BENCH, reps(3))])
  it('keeps the finish while it is less than 2 minutes off', () => {
    const line = timelineOf(w, 30 * MIN, { now: T0 + 10 * MIN })
    expect(line).toEqual({ min: 30, end: T0 + 40 * MIN, done: 0.25, total: 40 * MIN })
    expect(timelineOf(w, 29 * MIN, { now: T0 + 12 * MIN, shown: line?.total })?.end).toBe(T0 + 40 * MIN)
    expect(timelineOf(w, 30 * MIN, { now: T0 + 12 * MIN, shown: line?.total })?.end).toBe(T0 + 42 * MIN)
  })

  it('never says 0 minutes, has no finish while paused, and nothing when nothing is left', () => {
    expect(timelineOf(w, 20 * SEC, { now: T0 })?.min).toBe(1)
    expect(timelineOf(w, MIN, { now: T0 + 12 * MIN, shown: 11.5 * MIN })).toMatchObject({ min: 1, end: T0 + 12 * MIN })
    const paused = { ...w, pausedAt: T0 + 10 * MIN }
    expect(timelineOf(paused, 30 * MIN, { now: T0 + 99 * MIN })).toMatchObject({ min: 30, end: null, done: 0.25 })
    expect(timelineOf(w, null)).toBeNull()
  })

  it('goes past midnight: the minutes are between the two times, whatever day the second is', () => {
    const late = running([], { start: new Date(2026, 9, 23, 23, 30).getTime() })
    const now = new Date(2026, 9, 23, 23, 40).getTime()
    const line = timelineOf(late, 45 * MIN, { now })
    expect(line?.min).toBe(45)
    expect(line?.end).toBe(new Date(2026, 9, 24, 0, 25).getTime())
  })
})

// Made-up people (fixtures/trainees.ts), who rest and set up as they do and not as the plan says: a history
// each, and then their next workouts from halfway in, against how long the rest of it really took.
describe('from halfway into a workout', () => {
  const NONE: Pace = { steps: new Map(), setup: null }
  const errors = (name: keyof typeof TRAINEES) => {
    const all = trainedHistory(name, 24)
    const own: number[] = []
    const plan: number[] = []
    for (const [k, done] of all.entries()) {
      if (k < 12) continue
      const ats = done.entries.flatMap(e => e.sets.map(s => Number(s.at))).sort((a, b) => a - b)
      const now = ats[(ats.length >> 1) - 1] ?? 0
      const open = ({ at, ...s }: SetRow): SetRow =>
        Number(at) <= now ? { ...s, at: Number(at) } : { ...s, done: false }
      const half: Workout = { ...done, entries: done.entries.map(e => ({ ...e, sets: e.sets.map(open) })) }
      const really = Math.max(...ats) - now
      const st = { ...S, workouts: all.slice(0, k) }
      const off = (ms: number | null) => Math.abs((ms ?? 0) - really) / MIN
      own.push(off(timeLeft(st, half, { clock: noClock, now })))
      // The plan alone: what is still open as a workout of its own, with no pace to go by.
      const rest = half.entries.map(e => ({ ...e, sets: e.sets.filter(s => !s.done) })).filter(e => e.sets.length)
      plan.push(off(timeLeft(st, { entries: rest }, { clock: noClock, now: 0, pace: NONE })))
    }
    const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length
    return { own: mean(own), plan: mean(plan) }
  }

  it.each(['by the timer', 'quick', 'slow', 'by the round'] as const)('is a few minutes off for someone %s', name => {
    const { own, plan } = errors(name)
    expect(own).toBeLessThan(3)
    expect(own).toBeLessThan(plan)
  })
})
