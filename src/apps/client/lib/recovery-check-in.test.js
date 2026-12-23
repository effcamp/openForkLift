// The daily check-in's nudge of the recovery estimate (lib/recovery-check-in.ts, docs/design/FATIGUE_SETS_MODEL.md): what it moves,
// how far, and that it ends.
import { describe, expect, it } from 'vitest'
import { fatigueOf } from './recovery.ts'
import { fatigueRecoveryMs, fatigueStateOf } from './recovery-view.ts'
import { SORE_CEILING, withCheckIn } from './recovery-check-in.ts'

const HOUR = 3600e3
const T0 = new Date('2026-11-03T18:00:00').getTime()
const day = at => new Date(at).toISOString().slice(0, 10)
const did = (at, ...ex) => ({ id: 'w' + at, d: day(at), start: at, entries: ex.map(([id, n]) => ({ id, sets: Array.from({ length: n }, () => ({ w: 80, r: 8, done: true })) })) })
const CURL = '0294', SQUAT = '0043', BENCH = '0025'
const history = [did(T0, [SQUAT, 6], [BENCH, 6], [CURL, 6])]
/** The profile with the muscles answered at `at`. */
const said = (fresh, at, where = [], extra = {}) => ({ workouts: history, dayForm: { d: { fresh, where, freshAt: at, _ts: at } }, ...extra })
const plain = (S, now) => fatigueOf(S.workouts, now, {})
const nudged = (S, now) => withCheckIn(plain(S, now), S, now)
const value = (S, now, slug) => nudged(S, now).fatigue[slug]
/** Hours from `now` until `slug` reads ready, by the estimate itself, looked at every few minutes. */
const readyIn = (S, now, slug) => {
  for (let h = 0; h < 200; h += 0.05) if (value(S, now + h * HOUR, slug) < 0.25) return h
  return Infinity
}

describe('sore somewhere', () => {
  // Four hours before the training alone has the quads ready.
  const at = T0 + (readyIn({ workouts: history }, T0, 'quadriceps') - 4) * HOUR
  it('keeps the places picked recovering a while longer, Meh less so, and moves no other muscle', () => {
    const none = { workouts: history }
    const sore = said(1, at, ['quads']), meh = said(3, at, ['quads'])
    const [a, b, c] = [none, meh, sore].map(S => readyIn(S, at, 'quadriceps'))
    expect(b).toBeGreaterThan(a + 1)
    expect(c).toBeGreaterThan(b + 1)
    expect(c - a).toBeLessThanOrEqual(12.1)
    const { fatigue, nudges } = nudged(sore, at)
    const others = m => Object.entries(m).filter(([slug]) => !['quadriceps', 'hip-flexors'].includes(slug))
    expect(others(fatigue)).toEqual(others(plain(sore, at)))
    expect(Object.keys(nudges)).toContain('quadriceps')
    expect(nudges.chest).toBeUndefined()
  })
  it('reads recovering again just after it was ready, and never fatigued by itself', () => {
    const S = { workouts: history }
    const now = T0 + 40 * HOUR + readyIn(S, T0 + 40 * HOUR, 'biceps') * HOUR + HOUR
    expect(fatigueStateOf(plain(S, now).biceps)).toBe('ready')
    expect(fatigueStateOf(value(said(1, now, ['arms']), now, 'biceps'))).toBe('recovering')
    for (let h = 1; h < 100; h++) {
      const t = T0 + h * HOUR
      const was = plain(S, t), is = nudged(said(1, t, ['arms', 'chest', 'quads']), t).fatigue
      for (const slug of ['biceps', 'chest', 'quadriceps']) {
        expect(is[slug]).toBeGreaterThanOrEqual(was[slug])
        expect(is[slug]).toBeLessThanOrEqual(Math.max(was[slug], SORE_CEILING))
      }
    }
  })
  it('does not make a muscle tired that was not trained lately', () => {
    const now = T0 + 12 * 24 * HOUR
    const S = said(1, now, ['quads', 'calves', 'lower-back', 'arms'])
    expect(fatigueStateOf(value(S, now, 'quadriceps'))).toBe('ready')
    expect(value(S, now, 'biceps')).toBe(plain(S, now).biceps)
    expect(withCheckIn({ calves: 0 }, S, now).fatigue.calves).toBe(0)
  })
  it('without a place it changes nothing', () => {
    for (const fresh of [1, 3]) expect(nudged(said(fresh, at), at)).toEqual({ fatigue: plain(said(fresh, at), at), nudges: {} })
  })
})

describe('fresh', () => {
  it('makes what is left fade sooner, everywhere', () => {
    // Eighteen hours before the training alone has the quads ready.
    const at = T0 + (readyIn({ workouts: history }, T0, 'quadriceps') - 18) * HOUR, S = said(5, at)
    const was = plain(S, at), is = nudged(S, at).fatigue
    for (const slug of ['quadriceps', 'chest', 'biceps']) expect(is[slug]).toBeLessThan(was[slug])
    const gain = readyIn({ workouts: history }, at, 'quadriceps') - readyIn(S, at, 'quadriceps')
    expect(gain).toBeGreaterThan(1.5)
    expect(gain).toBeLessThanOrEqual(12)
  })
})

