import { describe, expect, it } from 'vitest'
import { referenceBody, referenceFor, referencePerson } from '@/lib/nutrients/dri'
import { taperFactor } from '@/modules/checkin/service'

describe('reference intakes by sex and age', () => {
  it('teenagers get their own values where they differ from adults', () => {
    expect(referenceFor('calcium', 'female', 16)).toEqual({ value: 1300, ul: 3000, limit: false })
    expect(referenceFor('calcium', 'female', 30)).toEqual({ value: 1000, ul: 2500, limit: false })
    expect(referenceFor('iron', 'female', 16)!.value).toBe(15)
    expect(referenceFor('iron', 'female', 30)!.value).toBe(18)
    expect(referenceFor('iron', 'female', 60)!.value).toBe(8)
    expect(referenceFor('magnesium', 'male', 17)!.value).toBe(410)
    expect(referenceFor('magnesium', 'male', 25)!.value).toBe(400)
    expect(referenceFor('magnesium', 'male', 40)!.value).toBe(420)
    // caffeine is a ceiling, and a lower one before 19
    expect(referenceFor('caffeine', 'male', 15)).toEqual({ value: 100, ul: null, limit: true })
    expect(referenceFor('caffeine', 'male', 19)!.value).toBe(400)
    // same value, lower upper limit
    expect(referenceFor('vitamin_a', 'male', 18)).toEqual({ value: 900, ul: 2800, limit: false })
  })

  it('"other" is the average unless the person picked a set', () => {
    expect(referenceFor('iron', 'other', 30)!.value).toBe(13)
    expect(referencePerson({ sex: 'other', birthYear: 1996 }, 2026)).toEqual({ sex: 'other', age: 30 })
    expect(referencePerson({ sex: 'other', calcAs: 'female', birthYear: 1996 }, 2026)).toEqual({
      sex: 'female',
      age: 30
    })
    expect(referencePerson({ sex: 'male', calcAs: 'female', birthYear: 2010 }, 2026)).toEqual({ sex: 'male', age: 16 })
    // no survey yet: an adult average; a child's year is lifted to the youngest band we have
    expect(referencePerson(undefined)).toEqual({ sex: 'other', age: 30 })
    expect(referencePerson({ sex: 'female', birthYear: 2020 }, 2026).age).toBe(14)
  })
  it("takes the gym's sex and birth year when the gym knows them (the one API)", () => {
    const setup = { sex: 'other' as const, calcAs: 'female' as const, birthYear: 1980 }
    expect(referenceBody(setup, null)).toBe(setup)
    expect(referencePerson(referenceBody(setup, { sex: 'male', birthYear: 1996 }), 2026)).toEqual({
      sex: 'male',
      age: 30
    })
    // only what the gym knows wins; the rest stays the setup's
    expect(referencePerson(referenceBody(setup, { sex: null, birthYear: 2000 }), 2026)).toEqual({
      sex: 'female',
      age: 26
    })
    // no setup run: the gym's profile alone is enough
    expect(referencePerson(referenceBody(undefined, { sex: 'female', birthYear: 1970 }), 2026)).toEqual({
      sex: 'female',
      age: 56
    })
    expect(referencePerson(referenceBody(undefined, { sex: 'male', birthYear: null }), 2026)).toEqual({
      sex: 'male',
      age: 30
    })
  })
})

describe('soft landing before the goal weight', () => {
  it('fades with the distance left inside four weeks of pace, never under a quarter', () => {
    expect(taperFactor(-0.5, 82, 75)).toBe(1) // far away
    expect(taperFactor(-0.5, 77, 75)).toBe(1) // exactly at the edge of the 2 kg stretch
    expect(taperFactor(-0.5, 76, 75)).toBe(0.5)
    expect(taperFactor(-0.5, 75.2, 75)).toBe(0.25)
    // a slow pace still gets a 1 kg stretch
    expect(taperFactor(-0.1, 75.5, 75)).toBe(0.5)
    // gaining works the same way round
    expect(taperFactor(0.25, 79.5, 80)).toBe(0.5)
  })

  it('does nothing without a goal, a weight or a pace, or past the goal', () => {
    expect(taperFactor(-0.5, 76, null)).toBe(1)
    expect(taperFactor(-0.5, null, 75)).toBe(1)
    expect(taperFactor(0, 76, 75)).toBe(1)
    expect(taperFactor(-0.5, 74, 75)).toBe(1)
  })
})
