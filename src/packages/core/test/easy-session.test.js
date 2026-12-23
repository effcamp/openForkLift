import { describe, expect, it } from 'vitest'
import { bringBack, easeEntry, easySession, replaceRows, stopsEarly } from '../easy-session.ts'
import { exView, viewEntry, withExUnit } from '../ex-unit.ts'
import { EXDB, isAssisted } from '../exercises.ts'
import { buildCompletedWorkout } from '../finish-workout.ts'
import { lastEntryFor, lastWarmupsFor } from '../history.ts'
import { performanceTrend } from '../deload-cycle.ts'
import { nextPrescription } from '../progression.ts'
import { buildSessionEntries } from '../session-start.ts'
import { shortAim, shortSession } from '../short-session.ts'
import { convertStateUnit } from '../units.ts'
import { isWarmupRow } from '../workout-model.ts'

// An easy session (#549): the heavy set optional, the rest lighter, and no trace of it in the next targets.
const SQUAT = '0043'
const BENCH = '0025'
const PULLDOWN = '0198'
const RAISE = '0334'
const BODY = '0662'
const WALK = '2259'
const ASSISTED = EXDB.find(e => isAssisted(e.id)).id

const lift = (id, extra = {}) => ({ id, sets: 3, reps: 8, weight: 60, inc: 2.5, ...extra })
const top = (id, extra = {}) => lift(id, { sets: 1, reps: 5, weight: 100, backoffSets: { sets: 2, pct: 15, reps: 8 }, ...extra })
const state = (ex, extra = {}) => ({ unit: 'kg', workouts: [], exWeights: {}, routines: [{ id: 'r', name: 'A', ex }], ...extra })
const build = S => buildSessionEntries(S, S.routines[0])
const clocked = () => false
const easy = (S, entries = build(S)) => easySession(S, entries, { clocked })
const shorten = (S, entries, opts = {}) => shortSession(S, entries, { minutes: 60, estimate: () => 1, clocked, ...opts })
const work = e => e.sets.filter(s => !isWarmupRow(s))
const tick = (e, n = 1) => {
  let left = n
  return { ...e, sets: e.sets.map(s => (isWarmupRow(s) ? { ...s, done: true } : left-- > 0 ? { ...s, done: true } : s)) }
}

describe('a lift with a top set', () => {
  it('keeps its warm-ups and back-off sets, and leaves the top set to you', () => {
    const S = state([top(SQUAT, { warmupSets: 2 })])
    const [plan] = build(S)
    const [e] = easy(S)
    expect(work(e)).toMatchObject([{ w: 85, r: 8, backoff: true }, { w: 85, r: 8, backoff: true }])
    expect(e.sets.filter(isWarmupRow)).toEqual(plan.sets.filter(isWarmupRow))
    expect(e.optional).toMatchObject({ at: 0, sets: [{ w: 100, r: 5 }] })
    expect(e).toMatchObject({ easy: true, cut: 1 })
  })

  it('has it back in its place with one tap, as it was planned', () => {
    const S = state([top(SQUAT, { warmupSets: 2 })])
    expect(easy(S).map(bringBack)).toEqual(build(S))
  })

  it('has it back above the back-off sets, also after one of them is done', () => {
    const S = state([top(SQUAT)])
    const [e] = easy(S)
    expect(work(bringBack(tick(e))).map(s => [s.w, s.done])).toEqual([[100, false], [85, true], [85, false]])
  })

  it('takes nothing back for an exercise that has nothing waiting', () => {
    const [e] = easy(state([lift(SQUAT)]))
    expect(bringBack(e)).toBe(e)
  })

  it('leaves several top sets to you, and the ones that are done where they are', () => {
    const S = state([top(SQUAT, { sets: 3 })])
    expect(easy(S)[0]).toMatchObject({ cut: 3, optional: { at: 0, sets: [{ w: 100 }, { w: 100 }, { w: 100 }] } })
    const [half] = easy(S, build(S).map(e => tick(e)))
    expect(work(half).map(s => s.w)).toEqual([100, 85, 85])
    expect(half).toMatchObject({ cut: 2, optional: { at: 1, sets: [{ w: 100 }, { w: 100 }] } })
    expect(work(bringBack(half)).map(s => s.w)).toEqual([100, 100, 100, 85, 85])
  })

  it('counts the first set of a plan that steps down, and a pyramid’s heaviest, as one', () => {
    const [step] = easy(state([lift(BENCH, { backoff: true, inc: 2.5 })]))
    expect(step.optional.sets).toMatchObject([{ w: 60 }])
    expect(work(step).map(s => s.w)).toEqual([57.5, 55])
    const [pyramid] = easy(state([lift(BENCH, { sets: 4, pyramid: [12, 10, 8, 10], pyramidWeight: [50, 55, 60, 55], prog: 'off' })]))
    expect(pyramid.optional).toMatchObject({ at: 2, sets: [{ w: 60, r: 8 }] })
    expect(work(bringBack(pyramid)).map(s => s.w)).toEqual([50, 55, 60, 55])
  })

  it('knows a set of your own that stands above the rest, and not one a plate heavier', () => {
    const rows = ws => ({ id: BENCH, target: { sets: 3, reps: 8 }, sets: ws.map(w => ({ w, r: 8, done: false })) })
    const S = state([])
    expect(work(easeEntry(S, rows([80, 60, 60]))).map(s => s.w)).toEqual([60, 60])
    expect(easeEntry(S, rows([62.5, 60, 60]))).not.toHaveProperty('optional')
    expect(easeEntry(S, rows([80, 80, 60]))).not.toHaveProperty('optional')
  })
})

