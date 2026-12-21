import { describe, expect, it } from 'vitest'
import { EXDB } from '../exercises.ts'
import { buildCompletedWorkout } from '../finish-workout.ts'
import { lastEntryFor, freestyleConfig } from '../history.ts'
import { performanceTrend } from '../deload-cycle.ts'
import { buildSessionEntries } from '../session-start.ts'
import { isHeavyLift, shortAim, shortSession } from '../short-session.ts'
import { sessionMinutes } from '../time-left.ts'
import { isWarmupRow } from '../workout-model.ts'

// "Short on time" (#476): what is left of a session, and what goes first.
const SQUAT = '0043'
const BENCH = '0025'
const PULLDOWN = '0198'
const ROW = '0861'
const PRESSDOWN = '1605'
const RAISE = '0334'
const CURL = '0294'
const LEGCURL = '0599'
const WALK = '2259'

const noClock = () => null
const lift = (id, extra = {}) => ({ id, sets: 3, reps: 8, weight: 60, ...extra })
const walk = { id: WALK, sets: 1, min: 10, speed: 5 }
const state = (ex, extra = {}) => ({ unit: 'kg', workouts: [], exWeights: {}, routines: [{ id: 'r', name: 'A', ex }], ...extra })
const build = S => buildSessionEntries(S, S.routines[0])
const short = (S, minutes = 60, opts = {}) =>
  shortSession(S, build(S), { minutes, estimate: e => sessionMinutes(S, e, noClock), clocked: () => false, ...opts })
const work = e => e.sets.filter(s => !isWarmupRow(s))
const left = entries => entries.filter(e => !e.skipped).map(e => e.id)

describe('the short version', () => {
  it('drops the walks, keeps one top set of a main lift and one to failure of the others', () => {
    const S = state([walk, lift(SQUAT, { warmupSets: 2 }), lift(PULLDOWN), walk])
    const [first, squat, pull, last] = short(S)
    expect([first.skipped, last.skipped]).toEqual([true, true])
    expect(work(squat)).toMatchObject([{ w: 60, r: 8, done: false }])
    expect(work(squat)[0]).not.toHaveProperty('failure')
    expect(squat.sets).toHaveLength(3)              // its own warm-ups stay
    expect(squat.cut).toBe(2)
    expect(squat.target.sets).toBe(3)               // what was planned is still said
    expect(work(pull)).toMatchObject([{ w: 60, r: 8, failure: true }])
    expect(pull.cut).toBe(2)
  })

  it('leaves the entries it was given alone', () => {
    const S = state([walk, lift(SQUAT)])
    const entries = build(S)
    const before = structuredClone(entries)
    shortSession(S, entries, { minutes: 5, estimate: () => 99, clocked: () => false })
    expect(entries).toEqual(before)
  })

  it('never asks a main lift for failure, whatever its plan does', () => {
    for (const plan of [
      { lastToFailure: true, sets: 1 },
      { intensifier: { type: 'dropset', count: 2, pct: 20 } },
      { intensifier: { type: 'restpause', totalReps: 6 } },
      { pyramid: ['max'], sets: 1 }
    ]) {
      const [e] = short(state([lift(BENCH, plan)]))
      expect(work(e)).toHaveLength(1)
      const [row] = work(e)
      expect(row.r).toBe(8)
      for (const k of ['failure', 'drops', 'clusters', 'max', 'type']) expect(row).not.toHaveProperty(k)
    }
  })

  it('keeps the heaviest set of a pyramid, and drops the back-off sets without counting them as cut', () => {
    const [pyramid] = short(state([lift(BENCH, { sets: 3, pyramid: [10, 6, 3], pyramidWeight: [60, 70, 80] })]))
    expect(work(pyramid)).toMatchObject([{ w: 80, r: 3 }])
    const [topped] = short(state([lift(BENCH, { sets: 1, backoffSets: { sets: 2, pct: 15, reps: 8 } })]))
    expect(work(topped)).toHaveLength(1)
    expect(topped).not.toHaveProperty('cut')
  })

  it('keeps both sides of a hold as its one set', () => {
    const [hold] = short(state([{ id: CURL, mode: 'time', sets: 3, sec: 30, side: true }]))
    expect(work(hold)).toMatchObject([{ side: 'L', failure: true }, { side: 'R', failure: true }])
    expect(hold.cut).toBe(2)
  })

  it('asks no failure of a routine kept out of progression', () => {
    const S = state([lift(PULLDOWN)])
    S.routines[0].excludeFromProgression = true
    expect(work(short(S)[0])[0]).not.toHaveProperty('failure')
  })
})

