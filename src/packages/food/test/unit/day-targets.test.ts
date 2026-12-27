import { describe, expect, it } from 'vitest'
import { adjustForDay, isTrainingDay, loopWeekOn, noteLoopWeek, trainingPerWeek, type DayTargetsConf, type LoopWeeks } from '@/lib/dayTargets'

const conf: DayTargetsConf = { enabled: true, source: 'weekdays', weekdays: [1, 3, 5], extraKcal: 200 }
const base = { energy: 2500, protein: 170, carbohydrate: 280, fat: 80 }

describe('training-day targets', () => {
  it('adds on training days, takes back on rest days, and the week adds up', () => {
    const train = adjustForDay(base, conf, true, 3)
    const rest = adjustForDay(base, conf, false, 3)
    expect(train.targets).toEqual({ energy: 2700, protein: 170, carbohydrate: 330, fat: 80 })
    expect(rest.targets!.energy).toBe(2350)
    expect(3 * train.targets!.energy! + 4 * rest.targets!.energy!).toBe(7 * 2500)
  })
  it('does nothing when off, without an energy target, or with 0 or 7 training days', () => {
    expect(adjustForDay(base, { ...conf, enabled: false }, true, 3).targets).toEqual(base)
    expect(adjustForDay({ protein: 170 }, conf, true, 3).targets).toEqual({ protein: 170 })
    expect(adjustForDay(base, conf, true, 7).delta).toBe(0)
  })
  it('knows training days by weekday or from ForkLift (done beats plan, unknown is rest)', () => {
    expect(isTrainingDay(conf, '2026-10-19', null)).toBe(true) // a Monday
    expect(isTrainingDay(conf, '2026-10-18', null)).toBe(false)
    const week = { '2026-10-20': true, '2026-10-21': false }
    const og = { done: new Set(['2026-10-14']), plan: { today: '2026-10-19', week, loop: null } }
    const c = { ...conf, source: 'opengym' as const }
    expect(isTrainingDay(c, '2026-10-14', og)).toBe(true)
    expect(isTrainingDay(c, '2026-10-20', og)).toBe(true)
    expect(isTrainingDay(c, '2026-10-21', og)).toBe(false)
    expect(isTrainingDay(c, '2026-10-15', og)).toBe(false)
    const seven = { a: true, b: false, c: true, d: false, e: true, f: false, g: false }
    expect(trainingPerWeek(c, { plan: { ...og.plan, week: seven } })).toBe(3)
    // a plan that cannot be read: what was trained still counts
    expect([isTrainingDay(c, '2026-10-14', { ...og, plan: null }), isTrainingDay(c, '2026-10-20', { ...og, plan: null })]).toEqual([true, false])
  })
  it('in a loop goes by its days, not by the weekdays', () => {
    const plan = { today: '2026-10-19', week: { '2026-10-20': true }, loop: { days: ['2026-10-22'], perWeek: 4 } }
    const og = { done: new Set(['2026-10-19']), plan }
    const on = (d: string) => isTrainingDay({ ...conf, source: 'gym' }, d, og)
    expect(['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22'].map(on)).toEqual([true, false, false, true])
  })
  it('keeps from when a loop ran, and what the weekdays said before it', () => {
    const none: LoopWeeks = []
    expect(noteLoopWeek(none, '2026-10-10', null, 3)).toBe(none)
    const on = noteLoopWeek(none, '2026-10-10', 4, 3)
    expect(noteLoopWeek(on, '2026-10-15', 4, 2)).toBe(on)
    const off = noteLoopWeek(on, '2026-10-20', null, 2)
    const at = (notes: LoopWeeks) => ['2026-10-09', '2026-10-10', '2026-10-19', '2026-10-20'].map((d) => loopWeekOn(notes, d)?.perWeek)
    expect(at(off)).toEqual([3, 4, 4, null])
    // the next loop keeps what the weekdays said in between too
    expect(at(noteLoopWeek(off, '2026-10-25', 5, 1))).toEqual([3, 4, 4, 1])
    // back and forth on one day leaves nothing behind
    expect(noteLoopWeek(off, '2026-10-20', 4, 2)).toEqual(on)
    expect(at(noteLoopWeek(on, '2026-10-10', null, 3))).toEqual([null, null, null, null])
    // a number changed twice in a day: the last one holds
    const twice = noteLoopWeek(noteLoopWeek(on, '2026-10-20', 5, 2), '2026-10-20', 3, 2)
    expect(twice).toEqual([...on, { from: '2026-10-20', loop: true, perWeek: 3 }])
  })
  it('a day gone by keeps the rule it had', () => {
    const c = { ...conf, source: 'gym' as const }
    const week = { '2026-10-19': true, '2026-10-20': true }
    const notes = noteLoopWeek([], '2026-10-20', 4, 3)
    const looping = { done: new Set<string>(), plan: { today: '2026-10-20', week, loop: { days: [], perWeek: 4 } } }
    expect(['2026-10-19', '2026-10-20'].map((d) => isTrainingDay(c, d, looping, notes))).toEqual([true, false])
    const stopped = { done: new Set<string>(), plan: { today: '2026-10-21', week: { ...week, '2026-10-21': true }, loop: null } }
    const after = noteLoopWeek(notes, '2026-10-21', null, 3)
    expect(['2026-10-20', '2026-10-21'].map((d) => isTrainingDay(c, d, stopped, after))).toEqual([false, true])
  })
})

describe('training-day targets: limits', () => {
  it('rest days never drop below three quarters of the base, and repeated weekdays count once', () => {
    const r = adjustForDay({ energy: 2000, carbohydrate: 200 }, { enabled: true, source: 'weekdays', weekdays: [1, 2, 3, 4, 5, 6], extraKcal: 1000 }, false, 6)
    expect(r.targets!.energy).toBe(1500)
    expect(trainingPerWeek({ enabled: true, source: 'weekdays', weekdays: [1, 1, 1], extraKcal: 200 })).toBe(1)
  })
  it('a custom week moves each weekday by its own amount, carbs carry it', () => {
    // Sunday first: a refeed Saturday, lower weekdays
    const c: DayTargetsConf = { ...conf, source: 'custom', perDay: [0, -100, -100, -100, -100, -100, 500] }
    expect(adjustForDay(base, c, null, 0, '2026-10-24').targets).toEqual({ energy: 3000, protein: 170, carbohydrate: 405, fat: 80 }) // a Saturday
    expect(adjustForDay(base, c, null, 0, '2026-10-19')).toMatchObject({ delta: -100, targets: { energy: 2400, carbohydrate: 255 } })
    expect(adjustForDay(base, c, null, 0, '2026-10-18').delta).toBe(0)
    expect(isTrainingDay(c, '2026-10-19', null)).toBe(null)
    // never below 60 % of the base, whatever was typed
    expect(adjustForDay(base, { ...c, perDay: [-1500, 0, 0, 0, 0, 0, 0] }, null, 0, '2026-10-18').targets!.energy).toBe(1500)
  })
})
