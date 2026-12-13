import { afterEach, describe, expect, it, vi } from 'vitest'
import { localISO, setDayStart } from '@/lib/client/format'

describe('the day start', () => {
  afterEach(() => {
    setDayStart(0)
    vi.useRealTimers()
  })

  it('keeps "today" on the evening before until the chosen hour', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 15, 1, 30)) // 01:30 local on 15 Nov
    expect(localISO()).toBe('2026-11-15')
    setDayStart(4)
    expect(localISO()).toBe('2026-11-14')
    vi.setSystemTime(new Date(2026, 10, 15, 4, 0))
    expect(localISO()).toBe('2026-11-15')
    // a given date is written as it is: the day start only moves "now"
    expect(localISO(new Date(2026, 10, 15, 1, 30))).toBe('2026-11-15')
  })

  it('ignores hours outside 0 to 6', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 15, 1, 30))
    setDayStart(9)
    expect(localISO()).toBe('2026-11-15')
    setDayStart(undefined)
    expect(localISO()).toBe('2026-11-15')
  })
})