describe('a top set that is done before the rest is made easy', () => {
  const S = state([top(SQUAT, { prog: 'linear', backoffSets: { sets: 2, pct: 15, reps: 8, failure: true } })])
  const underway = () => build(S).map(e => ({ ...tick(e), rid: 'r' }))
  const failing = es => es.map(e => ({ ...e, sets: e.sets.map(s => (s.done ? s : { ...s, failure: true })) }))

  it('leaves its exercise as planned, and one with nothing to ease the very same', () => {
    const plan = underway()
    expect(easy(S, plan)[0]).toBe(plan[0])
    const [e] = easy(S, failing(plan))
    expect(e.sets).toEqual(plan[0].sets)
    expect(e).not.toHaveProperty('easy')
    expect(e).not.toHaveProperty('optional')
  })

  it('counts as in any workout when it was done as planned, and leaves no trace when it was missed', () => {
    const next = reps => {
      const done = underway().map(e => ({ ...e, sets: e.sets.map(s => (s.done && !isWarmupRow(s) ? { ...s, r: reps } : s)) }))
      const w = buildCompletedWorkout({ id: 'a', d: '2026-02-01', start: 1, routineIds: ['r'], entries: easy(S, done).map(e => ({ ...e, sets: e.sets.map(s => ({ ...s, done: true })) })), easy: true }, { end: 2 })
      return nextPrescription({ ...S, workouts: [w] }, S.routines[0].ex[0], S.routines[0])
    }
    expect(next(5)).toMatchObject({ kind: 'up', weight: 102.5 })
    expect(next(3)).toEqual(nextPrescription(S, S.routines[0].ex[0], S.routines[0]))
  })
})

describe('the place of the optional set', () => {
  const pyramid = () => easy(state([lift(BENCH, { pyramid: [12, 10, 8], pyramidWeight: [50, 55, 60], prog: 'off' })]))[0]
  const back = e => work(bringBack(e)).map(s => s.w)

  it('stays the same while the sets before it come and go', () => {
    const e = pyramid()
    expect([e.optional.at, back(e)]).toEqual([2, [50, 55, 60]])
    replaceRows(e, e.sets.slice(1))
    expect([e.optional.at, back(e)]).toEqual([1, [55, 60]])
    replaceRows(e, [...e.sets, { ...e.sets[0] }])
    expect(back(e)).toEqual([55, 55, 60])
  })

  it('is before the first set that came after it', () => {
    const [e] = easy(state([top(SQUAT)]))
    replaceRows(e, [{ w: 60, r: 8, done: false }, ...e.sets])
    expect(back(e)).toEqual([60, 100, 85, 85])
  })
})

