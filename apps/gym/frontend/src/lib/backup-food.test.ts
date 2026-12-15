import { afterEach, describe, expect, it } from 'vitest'
import { foodExport, withFood, withoutFood } from './backup-food.ts'
import { _setTransport } from './food-api.ts'

afterEach(() => _setTransport(null))

describe('one backup for gym and food', () => {
  it('adds the food export to the profile, and nothing when there is none', () => {
    const S = { unit: 'kg', workouts: [] }
    expect(withFood(S, { diary: [1] })).toEqual({ unit: 'kg', workouts: [], food: { diary: [1] } })
    expect(withFood(S, null)).toBe(S)
  })
  it('leaves the food part out of a backup read back', () => {
    expect(withoutFood({ unit: 'kg', food: { diary: [] } })).toEqual({ unit: 'kg' })
    const S = { unit: 'kg' }
    expect(withoutFood(S)).toBe(S)
  })
  it('reads the food export, and says null when the server does not answer', async () => {
    const paths: string[] = []
    _setTransport(async p => {
      paths.push(p)
      return { version: 1 }
    })
    expect(await foodExport()).toEqual({ version: 1 })
    expect(paths).toEqual(['/api/nutrition/v1/me/export'])
    _setTransport(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await foodExport()).toBeNull()
  })
})
