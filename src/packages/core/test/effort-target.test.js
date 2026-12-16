// Back-off sets with their own count and the RPE target (effort-target.ts, issue #301), walked
// through the builder and the progression the app uses.
import { describe, it, expect } from 'vitest'
import {
  backoffSetsOf, backoffSetWeight, easedSets, easeToRpe, followTopSet, keepPlannedWeights, rpeTargetOf,
} from '../effort-target.ts'
import { dropGrid } from '../plates.ts'
import { buildSessionEntries } from '../session-start.ts'
import { nextPrescription, readSession } from '../progression.ts'
import { cascadeWeight, exLine, freestyleConfig, setsRepsOf } from '../history.ts'
import { buildCompletedWorkout } from '../finish-workout.ts'
import { mapSetWeights } from '../units.ts'
import { isSideSet, isWarmupRow } from '../workout-model.ts'
import { loadOfRoutine } from '../muscles.ts'
import { createRoutine } from '../routine-write.ts'

const BENCH = '0025'
const heavy = { id: BENCH, sets: 1, reps: 6, repsMin: 4, weight: 275, prog: 'double', rpeTarget: 9, backoffSets: { sets: 2, pct: 15, reps: 8 } }
const light = { id: BENCH, sets: 3, reps: 8, repsMin: 6, weight: 245, prog: 'double', rpeTarget: 7 }
const state = (cfg, workouts = [], more = {}) => ({
  unit: 'lb', exWeights: {}, routines: [{ id: 'r', name: 'R', ex: [cfg] }], workouts, ...more,
})
const build = (cfg, workouts, more) => {
  const S = state(cfg, workouts, more)
  return buildSessionEntries(S, S.routines[0])[0]
}
const work = e => e.sets.filter(s => !isWarmupRow(s))
const ws = rows => rows.filter(s => !isWarmupRow(s)).map(s => s.w)
const rate = (rows, i, patch, cfg) => easeToRpe(rows.map((r, j) => (j === i ? { ...r, done: true, ...patch } : r)), cfg, 5)
const logged = (entry, sets, d = '2026-12-01') => ({ id: d, d, rid: 'r', entries: [{ ...entry, rid: 'r', sets }] })
const next = (cfg, sets, d) => nextPrescription(state(cfg, [logged(build(cfg), sets, d)]), cfg, { id: 'r' })

describe('back-off sets', () => {
  it('follow the top sets at their own weight and reps', () => {
    const rows = work(build(heavy))
    expect(rows.map(r => [r.w, r.r, !!r.backoff])).toEqual([[275, 6, false], [235, 8, true], [235, 8, true]])
  })

  it('land on the plates the exercise uses, also after the top set changed', () => {
    const more = { plateUse: { bar: { unit: 'lb', sizes: [45, 25, 10, 5], _ts: 1 } } }
    const rows = build({ ...heavy, weight: 315 }, [], more).sets
    expect(ws(rows)).toEqual([315, 275, 275])
    const grid = dropGrid({ ...state(heavy), ...more }, { id: BENCH })
    expect(ws(followTopSet(rows.map(r => (r.w === 315 ? { ...r, w: 275 } : r)), heavy, grid, 45))).toEqual([275, 235, 235])
  })

  it('move up with the top set, which alone decides', () => {
    const entry = build(heavy)
    const sets = [{ w: 275, r: 6, done: true }, { w: 235, r: 5, done: true, backoff: true }, { w: 225, r: 4, done: true, backoff: true }]
    const rows = work(build(heavy, [logged(entry, sets)]))
    expect(rows.map(r => [r.w, r.r])).toEqual([[280, 4], [240, 8], [240, 8]])
  })

  it('never stand in for a top set the plan added since', () => {
    const sets = [{ w: 275, r: 6, done: true }, { w: 235, r: 8, done: true, backoff: true }]
    const rows = work(build({ ...heavy, sets: 2, prog: 'off' }, [logged(build(heavy), sets)], { startFrom: 'last' }))
    expect(ws(rows).slice(0, 2)).toEqual([275, 275])
  })

  it('a second top set is extra work, not a miss', () => {
    const sets = [{ w: 275, r: 6, done: true }, { w: 275, r: 4, done: true }, { w: 235, r: 8, done: true, backoff: true }]
    expect(readSession({ ...build(heavy), sets }).ok).toBe(true)
    expect(next(heavy, sets)).toMatchObject({ kind: 'up', weight: 280 })
  })

  it('are not offered to bodyweight, pyramid, rest-pause, timed or assisted work', () => {
    expect(backoffSetsOf({ ...heavy, bodyweight: true })).toBe(null)
    expect(backoffSetsOf({ ...heavy, pyramid: [8, 6] })).toBe(null)
    expect(backoffSetsOf({ ...heavy, intensifier: { type: 'restpause' } })).toBe(null)
    expect(backoffSetsOf({ ...heavy, mode: 'time' })).toBe(null)
    expect(backoffSetsOf({ ...heavy, assisted: true })).toBe(null)
    expect(backoffSetsOf({ ...heavy, backoffSets: undefined })).toBe(null)
  })

  it('split per side, and the last one can be the one to failure', () => {
    const rows = work(build({ ...heavy, side: true, lastToFailure: true }))
    expect(rows.map(isSideSet)).toEqual([true, true, true])
    expect(rows[1].sides.L).toMatchObject({ w: 235, r: 4 })
    expect(rows.map(r => !!r.failure)).toEqual([false, false, true])
  })

  it('land on a bar that can be loaded', () => {
    expect(backoffSetWeight(50, 15, 5, 45)).toBe(45)
    expect(backoffSetWeight(45, 15, 5, 45)).toBe(45)
    expect(backoffSetWeight(0, 15, 5, 45)).toBe(0)
  })

  it('follow an edit of the top set, but not one of your own', () => {
    const rows = work(build(heavy))
    rows[0].w = 265
    rows[2] = { ...rows[2], w: 200, weightOrigin: 'manual' }
    expect(ws(followTopSet(cascadeWeight(rows, 0, 265, null, 0, { prev: 275 }), heavy, 5))).toEqual([265, 225, 200])
  })

  it('read as what they are, and count in the planned sets', () => {
    expect(setsRepsOf(heavy)).toBe('1 × 4–6 + 2 × 8 at −15%')
    expect(exLine(heavy, 'lb')).toBe('1 × 4–6 + 2 × 8 at −15% · 275 lb')
    const one = loadOfRoutine({ ex: [{ ...heavy, backoffSets: undefined }] })
    const all = loadOfRoutine({ ex: [heavy] })
    const m = Object.keys(one)[0]
    expect(all[m]).toBeCloseTo(one[m] * 3)
  })

  it('freestyle repeats the top sets and adds the same back-off sets', () => {
    const entry = build(heavy)
    expect(freestyleConfig(state(heavy, [logged(entry, work(entry).map(r => ({ ...r, done: true })))]), { id: BENCH }).sets).toBe(1)
  })
})

