// Which of the coming days are training days for food's targets (#611).
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { chooseFixedWeek, startPass } from '../rotation.ts'
import { addDays, weekdayOf } from '../time.ts'
import { trainingPlan } from '../training-days.ts'
import type { State } from '../model.ts'

const TODAY = '2026-09-10' // a Thursday
const NOW = Date.parse(TODAY + 'T08:00:00')
const profile = (over: Record<string, unknown> = {}): State => {
  const s: unknown = {
    routines: ['a', 'b', 'c', 'own'].map(id => ({ id, name: id.toUpperCase(), ex: [] })),
    workouts: [],
    week: { 1: ['a'], 2: ['b'], 4: ['c'], 5: ['a'] },
    dayPlan: {},
    ...over
  }
  return s as State
}
const loop = (over: Record<string, unknown> = {}, sequence = ['a', 'b', 'rest', 'c']): State => {
  const s = profile({ rotation: { id: 'r1', sequence, label: '' }, ...over })
  if (!over.queue) startPass(s, TODAY, NOW)
  return s
}
const trained = (d: string, id: string, start = NOW) => ({ id: d + id, d, start, end: start + 1, routineIds: [id] })
const trainsOn = (s: State, today = TODAY) => {
  const { week, loop: l } = trainingPlan(s, today)
  return l ? l.days : Object.keys(week).filter(iso => week[iso])
}

describe('fixed weekdays', () => {
  it('a day set by hand, else its weekday, for two weeks', () => {
    const s = profile({ dayPlan: { '2026-09-11': 'rest', '2026-09-12': 'own' } })
    expect(trainingPlan(s, TODAY)).toEqual({
      today: TODAY,
      week: {
        '2026-09-10': true,
        '2026-09-11': false,
        '2026-09-12': true,
        '2026-09-14': true,
        '2026-09-15': true,
        '2026-09-17': true,
        '2026-09-18': true,
        '2026-09-21': true,
        '2026-09-22': true
      },
      loop: null
    })
  })

  // What food worked out by itself until #611 (its plannedDays).
  const asBefore = (S: State): Record<string, boolean> => {
    const known = new Set(S.routines.map(r => r.id))
    const out: Record<string, boolean> = {}
    for (let i = 0; i < 14; i++) {
      const iso = addDays(TODAY, i)
      const over = S.dayPlan?.[iso]
      const ids = over ? [over] : ([] as string[]).concat(S.week?.[weekdayOf(iso)] ?? [])
      if (ids.some(id => known.has(id))) out[iso] = true
      else if (ids.includes('rest')) out[iso] = false
    }
    return out
  }
  it('are read as food read them before, whatever was trained, with a coach’s week beside them too', () => {
    const id = fc.constantFrom('a', 'b', 'own', 'rest')
    const day = fc.integer({ min: 0, max: 13 }).map(i => addDays(TODAY, i))
    const queue = { ids: ['a', 'b'], since: NOW, startsOn: TODAY, label: 'W1' }
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.constantFrom('0', '1', '2', '3', '4', '5', '6'),
          fc.array(fc.oneof(id, fc.constant('gone')), { maxLength: 3 })
        ),
        fc.dictionary(day, id),
        fc.boolean(),
        fc.boolean(),
        (week, dayPlan, coach, done) => {
          const workouts = done ? [trained(TODAY, 'a')] : []
          const s = profile({ week, dayPlan, workouts, ...(coach ? { queue } : {}) })
          expect(trainingPlan(s, TODAY)).toEqual({ today: TODAY, week: asBefore(s), loop: null })
        }
      )
    )
  })
})

describe('a loop', () => {
  it('has no training days of its own, today included, and the weekdays from before it are none', () => {
    expect(trainingPlan(loop(), TODAY).loop).toEqual({ days: [], perWeek: null })
  })

  it('has the days set by hand, and the weekday of a routine that is not in it', () => {
    const s = loop({
      week: { 1: ['a'], 6: ['own'] },
      dayPlan: { '2026-09-10': 'b', '2026-09-15': 'c', '2026-09-19': 'rest' }
    })
    expect(trainsOn(s)).toEqual(['2026-09-10', '2026-09-12', '2026-09-15'])
  })

  it('a planned workout done early leaves its day open; one skipped stays where it was set', () => {
    const plan = {
      dayPlan: { '2026-09-10': 'b', '2026-09-12': 'a' },
      planSince: { '2026-09-10:b': NOW - 1, '2026-09-12:a': NOW - 1 }
    }
    expect(trainsOn(loop(plan))).toEqual(['2026-09-10', '2026-09-12'])
    expect(trainsOn(loop({ ...plan, workouts: [trained(TODAY, 'a')] }))).toEqual(['2026-09-10'])
    expect(trainsOn(loop(plan), '2026-09-11')).toEqual(['2026-09-12'])
  })

  it('a rest day of the loop is none, and neither is the day it goes on', () => {
    const queue = { ids: ['c'], since: NOW, startsOn: '2026-09-12', rotationId: 'r1' }
    expect(trainsOn(loop({ queue }))).toEqual([])
  })

  it('says how many workouts a week are set', () => {
    expect(trainingPlan(loop({ weekTarget: 4 }), TODAY).loop?.perWeek).toBe(4)
  })

  it('leaves its days set by hand out of the weekdays, which are those of the days before it', () => {
    const s = loop({ dayPlan: { '2026-09-12': 'b', '2026-09-14': 'rest' } })
    expect(trainingPlan(s, TODAY).week).toEqual(trainingPlan(profile(), TODAY).week)
  })

  it('still says what the weekdays are, and they are the plan again once it is off', () => {
    const s = loop()
    const fixed = trainingPlan(profile(), TODAY)
    expect(trainingPlan(s, TODAY).week).toEqual(fixed.week)
    chooseFixedWeek(s, TODAY)
    expect(trainingPlan(s, TODAY)).toEqual(fixed)
  })
})
