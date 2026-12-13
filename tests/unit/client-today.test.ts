import { describe, expect, it } from 'vitest'
import { clientToday } from '@/server/today'

describe('clientToday', () => {
  // 00:30 in Zurich on 20 October is still the 19th in UTC
  const now = new Date('2026-10-19T22:30:00Z')

  it("takes the client's date when it is close to the server's", () => {
    expect(clientToday('2026-10-20', now)).toBe('2026-10-20')
    expect(clientToday('2026-10-18', now)).toBe('2026-10-18')
  })

  it("falls back to the server's UTC day when the date is missing, malformed or far off", () => {
    expect(clientToday(undefined, now)).toBe('2026-10-19')
    expect(clientToday(null, now)).toBe('2026-10-19')
    expect(clientToday('20.10.2026', now)).toBe('2026-10-19')
    expect(clientToday('2026-10-25', now)).toBe('2026-10-19')
  })
})