describe('a lift without one', () => {
  it('is 10% lighter with a set fewer, on weights that can be loaded', () => {
    const [bench, raise] = easy(state([lift(BENCH, { weight: 82.5 }), lift(RAISE, { weight: 10, sets: 1 })]))
    expect(work(bench)).toMatchObject([{ w: 75, r: 8 }, { w: 75, r: 8 }])
    expect(bench.cut).toBe(1)
    expect(work(raise)).toMatchObject([{ w: 7.5, r: 8 }])
    expect(raise).not.toHaveProperty('cut')
  })

  it('has its open warm-ups follow, and never goes under the bar', () => {
    const S = state([lift(BENCH, { weight: 100, warmupSets: 2 }), lift(SQUAT, { weight: 20 })])
    const [bench, squat] = easy(S)
    const warm = bench.sets.filter(isWarmupRow).map(s => s.w)
    expect(Math.max(...warm)).toBeLessThan(90)
    expect(warm).not.toEqual(build(S)[0].sets.filter(isWarmupRow).map(s => s.w))
    expect(work(squat).map(s => s.w)).toEqual([20, 20])
  })

  it('leaves back-off sets whose top set was taken out as light as they are', () => {
    const S = state([top(SQUAT)])
    const [plan] = build(S)
    const [e] = easy(S, [{ ...plan, sets: plan.sets.filter(s => s.backoff) }])
    expect(work(e).map(s => s.w)).toEqual([85, 85])
    expect(e.easy).toBe(true)
  })

  it('gets more help on an assistance machine', () => {
    const [e] = easy(state([lift(ASSISTED, { weight: 40, inc: 5 })]))
    expect(work(e).map(s => s.w)).toEqual([45, 45])
  })

  it('is lighter on both sides, and in its own unit', () => {
    const [e] = easy(state([lift(PULLDOWN, { side: true })]))
    expect(work(e)[0]).toMatchObject({ w: 55, sides: { L: { w: 55 }, R: { w: 55 } } })
    const exUnit = withExUnit({}, BENCH, 'lb', 1)
    const S = state([lift(BENCH, { weight: 45.3592, inc: undefined })], { exUnit })
    expect(viewEntry(S, easy(S)[0]).sets.map(s => s.w)).toEqual([90, 90])
    const T = state([top(BENCH, { weight: 45.3592, inc: undefined })], { exUnit })
    expect(easy(T).map(bringBack)).toEqual(build(T))
  })

  it('is never to failure: no mark, no drops, no rest-pause', () => {
    const S = state([
      lift(BENCH, { lastToFailure: true, intensifier: { type: 'dropset', count: 2, pct: 20 } }),
      lift(PULLDOWN, { intensifier: { type: 'restpause', totalReps: 12 } }),
      top(SQUAT, { lastToFailure: true })
    ])
    expect(JSON.stringify(build(S))).toMatch(/"failure":true/)
    for (const e of easy(S))
      for (const s of e.sets) for (const key of ['failure', 'drops', 'clusters', 'act', 'max']) expect(s).not.toHaveProperty(key)
  })
})

