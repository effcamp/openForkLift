import { describe, expect, it } from 'vitest'
import { titleFor } from '@/components/DocTitle'

describe('document title', () => {
  it('puts the screen heading first', () => {
    expect(titleFor('Stats')).toBe('Stats · ForkLift Nutrition')
    expect(titleFor('  Iron:\n good sources ')).toBe('Iron: good sources · ForkLift Nutrition')
  })
  it('falls back to the app name', () => {
    expect(titleFor(null)).toBe('ForkLift Nutrition')
    expect(titleFor('')).toBe('ForkLift Nutrition')
    expect(titleFor('ForkLift Nutrition')).toBe('ForkLift Nutrition')
  })
})
