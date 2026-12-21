import { describe, it, expect } from 'vitest'
import { nextPrescription } from '../progression.ts'
import { buildSessionEntries } from '../session-start.ts'
import { buildCompletedWorkout } from '../finish-workout.ts'
import { noteCut } from '../cut-sets.ts'
import { isWarmupRow } from '../workout-model.ts'
import { EXDB, isAssisted } from '../exercises.ts'

// Sets cut for time (#475) under every rule that counts sets: the session is judged by the sets done, and
// when they met their aims it is neither a hit nor a miss. Every session here is built, lifted, cut and
// saved the way the app does it, and the next one is built from the log.
const LIFT = EXDB.find(e => e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp) && !['body weight', 'band', 'resistance band'].includes(e.eq) && !isAssisted(e.id)).id
const BODY = EXDB.find(e => e.eq === 'body weight' && e.bp !== 'cardio' && !isAssisted(e.id)).id

function rig(cfg) {
  const routine = { id: 'r', name: 'A', ex: [cfg] }
  let day = 0
  let st = { unit: 'kg', workouts: [], exWeights: {}, routines: [routine] }
  const next = (as = cfg) => nextPrescription(st, as, as === cfg ? routine : { ...routine, ex: [as] })
  const hit = s => ({ ...s, done: true })
  return {
    next,
    /** Lifts a session: `lift(row, k)` is what working set k got, `cut` the working sets taken off. */
    train({ lift = hit, cut = [], skip = false } = {}) {
      const [entry] = buildSessionEntries(st, routine)
      const at = new Map(entry.sets.filter(s => !isWarmupRow(s)).map((s, k) => [s, k]))
      const gone = entry.sets.filter(s => cut.includes(at.get(s)))
      const rows = entry.sets.map(s => ({ s, k: at.get(s) }))
      if (skip) {
        entry.skipped = true
        entry.sets = rows.map(({ s, k }) => (cut.includes(k) ? s : lift(s, k ?? -1)))
      } else {
        entry.sets = rows.filter(({ k }) => !cut.includes(k)).map(({ s, k }) => lift(s, k ?? -1))
        if (gone.length) noteCut(entry, gone)
      }
      day++
      const w = buildCompletedWorkout({ start: 1, routineId: 'r', entries: [entry] }, st, 1000)
      st = { ...st, workouts: [...st.workouts, { ...w, d: `2026-02-${String(day).padStart(2, '0')}`, routineId: 'r', entries: w.entries.map(e => ({ ...e, rid: 'r' })) }] }
      return w.entries[0]
    },
  }
}
const short = by => s => ({ ...s, r: s.r - by, done: true })
const aim = ({ weight, reps, sec, sets, rowReps, rest }) => ({ weight, reps, sec, sets, rowReps, rest })

const RULES = {
  linear: { id: LIFT, sets: 3, reps: 5, weight: 60, inc: 2.5, prog: 'linear' },
  greyskull: { id: LIFT, sets: 3, reps: 5, weight: 60, inc: 2.5, prog: 'greyskull' },
  double: { id: LIFT, sets: 3, reps: 10, repsMin: 8, weight: 60, inc: 2.5, prog: 'double' },
  steady: { id: LIFT, sets: 3, reps: 10, repsMin: 8, weight: 60, inc: 2.5, prog: 'steady' },
  triple: { id: LIFT, sets: 3, setsMax: 5, reps: 10, repsMin: 8, weight: 60, inc: 2.5, prog: 'triple' },
  density: { id: LIFT, sets: 3, reps: 8, weight: 60, inc: 2.5, prog: 'density', rest: 120, restMin: 60 },
  ladder: { id: BODY, sets: 3, reps: 12, repsMin: 5, prog: 'ladder' },
  time: { id: LIFT, sets: 3, sec: 30, mode: 'time', prog: 'time' },
  bodyweight: { id: BODY, sets: 3, reps: 10, prog: 'linear' },
}

describe.each(Object.entries(RULES))('a session with a set cut under %s', (_name, cfg) => {
  it('asks for the same again, and the next full one moves on', () => {
    const r = rig(cfg)
    r.train()
    const before = r.next()
    r.train({ cut: [2] })
    const after = r.next()
    expect(after.kind).toBe('hold')
    expect(after.weight ?? 0).toBe(before.weight ?? 0)
    expect(after.reps).toBe(before.reps ?? cfg.reps)     // left out, a target means the plan's
    expect(after.sec).toBe(before.sec)
    r.train()
    expect(aim(r.next())).not.toEqual(aim(after))
  })

  it('is no miss, however often it happens', () => {
    const r = rig(cfg)
    r.train()
    r.train({ cut: [2] })
    const once = r.next()
    for (let i = 0; i < 4; i++) r.train({ cut: [1, 2], skip: i % 2 === 0 })
    expect(r.next()).toEqual(once)
  })

  it('is judged as before when a set that was done fell short', () => {
    const under = s => (s.sec ? { ...s, sec: s.sec - 10, done: true } : short(3)(s))
    const full = rig(cfg)
    const cut = rig(cfg)
    for (const r of [full, cut]) r.train()
    full.train({ lift: under })
    const entry = cut.train({ lift: under, cut: [2] })
    expect(entry.cut).toBe(1)
    expect(aim(cut.next())).toEqual(aim(full.next()))
    expect(cut.next().why[0]).not.toMatch(/cut/)
  })
})

