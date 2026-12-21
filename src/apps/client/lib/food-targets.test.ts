import { describe, expect, it } from 'vitest'
import {
  balanceWeek,
  bodyOk,
  confidenceLevel,
  gramsPerKg,
  macroFit,
  nearestPace,
  nextCheckIn,
  paceNow,
  perKgFrom,
  restDayLess,
  shareOf,
  slowerPace,
  splitGrams,
  switchPaceUnit,
  trainingDaysFromLog,
  weekBalance
} from './food-targets.ts'

describe('the first answers', () => {
  it('checks the body answers', () => {
    expect(bodyOk({ birthYear: 1996, heightCm: 180, weightKg: 80 }, 2026)).toBe(true)
    expect(bodyOk({ birthYear: 2020, heightCm: 180, weightKg: 80 }, 2026)).toBe(false)
    expect(bodyOk({ birthYear: 1996, heightCm: 18, weightKg: 80 }, 2026)).toBe(false)
    expect(bodyOk({ birthYear: 1996, heightCm: 180, weightKg: null }, 2026)).toBe(false)
    expect(bodyOk({ birthYear: 1996, heightCm: 180, weightKg: 80, restingKcal: 100 }, 2026)).toBe(false)
  })
  it('reads training days a week from the last four weeks of workouts', () => {
    const days = [
      '2026-12-01',
      '2026-12-01',
      '2026-12-03',
      '2026-12-05',
      '2026-12-08',
      '2026-12-10',
      '2026-12-12',
      '2026-11-01'
    ]
    expect(trainingDaysFromLog(days, '2026-12-14')).toBe(2) // 6 days in 4 weeks
    expect(trainingDaysFromLog([], '2026-12-14')).toBeNull()
  })
})

describe('macros', () => {
  it('splits energy by a preset', () => {
    expect(splitGrams(2000, 25, 45, 30)).toEqual({ protein: 125, carbohydrate: 225, fat: 67 })
  })
  it('sets protein and fat per kg, carbs take the rest', () => {
    const none = { protein: null, fat: null }
    expect(gramsPerKg({ protein: 2, fat: 0.8 }, 80, 2400, none)).toEqual({ protein: 160, fat: 65, carbohydrate: 295 })
    expect(gramsPerKg({ protein: 2, fat: 0.8 }, 80, null, none)).toEqual({ protein: 160, fat: 65 })
    // one that is left empty keeps its grams, and without any the carbs cannot be worked out
    const emptied = { protein: null, fat: 0.8 }
    expect(gramsPerKg(emptied, 80, 2400, { protein: 150, fat: 90 })).toEqual({
      protein: 150,
      fat: 65,
      carbohydrate: 305
    })
    expect(gramsPerKg(emptied, 80, 2400, none)).toEqual({ protein: null, fat: 65 })
    expect(perKgFrom({ protein: 160, fat: null }, 80)).toEqual({ protein: 2, fat: 0.8 })
    expect(perKgFrom({ protein: 900, fat: 10 }, 80)).toEqual({ protein: 4, fat: 0.3 })
  })
  it('says whether the macros add up to the energy', () => {
    expect(macroFit(2000, 150, 200, 67)).toEqual({ sum: 2003, off: 3, fits: true })
    expect(macroFit(2000, 150, 300, 67)!.fits).toBe(false)
    expect(macroFit(2000, null, 200, 67)).toBeNull()
    expect(shareOf(2000, 150, 4)).toBe(30)
    expect(shareOf(null, 150, 4)).toBeNull()
  })
})

describe('training days and your own week', () => {
  it('rest days give back what training days get', () => {
    expect(restDayLess(200, 3)).toBe(150)
    expect(restDayLess(200, 0)).toBe(0)
    expect(restDayLess(200, 7)).toBe(0)
  })
  it('balances a custom week, leaving the high days alone', () => {
    const week = [0, 0, 0, 0, 0, 500, 300]
    expect(weekBalance(week)).toBe(800)
    const out = balanceWeek(week)
    expect(weekBalance(out)).toBe(0)
    expect(out.slice(5)).toEqual([500, 300])
    expect(balanceWeek([0, 0, 0, 0, 0, 0, 0])).toEqual([0, 0, 0, 0, 0, 0, 0])
  })
})

describe('the check-in pace', () => {
  it('picks the pace in force', () => {
    expect(paceNow({ reached: true, kgPerWeek: -0.5 }, { kgPerWeek: -0.5 })).toBe(0)
    expect(paceNow({ reached: false, kgPerWeek: -0.25, fullKgPerWeek: -0.5 }, undefined)).toBe(-0.5)
    expect(paceNow({ reached: false, kgPerWeek: -0.4 }, { pctPerWeek: -0.5 })).toBe(-0.5)
    expect(paceNow({ reached: false, kgPerWeek: -0.4 }, { kgPerWeek: -0.75 })).toBe(-0.75)
  })
  it('keeps about the same pace when switching between kg and %', () => {
    expect(switchPaceUnit('pct', -0.4, 80)).toEqual({ pctPerWeek: -0.5, kgPerWeek: undefined })
    expect(switchPaceUnit('kg', -0.6, 80)).toEqual({ kgPerWeek: -0.5, pctPerWeek: undefined })
    expect(nearestPace(0.4)).toBe(0.5)
  })
  it('offers a slower pace only when lifts slip on a real cut', () => {
    expect(slowerPace('slipping', -0.75)).toBe(-0.5)
    expect(slowerPace('slipping', -0.25)).toBeNull()
    expect(slowerPace('holding', -0.75)).toBeNull()
  })
  it('names the confidence and the next date', () => {
    expect([confidenceLevel(0.8), confidenceLevel(0.5), confidenceLevel(0.1)]).toEqual(['high', 'mid', 'low'])
    expect(nextCheckIn('2026-12-28')).toBe('2027-01-04')
  })
})
