import { describe, expect, it } from 'vitest'
import { titleFor } from '@/components/DocTitle'

describe('document title', () => {
  it('puts the screen heading first', () => {
    expect(titleFor('Stats')).toBe('Stats · openNutrition')
    expect(titleFor('  Iron:\n good sources ')).toBe('Iron: good sources · openNutrition')
  })
  it('falls back to the app name', () => {
    expect(titleFor(null)).toBe('openNutrition')
    expect(titleFor('')).toBe('openNutrition')
    expect(titleFor('openNutrition')).toBe('openNutrition')
  })
})