describe('a session still too long', () => {
  // Ten minutes each, so a budget says how many stay.
  const tens = entries => entries.filter(e => !e.skipped).length * 10
  const day = [SQUAT, BENCH, CURL, ROW, PRESSDOWN, RAISE, LEGCURL].map(id => lift(id))

  it('loses accessories from the end, and keeps a leg, a push and a pull exercise', () => {
    const S = state(day)
    expect(left(short(S, 60, { estimate: tens }))).toEqual([SQUAT, BENCH, CURL, ROW, PRESSDOWN, RAISE])
    // The row stays for the pulling, though the curl comes before it.
    expect(left(short(S, 10, { estimate: tens }))).toEqual([SQUAT, BENCH, ROW])
  })

  it('never cuts a main lift, and says how long it takes instead', () => {
    const S = state([lift(SQUAT), lift(BENCH)])
    expect(left(short(S, 5, { estimate: tens }))).toEqual([SQUAT, BENCH])
  })

  it('treats a group on the clock as one: as planned, or gone', () => {
    const S = state([lift(SQUAT), lift(ROW), lift(CURL, { sg: 'c' }), lift(PRESSDOWN, { sg: 'c' })])
    const clocked = (_e, u) => u.includes(2)
    const long = short(S, 60, { clocked })
    expect(long.slice(2).map(e => work(e).length)).toEqual([3, 3])
    expect(short(S, 10, { clocked, estimate: tens }).map(e => !!e.skipped)).toEqual([false, false, false, false])
    const withPush = state([lift(SQUAT), lift(ROW), lift(BENCH), lift(CURL, { sg: 'c' }), lift(PRESSDOWN, { sg: 'c' })])
    const gone = short(withPush, 10, { clocked: (_e, u) => u.includes(3), estimate: tens })
    expect(gone.map(e => !!e.skipped)).toEqual([false, false, false, true, true])
  })

  it('can take one exercise of a superset', () => {
    const S = state([lift(SQUAT), lift(ROW, { sg: 'a' }), lift(CURL, { sg: 'a' }), lift(BENCH)])
    expect(left(short(S, 30, { estimate: tens }))).toEqual([SQUAT, ROW, BENCH])
  })
})

describe('a session under way', () => {
  const tick = (e, ...at) => ({ ...e, sets: e.sets.map((s, i) => (at.includes(i) ? { ...s, done: true } : s)) })
  const run = (S, entries) => shortSession(S, entries, { minutes: 60, estimate: () => 1, clocked: () => false })

  it('changes only the sets not done yet', () => {
    const S = state([lift(SQUAT), lift(PULLDOWN)])
    const [squat, pull] = build(S)
    const out = run(S, [tick(squat, 0), pull])
    expect(out[0].sets).toMatchObject([{ done: true }])
    expect(out[0].cut).toBe(2)
    expect(work(out[1])).toHaveLength(1)
    const done = tick(squat, 0, 1, 2)
    expect(run(S, [done, pull])[0]).toBe(done)
  })

  it('still gives a main lift the heaviest set it was building up to', () => {
    const S = state([lift(BENCH, { sets: 3, pyramid: [10, 6, 3], pyramidWeight: [60, 70, 80] })])
    expect(run(S, [tick(build(S)[0], 0)])[0].sets).toMatchObject([{ w: 60, done: true }, { w: 80, done: false }])
  })
})

