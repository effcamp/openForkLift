import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportPath, foodExport, holdsFood, withFood, withoutFood } from './backup-food.ts'

const api = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>())
vi.mock('./api.ts', () => ({ api }))
afterEach(() => api.mockReset())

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
    api.mockResolvedValueOnce({ version: 1 })
    expect(await foodExport()).toEqual({ version: 1 })
    expect(api).toHaveBeenCalledWith('/api/nutrition/v1/me/export')
    api.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await foodExport()).toBeNull()
  })
  it('has the diary and the supplements taken as spreadsheets', () => {
    expect(exportPath('diary')).toBe('/api/nutrition/v1/me/export?format=csv&kind=diary')
    expect(exportPath('intakes')).toBe('/api/nutrition/v1/me/export?format=csv&kind=intakes')
  })
})

describe('whether a backup file has food in it', () => {
  it('is told by its lists: an export with nothing logged holds none', () => {
    expect(holdsFood({ workouts: [], food: { version: 1, diary: [{ id: 'e1' }], recipes: [] } })).toBe(true)
    expect(
      holdsFood({ workouts: [], food: { version: 1, diary: [], recipes: [], recentSearches: [{ q: 'oats' }] } })
    ).toBe(false)
    expect(holdsFood({ workouts: [] })).toBe(false)
    expect(holdsFood({ workouts: [], food: null })).toBe(false)
  })
})
