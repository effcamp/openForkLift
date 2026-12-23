import { describe, expect, it } from 'vitest'
import { syncGymInventory, switchGym } from './gym-inventory.ts'

// The machine list (#923) is one more field of an equipment profile: the gym switching that
// copies inventories in and out of profiles (gym-inventory.ts) carries it along untouched.
const base = (over = {}) => ({
  unit: 'kg', week: {}, dayPlan: {}, workouts: [], routines: [], bodyweight: [], customEx: [], favEx: [],
  exWeights: {}, exNotes: {}, barWeights: {}, gymCards: [], _ts: 100,
  equipProfiles: [{ id: 'gym', name: 'Gym', equipment: ['leverage machine', 'dumbbell'] }, { id: 'home', name: 'Home', equipment: ['dumbbell'] }],
  ...over,
})
describe('machine kinds and the gyms', () => {
  it('switching gyms carries each gym\'s machines along', () => {
    const S = base({ activeEquipId: 'gym' })
    S.equipProfiles[0].machines = ['leg-press']
    syncGymInventory(S)
    switchGym(S, 'home')
    syncGymInventory(S)
    expect(S.equipProfiles.find(p => p.id === 'gym').machines).toEqual(['leg-press'])
    expect('machines' in S.equipProfiles.find(p => p.id === 'home')).toBe(false)
  })
})