describe('last time', () => {
  // What was done last time, `rows` as [weight, reps] or whole rows, before today's plan.
  const after = (cfg, rows, { extra = {}, entry = {}, ...mark } = {}) => {
    const sets = rows.map(r => ({ ...(Array.isArray(r) ? { w: r[0], r: r[1] } : r), done: true }))
    return state([cfg], { workouts: [{ id: 'a', d: '2026-02-01', start: 1, routineIds: ['r'], entries: [{ id: cfg.id, rid: 'r', sets, ...entry }], ...mark }], ...extra })
  }
  // Today as its plan has it, whatever the rule would make of last time.
  const today = (cfg, ws) => ({ id: cfg.id, rid: 'r', target: cfg, sets: ws.map(w => (typeof w === 'object' ? { r: 8, done: false, ...w } : { w, r: 8, done: false })) })
  const ws = e => work(e).map(s => s.w)
  const eased = (cfg, last, plan, opts) => ws(easeEntry(after(cfg, last, opts), today(cfg, plan)))
  const back = w => ({ w, backoff: true })
  const topped = top(SQUAT)

  it('is where a lift with equal sets starts from after a step up, and today’s plan where that is lighter', () => {
    const cfg = lift(BENCH, { inc: 2.5 })
    expect(eased(cfg, [[50, 8], [50, 8], [50, 8]], [55, 55, 55])).toEqual([45, 45])
    expect(eased(cfg, [[50, 8], [50, 8], [50, 8]], [40, 40, 40])).toEqual([35, 35])
    expect(eased(cfg, [[50, 8], [45, 8]], [55, 55, 55, 55])).toEqual([45, 40, 40])
    // The curl that is 10% lighter than a step up, and so was no lighter than last time.
    expect(eased(lift(RAISE, { inc: 1 }), [[10, 8], [10, 8]], [11, 11])).toEqual([9])
  })

  it('is what the lighter sets after a top set are, with the top set as planned', () => {
    const S = after(topped, [[100, 5], { ...back(77.5), r: 8 }, { ...back(75), r: 8 }])
    const plan = today(topped, [102.5, back(80), back(80)])
    const e = easeEntry(S, plan)
    expect(ws(e)).toEqual([77.5, 75])
    expect(e.optional.sets).toMatchObject([{ w: 102.5 }])
    expect(bringBack(e)).toEqual(plan)
    expect(eased(topped, [[100, 5], back(85), back(85)].map(r => ({ r: 8, ...(Array.isArray(r) ? { w: r[0] } : r) })), [90, back(72.5), back(72.5)])).toEqual([72.5, 72.5])
  })

  it('has no back-off sets to go by after a day without any, and goes by the sets it had', () => {
    expect(eased(topped, [[60, 8], [60, 8]], [100, back(85), back(85)])).toEqual([60, 60])
    expect(eased(topped, [[100, 5]], [100, back(85), back(85)])).toEqual([85, 85])
  })

  it('is set by set in a plan that steps down and in a pyramid', () => {
    expect(eased(lift(BENCH, { backoffStep: 2.5 }), [[57.5, 8], [55, 8], [52.5, 8]], [60, 57.5, 55])).toEqual([55, 52.5])
    expect(eased(lift(BENCH, { pyramid: [12, 10, 8], prog: 'off' }), [[50, 12], [55, 10], [60, 8]], [52.5, 57.5, 62.5])).toEqual([50, 55])
  })

  it('goes by the heaviest set once sets were taken off, whose places say nothing', () => {
    const cfg = lift(BENCH, { pyramid: [12, 10, 8], prog: 'off' })
    expect(ws(easeEntry(after(cfg, [[50, 12], [55, 10], [60, 8]]), { ...today(cfg, [62.5]), cut: 2 }))).toEqual([55])
  })

  it('is the one with more help on an assistance machine', () => {
    const cfg = lift(ASSISTED, { inc: 5 })
    expect(eased(cfg, [[40, 8], [40, 8]], [35, 35])).toEqual([45])
    expect(eased(cfg, [[40, 8], [40, 8]], [50, 50])).toEqual([55])
    expect(eased(cfg, [[5, 8], [5, 8]], [0, 0])).toEqual([10])
  })

  it('is without added weight for a bodyweight exercise done without any, and says nothing for a lift with none logged', () => {
    expect(eased(lift(BODY, { bodyweight: true }), [[0, 8], [0, 8]], [5, 5])).toEqual([0])
    expect(eased(lift(BENCH), [[0, 8], [0, 8]], [60, 60])).toEqual([55])
  })

  it('is each side’s own, there and back', () => {
    const cfg = lift(PULLDOWN, { side: true })
    const sides = (l, r, more = {}) => ({ w: Math.max(l, r), r: 8, done: false, sides: { L: { w: l, r: 4, done: false }, R: { w: r, r: 4, done: false } }, ...more })
    const S = after(cfg, [sides(40, 50), sides(40, 50)])
    expect(work(easeEntry(S, today(cfg, [sides(55, 55), sides(55, 55)])))[0].sides).toMatchObject({ L: { w: 35 }, R: { w: 45 } })
    const T = after({ ...cfg, sets: 1 }, [sides(80, 80), sides(40, 50, { backoff: true })])
    const plan = today({ ...cfg, sets: 1 }, [sides(85, 85), sides(55, 55, { backoff: true })])
    const e = easeEntry(T, plan)
    expect(work(e)).toMatchObject([{ w: 50, sides: { L: { w: 40 }, R: { w: 50 } } }])
    expect(bringBack(e)).toEqual(plan)
  })

  it('is read in the unit of the exercise, and comes back to the gram', () => {
    const kg = lb => lb * 0.45359237
    const cfg = { ...topped, id: BENCH }
    const S = after(cfg, [[kg(200), 5], { ...back(kg(160)), r: 8 }], { extra: { exUnit: withExUnit({}, BENCH, 'lb', 1) } })
    const plan = today(cfg, [kg(205), back(kg(165))])
    const e = easeEntry(S, plan)
    expect(ws(viewEntry(S, e))).toEqual([160])
    expect(bringBack(e)).toEqual(plan)
  })

  it('is on the weights the gym has today, and means what a dumbbell weight means today', () => {
    const stack = { stackWeights: { [PULLDOWN]: { unit: 'kg', weights: [40, 47, 54, 61], _ts: 1 } } }
    expect(eased({ ...topped, id: PULLDOWN }, [[60, 5], { ...back(50), r: 8 }], [61, back(54)], { extra: stack })).toEqual([47])
    const cfg = lift(RAISE, { dbLoad: 'each', inc: 1 })
    expect(eased(cfg, [[20, 8], [20, 8]], [12, 12], { entry: { target: { ...cfg, dbLoad: 'total' } } })).toEqual([9])
  })

  it('is no easy day, and no day kept out of progression', () => {
    const cfg = lift(BENCH)
    for (const opts of [{ easy: true, entry: { easy: true } }, { excludeFromProgression: true }]) expect(eased(cfg, [[40, 8]], [60, 60], opts)).toEqual([55])
  })

  it('is from before the day of a workout that is logged later', () => {
    const cfg = lift(BENCH)
    const S = after(cfg, [[40, 8]])
    expect(ws(easeEntry({ ...S, active: { id: 'b', d: '2026-01-15', start: 0, entries: [], backfill: { durationMin: 60 } } }, today(cfg, [60, 60])))).toEqual([55])
  })

  it('gives a weight typed before it was made easy back with the top set', () => {
    const S = after(topped, [[100, 5], { ...back(77.5), r: 8 }])
    const e = easeEntry(S, today(topped, [102.5, { ...back(82.5), weightOrigin: 'manual' }, back(80)]))
    expect(ws(e)).toEqual([77.5, 77.5])
    expect(ws(bringBack(e))).toEqual([102.5, 82.5, 80])
  })

  it('leaves what is done, and a weight of your own, when the top set comes back', () => {
    const S = after(topped, [[100, 5], { ...back(75), r: 8 }])
    const e = easeEntry(S, today(topped, [102.5, back(82.5), back(80), back(77.5)]))
    expect(ws(e)).toEqual([75, 75, 75])
    e.sets[0] = { ...e.sets[0], done: true }
    expect(ws(bringBack(e))).toEqual([102.5, 75, 80, 77.5])
    e.sets[1] = { ...e.sets[1], weightOrigin: 'manual' }
    expect(ws(bringBack(e))).toEqual([102.5, 75, 75, 77.5])
    e.sets[2] = { ...e.sets[2], w: 70, rpeFrom: 75 }
    expect(work(bringBack(e))[3]).toMatchObject({ w: 70, rpeFrom: 77.5 })
  })
})

