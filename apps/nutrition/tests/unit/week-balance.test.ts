import { describe, expect, it } from 'vitest'
import { mondayOf, weekBalance } from '@/lib/weekBalance'

describe('week balance', () => {
  it('starts the week on Monday', () => {
    expect(mondayOf('2026-10-17')).toBe('2026-10-12') // Saturday
    expect(mondayOf('2026-10-12')).toBe('2026-10-12')
    expect(mondayOf('2026-10-18')).toBe('2026-10-12') // Sunday
  })
  it('adds up full days from Monday to yesterday, needs two of them', () => {
    const day = (date: string, energy: number, extra = {}) => ({ date, logged: true, incomplete: false, energy, target: 2000, ...extra })
    const days = [day('2026-10-11', 3000), day('2026-10-12', 1700), day('2026-10-13', 1900), day('2026-10-14', 900, { incomplete: true }), day('2026-10-15', 2100), day('2026-10-17', 500)]
    expect(weekBalance(days, '2026-10-17')).toEqual({ kcal: -300, days: 3 })
    expect(weekBalance(days, '2026-10-13')).toBeNull()
  })
})