describe('it is a nudge', () => {
  const at = T0 + 60 * HOUR
  const each = [said(1, at, ['quads', 'arms', 'chest']), said(3, at, ['quads', 'arms', 'chest']), said(5, at)]
  it('that is gone after a day', () => {
    for (const S of each) {
      expect(nudged(S, at + 24 * HOUR)).toEqual({ fatigue: plain(S, at + 24 * HOUR), nudges: {} })
      const near = nudged(S, at + 23.9 * HOUR).fatigue
      for (const slug of ['quadriceps', 'biceps', 'chest']) expect(near[slug]).toBeCloseTo(plain(S, at + 23.9 * HOUR)[slug], 2)
    }
  })
  it('under which rest still never makes the number rise', () => {
    for (const S of each)
      for (const slug of ['quadriceps', 'biceps', 'chest', 'gluteal'])
        for (let h = 0, last = 1; h < 48; h += 0.25) {
          const v = value(S, at + h * HOUR, slug)
          expect(v).toBeLessThanOrEqual(last + 1e-12)
          last = v
        }
  })
  it('also where next to nothing is left', () => {
    const S = said(5, at)
    const left = h => withCheckIn({ biceps: 1 - Math.exp(-0.0125 * 2 ** (-h / 24)) }, S, at + h * HOUR).fatigue.biceps
    for (let h = 0; h < 30; h += 0.25) expect(left(h + 0.25)).toBeLessThanOrEqual(left(h))
  })
  it('that ends for a muscle once it is trained again', () => {
    for (const S of each) {
      const later = { ...S, workouts: [...history, did(at + 3 * HOUR, [CURL, 3])] }
      const now = at + 5 * HOUR
      expect(value(later, now, 'biceps')).toBe(plain(later, now).biceps)
      expect(value(later, now, 'quadriceps')).not.toBe(plain(later, now).quadriceps)
      const ran = { ...S, activities: { r: { id: 'r', sport: 'run', d: day(now), at: at + HOUR, min: 40, _ts: 1 } } }
      expect(value(ran, now, 'quadriceps')).toBe(plain(ran, now).quadriceps)
    }
  })
  it('that a workout going on at the time ends as well', () => {
    const w = { ...did(at - HOUR / 2, [SQUAT, 6]), end: at + HOUR }
    for (const S of each) {
      const later = { ...S, workouts: [...history, w] }
      expect(value(later, at + 2 * HOUR, 'quadriceps')).toBe(plain(later, at + 2 * HOUR).quadriceps)
    }
  })
  it('that passes over an answer from the future, and takes the one before it', () => {
    const S = said(5, at)
    const ahead = { ...S, dayForm: { ...S.dayForm, z: { fresh: 1, where: ['quads'], _ts: at + 30 * 24 * HOUR } } }
    expect(value(ahead, at, 'quadriceps')).toBe(value(S, at, 'quadriceps'))
    expect(value(ahead, at + 25 * HOUR, 'quadriceps')).toBe(plain(S, at + 25 * HOUR).quadriceps)
    // A screen drawn a moment before the tap still has it.
    expect(value(S, at - 60e3, 'quadriceps')).toBeLessThan(plain(S, at - 60e3).quadriceps)
  })
  it('of the last answer only: a new one takes its place, and one about sleep alone does not', () => {
    const S = said(1, at, ['quads'])
    const now = at + 12 * HOUR
    const next = f => ({ ...S, dayForm: { ...S.dayForm, e: { ...f, _ts: now } } })
    expect(value(next({ fresh: 5 }), now, 'quadriceps')).toBeLessThan(plain(S, now).quadriceps)
    expect(value(next({ fresh: 1 }), now, 'quadriceps')).toBe(plain(S, now).quadriceps)
    expect(value(next({ sleep: 5 }), now, 'quadriceps')).toBe(value(S, now, 'quadriceps'))
  })
  it('and the time a muscle is ready again goes by it', () => {
    for (const S of [...each, said(1, T0 + 90 * HOUR, ['quads', 'arms', 'chest']), said(5, T0 + 90 * HOUR), said(5, T0 + 30 * HOUR)])
      for (const from of [0, 6, 20])
        for (const slug of ['quadriceps', 'biceps', 'chest']) {
          const now = S.dayForm.d._ts + from * HOUR
          const { fatigue, nudges } = nudged(S, now)
          const ms = fatigueRecoveryMs(fatigue[slug], slug, nudges[slug]).toReadyMs
          expect(Math.abs((ms ?? 0) / HOUR - readyIn(S, now, slug))).toBeLessThan(0.1)
        }
  })
})