describe('what stays as planned', () => {
  it('cardio, holds, carries, circuits and a routine kept out of progression', () => {
    const S = state([
      { id: WALK, sets: 1, min: 10, speed: 5 },
      lift(BODY, { mode: 'time', sec: 30, weight: 0 }),
      lift(PULLDOWN, { mode: 'distance', m: 20 })
    ])
    const plan = build(S)
    expect(easy(S).map(e => e.sets)).toEqual(plan.map(e => e.sets))
    expect(easy(S).map(stopsEarly)).toEqual([false, false, false])
    const light = { ...build(state([lift(BENCH)]))[0], noProg: true }
    expect(easeEntry(S, light).sets).toEqual(light.sets)
    const T = state([lift(BENCH, { sg: 'a' }), lift(PULLDOWN, { sg: 'a' }), lift(RAISE)])
    const [a, b, c] = easySession(T, build(T), { clocked: (_all, unit) => unit.length > 1 })
    expect([a.sets, b.sets]).toEqual(build(T).slice(0, 2).map(e => e.sets))
    expect(c.sets).toHaveLength(2)
  })

  it('what is done, and an exercise that was made easy before', () => {
    const S = state([lift(BENCH), lift(PULLDOWN)])
    const [bench, pull] = build(S)
    const all = tick(bench, 3)
    const [a, b] = easy(S, [all, tick(pull)])
    expect(a).toBe(all)
    expect(work(b)).toMatchObject([{ w: 60, done: true }, { w: 55, done: false }])
    expect(easy(S, [a, b])).toEqual([a, b])
  })

  it('an exercise you skipped, which comes back easy', () => {
    const S = state([lift(BENCH)])
    const [e] = easy(S, build(S).map(x => ({ ...x, skipped: true })))
    expect(e).toMatchObject({ skipped: true, easy: true })
    expect(work(e)).toHaveLength(2)
  })
})