describe('a session with a set cut', () => {
  it('keeps a streak of misses going without adding to it', () => {
    const r = rig(RULES.steady)
    r.train()
    r.train({ lift: short(2) })
    r.train({ lift: short(2) })
    r.train({ cut: [2] })
    expect(r.next().kind).toBe('hold')
    r.train({ lift: short(2) })
    expect(r.next().kind).toBe('deload')
  })

  it('leaves a set still there and never ticked a miss', () => {
    const r = rig(RULES.linear)
    r.train()
    r.train({ cut: [2], lift: (s, k) => (k === 1 ? s : { ...s, done: true }) })
    expect(r.next().why[0]).not.toMatch(/cut/)
  })

  it('does not take the added set of triple progression for the one that was cut', () => {
    const cfg = { ...RULES.triple, repsMin: 9 }
    const r = rig(cfg)
    r.train()
    r.train()                                       // 3 × 10: a fourth set is added at 9
    const four = r.next()
    expect(four.rowReps).toEqual([10, 10, 10, 9])
    for (const k of [0, 1, 3]) {
      r.train({ cut: [k] })
      expect(r.next()).toMatchObject({ kind: 'hold', weight: 60, rowReps: [10, 10, 10, 9] })
    }
  })

  it('goes back to the top weight when the top one of descending sets was cut', () => {
    const cfg = { ...RULES.linear, backoffStep: 10 }
    const r = rig(cfg)
    r.train()
    const before = r.next()
    r.train({ cut: [0] })
    expect(r.next()).toMatchObject({ kind: 'hold', weight: before.weight, reps: 5 })
  })

  // The set that was cut may have been the heaviest one, and a heavier one is your own choice.
  it('never asks for less than it did, whichever set was cut', () => {
    const r = rig(RULES.linear)
    r.train()                                       // 62.5 next
    r.train({ cut: [2], lift: (s, k) => ({ ...s, w: 55 + k * 2.5, done: true }) })
    expect(r.next()).toMatchObject({ kind: 'hold', weight: 62.5 })
    r.train({ cut: [2], lift: s => ({ ...s, w: 70, done: true }) })
    expect(r.next()).toMatchObject({ kind: 'hold', weight: 70 })
  })

  it('leaves the weight it asked for to a plan edited afterwards', () => {
    const r = rig(RULES.linear)
    r.train()
    r.train()
    r.train({ cut: [2] })                           // at 65
    expect(r.next({ ...RULES.linear, sets: 4 })).toMatchObject({ weight: 65, reps: 5 })
    expect(r.next({ ...RULES.linear, sets: 4 }).why[0]).toMatch(/Plan changed/)
  })

  it('has its undulating day, and the weights stay with the last full sessions', () => {
    const cfg = { id: LIFT, sets: 3, reps: 8, weight: 60, inc: 2.5, prog: 'undulating' }
    const asAsked = rig(cfg)
    const beyond = rig(cfg)
    for (const r of [asAsked, beyond]) for (let i = 0; i < 3; i++) r.train()
    expect(beyond.next().dup).toBe(0)
    asAsked.train({ cut: [1, 2] })
    beyond.train({ cut: [1, 2], lift: s => ({ ...s, r: s.r + 6, done: true }) })
    expect(beyond.next().dup).toBe(1)
    expect(beyond.next().weight).toBe(asAsked.next().weight)
  })
})

describe('a workout from before sets could be cut', () => {
  it('is still short of its plan when a set is missing or unticked', () => {
    const log = (sets, extra) => ({ unit: 'kg', exWeights: {}, workouts: [1, 2, 3].map(day => ({
      d: `2026-02-0${day}`, routineId: 'r',
      entries: [{ id: LIFT, rid: 'r', target: { sets: 3, reps: 5, weight: 60, mode: 'reps' }, sets, ...extra }] })) })
    const ok = { w: 60, r: 5, done: true }
    const cfg = RULES.linear
    const missing = nextPrescription(log([ok, ok]), cfg, { id: 'r', ex: [cfg] })
    const unticked = nextPrescription(log([ok, ok, { ...ok, done: false }]), cfg, { id: 'r', ex: [cfg] })
    expect(missing.kind).toBe('deload')
    expect(unticked.kind).toBe('deload')
    expect(nextPrescription(log([ok, ok], { cut: 1 }), cfg, { id: 'r', ex: [cfg] })).toMatchObject({ kind: 'hold', weight: 60, reps: 5 })
  })
})
