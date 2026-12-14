// The check-in with the gym's profile plugged in (the one API, docs/WAVE3.md step 3 area 6): the
// gym's goal weight is the one that counts, and its sex, birth year and height win over the copies.
import { describe, expect, it } from 'vitest'
import { withGymBody } from '@/modules/checkin/service'
import type { User } from '@/server/session'

const user = {
  id: 'u',
  settings: {
    targetWeightKg: 70,
    profile: {
      goal: 'lose',
      sex: 'other',
      calcAs: 'male',
      birthYear: 1990,
      heightCm: 170,
      everyday: 'mixed',
      trainingDays: 3
    }
  }
} as unknown as User

describe('withGymBody', () => {
  it('leaves the person alone without the gym', () => {
    expect(withGymBody(user, null)).toBe(user)
  })
  it('takes what the gym knows, and only that', () => {
    const u = withGymBody(user, { sex: 'female', birthYear: null, heightCm: 165, goalKg: 62 })
    expect(u.settings.targetWeightKg).toBe(62)
    expect(u.settings.profile).toMatchObject({
      sex: 'female',
      calcAs: undefined,
      birthYear: 1990,
      heightCm: 165,
      goal: 'lose'
    })
  })
  it('no goal in the gym means no goal', () => {
    expect(
      withGymBody(user, { sex: null, birthYear: null, heightCm: null, goalKg: null }).settings.targetWeightKg
    ).toBeNull()
  })
})
