import { describe, expect, it } from 'vitest'
import { EXDB, isAssisted } from '../exercises.ts'
import { buildCompletedWorkout } from '../finish-workout.ts'
import { nextPrescription } from '../progression.ts'
import { buildSessionEntries } from '../session-start.ts'
import { shortSession } from '../short-session.ts'
import { isWarmupRow } from '../workout-model.ts'

// A workout short on time (#476) under every rule: it can help, never hurt. Every session is built, cut short,
// lifted and saved the way the app does it, and the next one is built from the log.
const MAIN = '0025'
const ACCESSORY = '0198'
const BODY = '0662'
const ASSISTED = EXDB.find(e => isAssisted(e.id)).id
const R = '2026-02-'

function rig(cfg) {
  const routine = { id: 'r', name: 'A', ex: [cfg] }
  let st = { unit: 'kg', workouts: [], exWeights: {}, routines: [routine] }
  const next = (as = cfg) => nextPrescription(st, as, as === cfg ? routine : { ...routine, ex: [as] })
  const save = (entries, mark, lift) => {
    const sets = e => e.sets.map(s => (isWarmupRow(s) ? { ...s, done: true } : lift(s)))
    const d = R + String(st.workouts.length + 1).padStart(2, '0')
    const active = { id: d, d, start: 1, routineIds: ['r'], entries: entries.map(e => ({ ...e, rid: 'r', sets: sets(e) })), ...mark }
    st = { ...st, workouts: [...st.workouts, buildCompletedWorkout(active, { end: 1000 })] }
  }
  return {
    next,
    full: (lift = hit) => save(buildSessionEntries(st, routine), {}, lift),
    short: (lift = hit) =>
      save(shortSession(st, buildSessionEntries(st, routine), { minutes: 30, estimate: () => 1, clocked: () => false }), { short: 30 }, lift)
  }
}
const hit = s => ({ ...s, done: true })
const plus = n => s => ({ ...s, done: true, ...(s.sec ? { sec: s.sec + 10 * n } : { r: s.r + n }) })
const under = s => ({ ...s, done: true, ...(s.sec ? { sec: s.sec - 10 } : { r: s.r - 3 }) })
const lighter = s => ({ ...s, done: true, w: (s.w || 0) - 10 })
const heavier = s => ({ ...s, done: true, w: (s.w || 0) + 10 })
const aim = ({ weight, reps, sec, sets, rowReps, rest }) => ({ weight, reps, sec, sets, rowReps, rest })

const RULES = {
  linear: { sets: 3, reps: 8, weight: 60, inc: 2.5, prog: 'linear' },
  greyskull: { sets: 3, reps: 8, weight: 60, inc: 2.5, prog: 'greyskull' },
  double: { sets: 3, reps: 10, repsMin: 8, weight: 60, inc: 2.5, prog: 'double' },
  steady: { sets: 3, reps: 10, repsMin: 8, weight: 60, inc: 2.5, prog: 'steady' },
  triple: { sets: 3, setsMax: 5, reps: 10, repsMin: 8, weight: 60, inc: 2.5, prog: 'triple' },
  density: { sets: 3, reps: 8, weight: 60, inc: 2.5, prog: 'density', restSec: 120, restMin: 60 },
  time: { sets: 3, sec: 30, mode: 'time', prog: 'time' },
  ladder: { id: BODY, sets: 3, reps: 12, repsMin: 5, prog: 'ladder' },
  bodyweight: { id: BODY, sets: 3, reps: 10, prog: 'linear' },
  assisted: { id: ASSISTED, sets: 3, reps: 8, weight: 40, inc: 5, prog: 'linear' }
}
const CASES = Object.entries(RULES).flatMap(([name, cfg]) =>
  cfg.id ? [[name, cfg]] : [[`${name}, a main lift`, { ...cfg, id: MAIN }], [`${name}, an accessory`, { ...cfg, id: ACCESSORY }]]
)

describe.each(CASES)('short workouts under %s', (_name, cfg) => {
  // The target the first short workout was built with, and what follows whatever happens in them.
  const after = (...shorts) => {
    const r = rig(cfg)
    r.full()
    const asked = r.next()
    for (const lift of shorts) r.short(lift)
    const next = r.next()
    r.full()
    return { asked, next, later: r.next() }
  }
  // What a target comes to, a field left out being the plan's.
  const numbers = p => ({
    weight: p.weight ?? cfg.weight ?? 0, reps: p.reps ?? cfg.reps, sec: p.sec ?? cfg.sec, rowReps: p.rowReps, rest: p.rest
  })

  it.each([
    { how: 'as asked', week: [hit, hit, hit] },
    { how: 'with more reps', week: [plus(6), plus(6), plus(6)] },
    { how: 'short of the reps', week: [under, under, under, under] },
    { how: 'one of each', week: [plus(6), under, hit] },
    ...(cfg.weight ? [{ how: 'lighter', week: [lighter, lighter] }, { how: 'heavier', week: [heavier, heavier] }] : [])
  ])('ask for the same again after a week of them, $how', ({ week }) => {
    const { asked, next } = after(...week)
    expect(numbers(next)).toEqual(numbers(asked))
  })

  it('do not hold up the next full session', () => {
    const { next, later } = after(plus(6), under)
    expect(aim(later)).not.toEqual(aim(next))
    expect(later.kind).not.toBe('deload')
  })
})

