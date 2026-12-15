import { describe, expect, it } from 'vitest'
import { canonicalNumber } from './number-input.ts'

describe('what a number field reads back', () => {
  it('typed "," and "." both mean the decimal separator', () => {
    for (const typed of ['7', '72', '72,', '72.', '72,5', '72.5', '0,25', '.5', ',5']) {
      expect(canonicalNumber(typed)).toBe(typed.replace(',', '.'))
    }
    // Key by key it is always a decimal, also before three digits.
    expect(canonicalNumber('1,234')).toBe('1.234')
    // A second separator typed by a slipping thumb is dropped.
    expect(canonicalNumber('72.5.')).toBe('72.5')
    expect(canonicalNumber('72,5,')).toBe('72.5')
    expect(canonicalNumber('72.5,')).toBe('72.5')
  })

  it.each([
    ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['1.234.567', 1234567], ['1,234,567', 1234567],
    ['12.345.678,25', 12345678.25], ['1 234,5', 1234.5], ['1 234,5', 1234.5], ["1'234.5", 1234.5],
    ['72,5', 72.5], ['72.5', 72.5], ['72,5 kg', 72.5], ['0,125', 0.125], ['0.125', 0.125],
    // One separator before three digits: a comma groups, a point is the decimal one.
    ['1,234', 1234], ['1.234', 1.234],
  ])('a pasted "%s" keeps its size', (text, want) => {
    expect(Number(canonicalNumber(text, { bulk: true }))).toBe(want)
  })

  it('drops everything that is not part of a number', () => {
    expect(canonicalNumber('abc')).toBe('')
    expect(canonicalNumber('-5')).toBe('5')
    expect(canonicalNumber(null)).toBe('')
    expect(canonicalNumber('1e5')).toBe('15')
  })
})
