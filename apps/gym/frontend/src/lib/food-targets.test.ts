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
  suggestTargets,
  switchPaceUnit,
  trainingDaysFromLog,
  weekBalance
} from './food-targets.ts'

const base = {
  goal: 'maintain' as const,
  sex: 'male' as const,
  birthYear: 1996,
  heightCm: 180,
  weightKg: 80,
  everyday: 'mixed' as const,
  trainingDays: 3
}

describe('first targets', () => {
  it('works out resting energy, the day and the macros (Mifflin-St Jeor)', () => {
    const s = suggestTargets(base, 2026)
    // 10*80 + 6.25*180 - 5*30 + 5 = 1780; x (1.4 + 0.15)
    expect(s.bmr).toBe(1780)
    expect(s.tdee).toBe(2759)
    expect(s.energy).toBe(2760)
    expect(s.protein).toBe(130) // 1.6 g/kg
    expect(s.fat).toBe(75) // a quarter of the energy
    expect(s.carbohydrate).toBe(390)
    expect(s.water).toBe(2800)
  })
  it('a pace shifts the energy by 7700 kcal per kg, and never below the floor', () => {
    const lose = suggestTargets({ ...base, goal: 'lose', pace: 'normal' }, 2026)
    expect(lose.adjustment).toBe(-550)
    expect(lose.protein).toBe(160)
    const tiny = suggestTargets(
      {
        ...base,
        sex: 'female',
        weightKg: 45,
        heightCm: 150,
        everyday: 'sitting',
        trainingDays: 0,
        goal: 'lose',
        pace: 'fast'
      },
      2026
    )
    expect(tiny.floored).toBe(true)
    expect(tiny.energy).toBe(1200)
  })
  it('a measured resting energy replaces the formula; "other" is the average unless told', () => {
    expect(suggestTargets({ ...base, restingKcal: 2000 }, 2026).bmr).toBe(2000)
    expect(suggestTargets({ ...base, sex: 'other' }, 2026).bmr).toBe(1780 - 83)
    expect(suggestTargets({ ...base, sex: 'other', calcAs: 'female' }, 2026).bmr).toBe(1780 - 166)
  })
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
    expect(gramsPerKg({ protein: 2, fat: 0.8 }, 80, 2400)).toEqual({ protein: 160, fat: 65, carbohydrate: 295 })
    expect(gramsPerKg({ protein: 2, fat: 0.8 }, 80, null)).toEqual({ protein: 160, fat: 65 })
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
