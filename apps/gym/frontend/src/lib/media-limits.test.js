// The sizes the editor and Settings say ("0.2 MB", "12.5 of 200 MB used").
import { describe, expect, it } from 'vitest'
import { fmtMB } from './media-limits.ts'


describe('fmtMB', () => {
  it('rounds to one decimal and drops it on a whole number, unless asked to keep it', () => {
    expect(fmtMB(0.5)).toBe('0.5')
    expect(fmtMB(2)).toBe('2')
    expect(fmtMB(2.04)).toBe('2')
    expect(fmtMB(2, { fixed: true })).toBe('2.0')
  })
})