describe('a set harder than the target', () => {
  it('bench: 275 × 5 at RPE 10 with a target of 9 takes the back-offs to 225', () => {
    const rows = rate(work(build(heavy)), 0, { r: 5, rpe: 10 }, heavy)
    expect(ws(rows)).toEqual([275, 225, 225])
    expect(easedSets(rows, heavy)).toEqual({ rpe: 10, target: 9, from: 235, to: 225 })
  })

  it('light squat: 245 × 8 at RPE 8 with a target of 7 takes the other sets to 240', () => {
    expect(ws(rate(work(build(light)), 0, { r: 8, rpe: 8 }, light))).toEqual([245, 240, 240])
    expect(ws(rate(work(build(light)), 0, { r: 8, rir: 2 }, light))).toEqual([245, 240, 240])
  })

  it('leaves the weight alone on target, easier, unrated or without a target', () => {
    const rows = work(build(light))
    for (const p of [{ r: 8, rpe: 7 }, { r: 8, rpe: 5 }, { r: 8 }]) expect(ws(rate(rows, 0, p, light))).toEqual([245, 245, 245])
    expect(ws(rate(rows, 0, { r: 8, rpe: 10 }, { ...light, rpeTarget: undefined }))).toEqual([245, 245, 245])
  })

  it('goes back when the rating is changed or cleared', () => {
    const hard = rate(work(build(light)), 0, { r: 8, rpe: 10 }, light)
    expect(ws(hard)).toEqual([245, 225, 225])
    expect(ws(rate(hard, 0, { rpe: 8 }, light))).toEqual([245, 240, 240])
    const cleared = rate(hard, 0, { rpe: null }, light)
    expect(ws(cleared)).toEqual([245, 245, 245])
    expect(cleared.some(r => 'rpeFrom' in r)).toBe(false)
  })

  it('adds up over the sets, and leaves logged and hand-set ones alone', () => {
    const one = rate(work(build(light)), 0, { r: 8, rpe: 8 }, light)
    expect(ws(rate(one, 1, { r: 8, rpe: 8 }, light))).toEqual([245, 240, 235])
    expect(ws(rate(one, 1, { r: 8, rpe: 7 }, light))).toEqual([245, 240, 240])
    const own = one.map((r, i) => (i === 2 ? { ...r, w: 200, weightOrigin: 'manual' } : r))
    expect(ws(rate(own, 0, { rpe: 10 }, light))).toEqual([245, 225, 200])
  })

  it('a hard back-off set is the point of it and changes nothing', () => {
    expect(ws(rate(work(build(heavy)), 1, { r: 8, rpe: 10 }, heavy))).toEqual([275, 235, 235])
  })

  it('can be undone, and stays undone', () => {
    const back = keepPlannedWeights(rate(work(build(heavy)), 0, { r: 5, rpe: 10 }, heavy))
    expect(ws(back)).toEqual([275, 235, 235])
    expect(ws(easeToRpe(back, heavy, 5))).toEqual([275, 235, 235])
    expect(easedSets(back, heavy)).toBe(null)
  })

  it('a weight corrected afterwards moves the plan, a lighter one changed is your own', () => {
    const hard = rate(work(build(light)), 0, { r: 8, rpe: 8 }, light)
    const top = hard.map((r, i) => (i === 0 ? { ...r, w: 255 } : r))
    expect(ws(easeToRpe(cascadeWeight(top, 0, 255, null, 0, { prev: 245 }), light, 5))).toEqual([255, 250, 250])
    const mine = hard.map((r, i) => (i === 1 ? { ...r, w: 230, rpeFrom: undefined, weightOrigin: 'manual' } : r))
    const after = easeToRpe(cascadeWeight(mine, 1, 230, null, 0, { prev: 240 }), light, 5)
    expect(ws(after)).toEqual([245, 230, 230])
  })

  it('keeps the planned weight only while the session runs, in the right unit', () => {
    const rows = rate(work(build(light)), 0, { r: 8, rpe: 8 }, light)
    expect(mapSetWeights(rows[1], v => v * 2)).toMatchObject({ w: 480, rpeFrom: 490 })
    const entry = { ...build(light), sets: rows.map(r => ({ ...r, done: true })) }
    const done = buildCompletedWorkout({ id: 'a', d: '2026-12-01', start: 1, entries: [entry] }, { end: 2000, prs: [] })
    expect(ws(done.entries[0].sets)).toEqual([245, 240, 240])
    expect(done.entries[0].sets.some(r => 'rpeFrom' in r)).toBe(false)
  })

  it('ignores a target outside RPE 6 to 10', () => {
    expect(rpeTargetOf({ ...light, rpeTarget: 3 })).toBe(null)
    expect(rpeTargetOf({ ...light, rpeTarget: 8.5 })).toBe(8.5)
  })
})

