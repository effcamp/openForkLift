// Quiet hours (Settings, Notifications): the window, over midnight, in the person's own time zone.
import { describe, expect, it } from 'vitest'
import { inQuietHours, quietNow } from '@/modules/push/service'

const at = (h: number, m = 0) => h * 60 + m

describe('quiet hours window', () => {
  it('is off by default and when switched off', () => {
    expect(inQuietHours(undefined, at(3))).toBe(false)
    expect(inQuietHours(null, at(3))).toBe(false)
    expect(inQuietHours({ enabled: false, from: '22:00', to: '07:00' }, at(3))).toBe(false)
    expect(quietNow({}, new Date('2026-11-17T02:00:00Z'))).toBe(false)
  })

  it('a window inside one day: from counts, to does not', () => {
    const q = { enabled: true, from: '13:00', to: '15:00' }
    expect(inQuietHours(q, at(12, 59))).toBe(false)
    expect(inQuietHours(q, at(13))).toBe(true)
    expect(inQuietHours(q, at(14, 59))).toBe(true)
    expect(inQuietHours(q, at(15))).toBe(false)
  })

  it('a window over midnight', () => {
    const q = { enabled: true, from: '22:00', to: '07:00' }
    expect(inQuietHours(q, at(21, 59))).toBe(false)
    expect(inQuietHours(q, at(22))).toBe(true)
    expect(inQuietHours(q, at(23, 59))).toBe(true)
    expect(inQuietHours(q, at(0))).toBe(true)
    expect(inQuietHours(q, at(6, 59))).toBe(true)
    expect(inQuietHours(q, at(7))).toBe(false)
    expect(inQuietHours(q, at(12))).toBe(false)
  })

  it('from = to is no window at all, not the whole day', () => {
    for (const m of [0, at(8), at(23, 59)]) expect(inQuietHours({ enabled: true, from: '08:00', to: '08:00' }, m)).toBe(false)
  })
})

describe('quiet hours right now', () => {
  const quietHours = { enabled: true, from: '22:00', to: '07:00' }
  // 2026-11-17 05:30 UTC: 06:30 in Zurich (quiet), 00:30 in New York (quiet), 14:30 in Tokyo (awake)
  const now = new Date('2026-11-17T05:30:00Z')

  it('uses the clock of the person\'s own time zone', () => {
    expect(quietNow({ quietHours, timezone: 'Europe/Zurich' }, now)).toBe(true)
    expect(quietNow({ quietHours, timezone: 'America/New_York' }, now)).toBe(true)
    expect(quietNow({ quietHours, timezone: 'Asia/Tokyo' }, now)).toBe(false)
    // 20:30 UTC: 21:30 in Zurich (still awake), 05:30 in Tokyo (quiet)
    const evening = new Date('2026-11-17T20:30:00Z')
    expect(quietNow({ quietHours, timezone: 'Europe/Zurich' }, evening)).toBe(false)
    expect(quietNow({ quietHours, timezone: 'Asia/Tokyo' }, evening)).toBe(true)
  })

  it('follows daylight saving time', () => {
    // 05:30 UTC in July is 07:30 in Zurich: the window is over
    expect(quietNow({ quietHours, timezone: 'Europe/Zurich' }, new Date('2026-07-17T05:30:00Z'))).toBe(false)
    expect(quietNow({ quietHours, timezone: 'Europe/Zurich' }, new Date('2026-07-17T04:30:00Z'))).toBe(true)
  })

  it('falls back to Zurich for a missing or broken time zone, as the reminders do', () => {
    expect(quietNow({ quietHours }, now)).toBe(true)
    expect(quietNow({ quietHours, timezone: 'Mars/Olympus' }, now)).toBe(true)
  })

  it('a later day start moves the date, never the clock: 01:30 stays inside 22:00 to 07:00', () => {
    const night = new Date('2026-11-17T00:30:00Z') // 01:30 in Zurich
    for (const dayStartHour of [0, 3, 6]) expect(quietNow({ quietHours, timezone: 'Europe/Zurich', dayStartHour }, night), String(dayStartHour)).toBe(true)
    // and a window that ends before the day start still ends by the clock
    const q = { enabled: true, from: '23:00', to: '02:00' }
    const three = new Date('2026-11-17T02:00:00Z') // 03:00 in Zurich
    expect(quietNow({ quietHours: q, timezone: 'Europe/Zurich', dayStartHour: 4 }, three)).toBe(false)
    expect(quietNow({ quietHours: q, timezone: 'Europe/Zurich', dayStartHour: 4 }, night)).toBe(true)
  })
})