describe('easy and short on time together', () => {
  it('one easy set of each lift, none to failure, and the top set still optional', () => {
    const S = state([{ id: WALK, sets: 1, min: 10, speed: 5 }, top(SQUAT), lift(BENCH), lift(PULLDOWN)])
    const [walk, squat, bench, pull] = shorten(S, easy(S))
    expect(walk.skipped).toBe(true)
    expect(work(squat)).toMatchObject([{ w: 85, r: 8 }])
    expect(squat.optional.sets).toMatchObject([{ w: 100, r: 5 }])
    expect(work(bringBack(squat)).map(s => s.w)).toEqual([100, 85])
    expect(work(bench)).toMatchObject([{ w: 55, r: 8 }])
    expect(work(pull)).toMatchObject([{ w: 55, r: 8 }])
    expect(JSON.stringify([squat, bench, pull])).not.toMatch(/failure/)
    expect([squat, bench, pull].map(e => shortAim(S, e))).toEqual([null, null, null])
  })

  it('takes the failure off a workout that was shortened first', () => {
    const S = state([lift(PULLDOWN)])
    const [e] = easy(S, shorten(S, build(S)))
    expect(work(e)).toEqual([expect.objectContaining({ w: 55, r: 8 })])
    expect(work(e)[0]).not.toHaveProperty('failure')
  })
})

/* ---------- the next targets ---------- */

const RULES = {
  linear: lift(BENCH, { prog: 'linear' }),
  greyskull: lift(BENCH, { prog: 'greyskull' }),
  double: lift(BENCH, { prog: 'double', reps: 10, repsMin: 8 }),
  steady: lift(BENCH, { prog: 'steady', reps: 10, repsMin: 8 }),
  triple: lift(BENCH, { prog: 'triple', reps: 10, repsMin: 8, setsMax: 5 }),
  undulating: lift(BENCH, { prog: 'undulating' }),
  density: lift(BENCH, { prog: 'density', restSec: 120, restMin: 60 }),
  time: { id: BENCH, sets: 3, sec: 30, mode: 'time', prog: 'time' },
  ladder: { id: BODY, sets: 3, reps: 12, repsMin: 5, prog: 'ladder' },
  bodyweight: { id: BODY, sets: 3, reps: 10, prog: 'linear' },
  'one bodyweight set': { id: BODY, sets: 1, reps: 10, prog: 'linear' },
  assisted: lift(ASSISTED, { weight: 40, inc: 5, prog: 'linear' }),
  off: lift(BENCH, { prog: 'off' }),
  'back-off steps': lift(BENCH, { backoff: true, prog: 'linear' }),
  pyramid: lift(BENCH, { pyramid: [12, 10, 8], pyramidWeight: [50, 55, 60], prog: 'off' }),
  'a top set, linear': top(BENCH, { prog: 'linear' }),
  'a top set, double': top(BENCH, { prog: 'double', reps: 6, repsMin: 4 }),
  'a top set with a target effort': top(BENCH, { prog: 'linear', rpeTarget: 8 })
}
const hit = s => ({ ...s, done: true })
const miss = s => ({ ...s, done: true, ...(s.sec ? { sec: s.sec - 10 } : { r: 1 }) })
const more = s => ({ ...s, done: true, ...(s.sec ? { sec: s.sec + 20 } : { r: s.r + 5 }) })