describe('a main lift', () => {
  it('is a compound lift with a bar on you or over you, or what you say it is', () => {
    expect([SQUAT, BENCH, '0032'].map(id => isHeavyLift({}, id))).toEqual([true, true, true])
    expect([PULLDOWN, ROW, '0652', '0027', CURL].map(id => isHeavyLift({}, id))).toEqual([false, false, false, false, false])
    expect(isHeavyLift({ liftKind: { [ROW]: { kind: 'main' } } }, ROW)).toBe(true)
    expect(isHeavyLift({ liftKind: { [BENCH]: { kind: 'accessory' } } }, BENCH)).toBe(false)
  })

  it('says how its one set is meant', () => {
    const S = state([lift(SQUAT), lift(ROW), walk])
    expect(short(S).map(e => shortAim(S, e))).toEqual(['top', 'failure', null])
    expect(build(S).map(e => shortAim(S, e))).toEqual([null, null, null])
  })
})

describe('the workout after a short one', () => {
  const done = (S, entries, d, mark, reps) => {
    const active = { id: d, d, start: 1, routineIds: ['r'], entries: entries.map(e => ({ ...e, rid: 'r', sets: e.sets.map(s => ({ ...s, ...(reps ? { r: reps } : {}), done: true })) })), ...mark }
    S.workouts.push(buildCompletedWorkout(active, { end: 1000 }))
  }

  it('marks the workout, and opens from the last full one', () => {
    const S = state([lift(PULLDOWN)], { startFrom: 'last' })
    done(S, build(S), '2026-02-01')
    done(S, short(S), '2026-02-03', { short: 30 }, 15)
    expect(S.workouts[1]).toMatchObject({ short: 30, entries: [{ cut: 2 }] })
    expect(lastEntryFor(S, PULLDOWN, 'r').d).toBe('2026-02-01')
    expect(freestyleConfig(S, { id: PULLDOWN }).sets).toBe(3)
    expect(build(S)[0].sets.map(s => s.r)).toEqual([8, 8, 8])
    // With nothing else to go by, the short one is what there is.
    S.workouts.shift()
    expect(lastEntryFor(S, PULLDOWN, 'r').d).toBe('2026-02-03')
  })

  it('does not take the strength of a short week for a trend', () => {
    const S = state([lift(PULLDOWN), lift(ROW)])
    const today = '2026-02-28'
    done(S, short(S), '2026-02-05', { short: 30 }, 11)     // fresh sets to failure, a fortnight ago
    done(S, build(S), '2026-02-20')
    expect(performanceTrend(S, today).trend).toBe(null)
    delete S.workouts[0].short
    expect(performanceTrend(S, today).trend).toBe('falling')
  })
})

describe('what an earlier version got wrong', () => {
  it('keeps a bar on you from failure under any name', () => {
    expect(['6270', '4866', '0055', '5668', '0036'].map(id => isHeavyLift({}, id))).toEqual([true, true, true, true, true])
  })

  it('never keeps the lightest set because it has no weight', () => {
    const [e] = short(state([lift(BENCH, { sets: 3, weight: 0, pyramid: [10, 8, 6], pyramidWeight: [0, 70, 80] })]))
    expect(work(e)).toMatchObject([{ w: 80, r: 6 }])
  })

  it('leaves the other side of a hold under way', () => {
    const S = state([{ id: CURL, mode: 'time', sets: 3, sec: 30, side: true }])
    const [hold] = build(S)
    const run = n => shortSession(S, [{ ...hold, sets: hold.sets.map((s, i) => (i < n ? { ...s, done: true } : s)) }], { minutes: 60, estimate: () => 1, clocked: () => false })[0]
    expect(run(1).sets.map(s => [s.side, !!s.done])).toEqual([['L', true], ['R', false]])
    expect(run(3).sets).toHaveLength(4)
    expect(run(3).cut).toBe(1)
  })

  it('leaves a run its cardio when the rest is stretching', () => {
    const stretch = EXDB.find(e => e.cat === 'stretching').id
    const out = short(state([walk, { id: stretch, mode: 'time', sets: 1, sec: 30 }]))
    expect(out.some(e => e.skipped)).toBe(false)
  })

  it('brings an exercise skipped earlier back with one set', () => {
    const S = state([lift(SQUAT), lift(PULLDOWN)])
    const [squat, pull] = build(S)
    const [, out] = shortSession(S, [squat, { ...pull, skipped: true }], { minutes: 60, estimate: () => 1, clocked: () => false })
    expect(out.skipped).toBe(true)
    expect(work(out)).toMatchObject([{ failure: true }])
  })
})