describe('the next weight with a target', () => {
  const top = (r, rpe) => [{ w: 275, r, done: true, ...(rpe ? { rpe } : {}) }, { w: 235, r: 8, done: true, backoff: true }]
  it('top of the range within the target adds weight, over it repeats', () => {
    expect(next(heavy, top(6, 9))).toMatchObject({ kind: 'up', weight: 280, reps: 4 })
    expect(next(heavy, top(6))).toMatchObject({ kind: 'up', weight: 280 })
    expect(next(heavy, top(6, 10))).toMatchObject({ kind: 'hold', weight: 275, reps: 6 })
  })
  it('inside the range: early when easy, one more rep on target, the same again when too hard', () => {
    expect(next(heavy, top(5, 7))).toMatchObject({ kind: 'up', weight: 280, reps: 4 })
    expect(next(heavy, top(5, 8))).toMatchObject({ kind: 'hold', weight: 275, reps: 6 })
    expect(next(heavy, top(5, 10))).toMatchObject({ kind: 'hold', weight: 275, reps: 5 })
    expect(next(heavy, top(3, 7))).toMatchObject({ kind: 'hold', weight: 275 })
  })
  it('light squat: 245 again after the first set felt like an 8, even with lighter sets after it', () => {
    const sets = [{ w: 245, r: 8, rpe: 8, done: true }, { w: 240, r: 8, done: true }, { w: 240, r: 8, done: true }]
    const plan = next(light, sets)
    expect(plan).toMatchObject({ kind: 'hold', weight: 245, reps: 8 })
    expect(plan.why.slice(1)).toEqual([8, 7])
  })
  it('holds under linear and steady progression too', () => {
    const sets = [1, 2, 3].map(() => ({ w: 245, r: 8, rpe: 9, done: true }))
    expect(next({ ...light, prog: 'linear', repsMin: undefined }, sets)).toMatchObject({ kind: 'hold', weight: 245 })
    const steady = { ...light, prog: 'steady' }
    const entry = { ...build(steady), target: { ...steady, reps: 8 } }
    expect(nextPrescription(state(steady, [logged(entry, sets)]), steady, { id: 'r' })).toMatchObject({ kind: 'hold', weight: 245, reps: 8 })
  })
  it('a set taken to failure on purpose is not read as a hard one', () => {
    const sets = [{ w: 245, r: 8, done: true }, { w: 245, r: 8, done: true }, { w: 245, r: 8, rpe: 10, failure: true, done: true }]
    expect(next(light, sets)).toMatchObject({ kind: 'up', weight: 250 })
  })
})

describe('back-off sets and a target written from a description (the MCP server)', () => {
  const S = () => ({ unit: 'lb', routines: [], week: {}, workouts: [] })
  const make = ex => createRoutine(S(), { name: 'Bench A', exercises: [{ exercise: BENCH, sets: 1, reps: 6, ...ex }] })
  it('saves both, and refuses them where they mean nothing', () => {
    expect(make({ backoff: { sets: 2 }, target_rpe: 9 }).routine.ex[0]).toMatchObject({
      sets: 1, backoffSets: { sets: 2, pct: 15, reps: 6 }, rpeTarget: 9,
    })
    expect(make({ target_rpe: 3 }).problems[0].field).toBe('exercises[0].target_rpe')
    const plank = createRoutine(S(), { name: 'X', exercises: [{ exercise: BENCH, seconds: 30, backoff: { sets: 2, reps: 5 } }] })
    expect(plank.problems[0].field).toBe('exercises[0].backoff')
  })
})