function log(cfg, extra = {}) {
  let S = state([cfg], extra)
  const save = (entries, how, mark) => {
    const d = '2026-02-' + String(S.workouts.length + 1).padStart(2, '0')
    const rows = e => e.sets.map((s, i) => (isWarmupRow(s) ? hit(s) : how(s, i - e.sets.findIndex(x => !isWarmupRow(x)))))
    const active = { id: d, d, start: 1, routineIds: ['r'], entries: entries.map(e => ({ ...e, rid: 'r', sets: rows(e) })), ...mark }
    S = { ...S, workouts: [...S.workouts, buildCompletedWorkout(active, { end: 1000 })] }
  }
  return {
    full: (how = hit) => save(build(S), how, {}),
    easy: (how = hit, change = e => e, mark = {}) => save(easy(S).map(change), how, { easy: true, ...mark }),
    // What the next session asks and opens with.
    next: () => ({ plan: nextPrescription(S, cfg, S.routines[0]), rows: build(S).map(e => ({ sets: e.sets, target: e.target })) }),
    last: () => [lastEntryFor(S, cfg.id, 'r'), lastWarmupsFor(S, cfg.id, 'r')],
    S: () => S
  }
}
const HISTORY = {
  'nothing logged': [],
  'a good session': [hit],
  'two misses': [hit, miss, miss],
  'three misses': [hit, miss, miss, miss],
  'more than asked': [hit, more]
}

describe.each(Object.entries(RULES))('the next targets under %s', (_name, cfg) => {
  describe.each(Object.entries(HISTORY))('after %s', (_h, before) => {
    const start = extra => {
      const r = log(cfg, extra)
      for (const how of before) r.full(how)
      return r
    }
    it.each([
      ['done in full', r => r.easy()],
      ['done with more reps', r => r.easy(more)],
      ['short of the reps', r => r.easy(miss)],
      ['done partly', r => r.easy((s, k) => (k === 0 ? hit(s) : s))],
      ['done heavier by hand', r => r.easy(s => ({ ...hit(s), ...(s.w ? { w: s.w + 20 } : {}) }))],
      ['four times in a row', r => [hit, miss, more, hit].forEach(how => r.easy(how))],
      ['short on time as well', r => r.easy(hit, e => shorten(r.S(), [e])[0], { short: 30 })],
      ['with the top set back and missed', r => r.easy(miss, e => bringBack(e))],
      ['with the top set back and not done', r => r.easy((s, k) => (k > 0 ? hit(s) : s), e => (e.optional ? bringBack(e) : e))]
    ])('are what they were, %s', (_how, run) => {
      for (const extra of [{}, { startFrom: 'last' }, { lastFrom: 'any' }]) {
        const r = start(extra)
        const [next, last] = [r.next(), r.last()]
        run(r)
        expect(r.next()).toEqual(next)
        expect(r.last()).toEqual(last)
      }
    })
  })
})

describe.each(Object.entries(RULES).filter(([, cfg]) => cfg.backoffSets || cfg.backoff))('a top set brought back and done, %s', (_n, cfg) => {
  it('counts as it does in a full workout', () => {
    const [a, b] = [log(cfg), log(cfg)]
    for (const r of [a, b]) r.full()
    a.full()
    b.easy(hit, bringBack)
    expect(b.next()).toEqual(a.next())
    expect(b.S().workouts.at(-1).entries[0]).not.toHaveProperty('easy')
  })
})

describe('a plan that steps down in a unit of its own', () => {
  it('counts when the top set is back and every set is done, whichever unit it is read in', () => {
    const lb = kg => kg / 0.45359237
    const exUnit = withExUnit({}, BENCH, 'kg', 1)
    for (const [first, counts] of [[60, true], [57.5, false]]) {
      const sets = [62.5, first, 57.5].map(kg => ({ w: lb(kg), r: 8, done: true }))
      const entry = { id: BENCH, rid: 'r', sets, target: { sets: 3, reps: 8, weight: lb(62.5), backoff: true, backoffStep: 5 } }
      const S = state([], { unit: 'lb', exUnit, workouts: [{ id: 'a', d: '2026-02-01', entries: [entry], easy: true }] })
      expect(!!lastEntryFor(S, BENCH, 'r')).toBe(counts)
      expect(!!lastEntryFor(exView(S, BENCH), BENCH, 'r')).toBe(counts)
    }
  })
})