describe('a main lift planned with one top set', () => {
  const one = { id: MAIN, sets: 1, reps: 5, weight: 60, inc: 2.5, prog: 'linear', backoffSets: { sets: 2, pct: 15, reps: 8 } }

  it('earns its raise on a good day, and loses nothing on a bad one', () => {
    const good = rig(one)
    good.full()
    good.short()
    expect(good.next()).toMatchObject({ kind: 'up', weight: 65 })
    for (const bad of [under, lighter]) {
      const r = rig(one)
      r.full()
      for (let i = 0; i < 4; i++) r.short(bad)
      expect(r.next()).toMatchObject({ kind: 'hold', weight: 62.5 })
      expect(r.next().reps ?? one.reps).toBe(5)
      expect(r.next().why[0]).toMatch(/short workout/)
    }
  })

  it('keeps a streak of misses as it was', () => {
    const r = rig({ ...one, backoffSets: undefined })
    r.full()
    r.full(under)
    r.full(under)
    r.short(under)
    expect(r.next().kind).toBe('hold')
    r.full(under)
    expect(r.next().kind).toBe('deload')
  })
})

describe('a short workout', () => {
  it('has its undulating day, and is no measure of the weights', () => {
    const cfg = { id: ACCESSORY, sets: 3, reps: 8, weight: 60, inc: 2.5, prog: 'undulating' }
    const next = lift => {
      const r = rig(cfg)
      for (let i = 0; i < 3; i++) r.full()
      r.short(lift)
      return r.next()
    }
    expect(next(hit).dup).toBe(1)
    for (const lift of [plus(8), under, heavier]) expect(aim(next(lift))).toEqual(aim(next(hit)))
  })

  it('opens an edited plan at the reps that were asked for', () => {
    const cfg = { ...RULES.double, id: ACCESSORY, reps: 15 }
    const r = rig(cfg)
    r.full(s => ({ ...s, r: 9, done: true }))
    const asked = r.next().reps
    for (const lift of [plus(6), under]) {
      r.short(lift)
      expect(r.next({ ...cfg, reps: 16 })).toMatchObject({ weight: 60, reps: asked })
    }
  })
})

describe('sessions that open from last time', () => {
  const routine = (id, cfg) => ({ id, name: id, ex: [cfg] })
  const log = (st, r, { mark = {}, lift = hit, entries } = {}) => {
    const d = R + String(st.workouts.length + 1).padStart(2, '0')
    const built = entries ?? (mark.short ? shortSession(st, buildSessionEntries(st, r), { minutes: 30, estimate: () => 1, clocked: () => false }) : buildSessionEntries(st, r))
    const rows = built.map(e => ({ ...e, rid: r.id, sets: e.sets.map(lift) }))
    return { ...st, workouts: [...st.workouts, buildCompletedWorkout({ id: d, d, start: 1, routineIds: [r.id], entries: rows, ...mark }, { end: 1000 })] }
  }
  const start = (...routines) => ({ unit: 'kg', workouts: [], exWeights: {}, startFrom: 'last', routines })
  const rows = (st, r) => buildSessionEntries(st, r)[0].sets.map(s => s.r ?? s.min)
  const SHORT = { short: 30 }

  it('open at the reps of the last full one', () => {
    const r = routine('r', { ...RULES.linear, id: ACCESSORY, reps: 5 })
    let st = log(start(r), r, { lift: plus(2) })
    const before = rows(st, r)
    st = log(st, r, { mark: SHORT, lift: plus(4) })
    expect(before).toEqual([7, 7, 7])
    expect(rows(st, r)).toEqual(before)
  })

  it('take no reps from a short one, here or in another routine', () => {
    const cfg = { id: ACCESSORY, sets: 3, reps: 8, weight: 60, prog: 'off' }
    const [q, r] = [routine('q', cfg), routine('r', cfg)]
    expect(rows(log(log(start(q, r), q), r, { mark: SHORT, lift: plus(7) }), r)).toEqual([8, 8, 8])
    expect(rows(log(start(r), r, { mark: SHORT, lift: plus(7) }), r)).toEqual([8, 8, 8])
  })

  it('leave the bands where they are after one set', () => {
    const r = routine('r', { id: BODY, sets: 3, reps: 10, repsMin: 8, bands: ['red'], prog: 'double' })
    const st = log(start(r), r, { mark: SHORT, lift: plus(5) })
    const bands = s => buildSessionEntries(s, r)[0].sets.map(x => x.bands)
    expect(bands(start(r))[0]).toBeTruthy()
    expect(bands(st)).toEqual(bands(start(r)))
  })

  it('take no cut-off run for the last one', () => {
    const r = routine('r', { id: '2259', sets: 1, min: 30, speed: 5 })
    const st = log(log(start(r), r), r, { mark: SHORT, lift: s => ({ ...s, min: 8, done: true }) })
    expect(rows(st, r)).toEqual([30])
  })

  it('count an exercise that was done in full before time ran out', () => {
    for (const cfg of [
      { ...RULES.linear, id: MAIN, reps: 5, backoffStep: 2.5, backoff: true },
      { ...RULES.triple, id: ACCESSORY, repsMin: 9 }
    ]) {
      const r = routine('r', cfg)
      let st = start(r)
      for (let i = 0; i < 2; i++) st = log(st, r)
      const entries = buildSessionEntries(st, r)
      const next = mark => aim(nextPrescription(log(st, r, { entries, mark }), cfg, r))
      expect(next(SHORT)).toEqual(next({}))
    }
  })
})
