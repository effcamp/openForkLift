import { describe, expect, it } from 'vitest'
import {
  activityFactor,
  ageIn,
  bodyProfile,
  carbsLeft,
  paceKcalPerDay,
  proteinGrams,
  restingKcal,
  sexTerm
} from './food-how.ts'
import { suggestTargets } from '@forklift/contract/food/targets'
import type { FoodProfile } from '@forklift/contract/food/types'

const setup: FoodProfile = {
  goal: 'lose',
  sex: 'other',
  calcAs: 'female',
  birthYear: 1990,
  heightCm: 170,
  everyday: 'mixed',
  trainingDays: 4
}

describe('how your numbers are calculated', () => {
  it('spells out the same resting energy and day as the first targets', () => {
    const s = suggestTargets({ ...setup, weightKg: 80 }, 2026)
    expect(restingKcal(setup, 80, 2026)).toBe(s.bmr)
    expect(Math.round(restingKcal(setup, 80, 2026) * activityFactor('mixed', 4))).toBeCloseTo(s.tdee, -1)
    expect(activityFactor('active', 12)).toBeCloseTo(1.95)
    expect(activityFactor('active', 7) <= 2.1).toBe(true)
  })
  it('uses the sex term of the body someone calculates as', () => {
    expect(sexTerm('male')).toBe(5)
    expect(sexTerm('female')).toBe(-161)
    expect(sexTerm('other')).toBe(-78)
    expect(sexTerm('other', 'male')).toBe(5)
    expect(ageIn(2020, 2026)).toBe(14)
  })
  it('takes the gym’s sex, birth year and height over the setup’s copies', () => {
    expect(bodyProfile(null, { sex: 'male' })).toBeNull()
    expect(bodyProfile(setup, null)).toEqual(setup)
    expect(bodyProfile(setup, { sex: 'male', birthYear: 1985, heightCm: 0 })).toMatchObject({
      sex: 'male',
      calcAs: undefined,
      birthYear: 1985,
      heightCm: 170,
      goal: 'lose'
    })
    expect(bodyProfile(setup, { sex: 'x' })).toMatchObject({ sex: 'other', calcAs: 'female' })
  })
  it('turns a pace into a day’s energy and the macros into grams', () => {
    expect(paceKcalPerDay(-0.5)).toBe(-550)
    expect(paceKcalPerDay(0.25)).toBe(275)
    expect(proteinGrams(2, 81)).toBe(160)
    expect(carbsLeft(2400, 160, 70)).toBe(283)
    expect(carbsLeft(1000, 200, 100)).toBe(0)
  })
})
