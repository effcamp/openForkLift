import { describe, expect, it } from 'vitest'
import { fmtChatTimestamp } from './format.ts'

describe('fmtChatTimestamp', () => {
  const now = new Date(2026, 9, 10, 23, 55).getTime()

  it('gives the date and the time of another day, as the app writes them', () => {
    expect(fmtChatTimestamp(new Date(2026, 9, 9, 13, 5).getTime(), now)).toBe('9 Oct · 13:05')
  })

  it('keeps same-day timestamps time-only in the local time zone', () => {
    expect(fmtChatTimestamp(new Date(2026, 9, 10, 0, 5).getTime(), now)).toBe('00:05')
  })
})