describe('a lighter set done before the top set is back', () => {
  const run = cfg => {
    const r = log(cfg)
    r.full()
    const before = r.next()
    // The step up is not in the lighter sets, and the first of them stays as it was done.
    r.easy(hit, e => bringBack(tick(e)))
    return [r, before]
  }

  it('is no miss in a plan that steps down, and leaves no trace', () => {
    const [r, before] = run(lift(BENCH, { backoff: true, prog: 'linear' }))
    expect(work(r.S().workouts.at(-1).entries[0]).map(s => s.w)).toEqual([62.5, 57.5, 57.5])
    expect(r.next()).toEqual(before)
  })

  it('has no say with back-off sets, so the top set counts', () => {
    const [r] = run(top(BENCH, { prog: 'linear' }))
    expect(r.next().plan).toMatchObject({ kind: 'up', weight: 105 })
  })
})

describe('an easy workout in the log', () => {
  it('says so, and keeps no set that was left', () => {
    const r = log(top(BENCH))
    r.easy()
    const [w] = r.S().workouts
    expect(w.easy).toBe(true)
    expect(w.entries[0]).toMatchObject({ easy: true, cut: 1 })
    expect(w.entries[0]).not.toHaveProperty('optional')
    expect(w.entries[0].sets.map(s => s.w)).toEqual([85, 85])
  })

  it('counts an exercise that was done in full before the rest was made easy', () => {
    const cfg = lift(BENCH, { prog: 'linear' })
    const S = state([cfg])
    const done = build(S).map(e => ({ ...tick(e, 3), rid: 'r' }))
    const w = buildCompletedWorkout({ id: 'a', d: '2026-02-01', start: 1, routineIds: ['r'], entries: easy(S, done), easy: true }, { end: 2 })
    expect(nextPrescription({ ...S, workouts: [w] }, cfg, S.routines[0])).toMatchObject({ kind: 'up', weight: 62.5 })
  })

  it('counts a walk and a carry finished before the rest was made easy, unless they fell short', () => {
    for (const [id, asked, less] of [[WALK, { mode: 'cardio', min: 20 }, { min: 10 }], [BENCH, { mode: 'distance', m: 40, weight: 20 }, { m: 20 }]]) {
      const S = state([{ id, sets: 1, ...asked }])
      const last = change => {
        const entries = build(S).map(e => ({ ...e, rid: 'r', sets: e.sets.map(s => ({ ...s, ...change, done: true })) }))
        const w = buildCompletedWorkout({ id: 'a', d: '2026-02-01', start: 1, routineIds: ['r'], entries: easy(S, entries), easy: true }, { end: 2 })
        return lastEntryFor({ ...S, workouts: [w] }, id, 'r')
      }
      expect(last({})).toMatchObject({ d: '2026-02-01' })
      expect(last(less)).toBeNull()
    }
  })

  it('is left out of what the deload suggestion compares', () => {
    const at = (d, w, mark) => ({ id: d, d, entries: [BENCH, SQUAT].map(id => ({ id, sets: [{ w, r: 8, done: true }] })), ...mark })
    const S = { workouts: [at('2026-02-01', 100), at('2026-02-20', 80, { easy: true })] }
    expect(performanceTrend(S, '2026-02-22')).toMatchObject({ trend: null, compared: 0 })
  })

  it('has its optional set in pounds after a switch', () => {
    const S = state([top(BENCH)])
    const [e] = easy(S)
    e.optional.lighter = [{ w: 85, from: 87.5 }, { w: 85, from: 87.5 }]
    const T = convertStateUnit({ ...S, active: { id: 'a', d: '2026-02-01', entries: [e], easy: true } }, 'lb')
    const [lb] = T.active.entries
    expect(lb.optional.sets[0].w).toBe(220.5)
    expect(work(bringBack(lb)).map(s => s.w)).toEqual([220.5, 193, 193])
  })
})
