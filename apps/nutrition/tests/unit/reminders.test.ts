import { describe, expect, it } from 'vitest'
import { dueDoses, isPushEndpoint, localNow, waterReminderDue } from '@/modules/push/service'

const base = { from: '09:00', to: '21:00', everyMin: 120, goalMl: 2400, lastSentMs: null, nowMs: 10_000_000 }
const at = (h: number, m = 0) => h * 60 + m

describe('water reminders', () => {
  it('reminds only when more than a glass behind the share of the goal due by now', () => {
    // at 15:00, half the window is gone: 1200 ml expected
    expect(waterReminderDue({ ...base, minutes: at(15), drankMl: 800 })).toBe(true)
    expect(waterReminderDue({ ...base, minutes: at(15), drankMl: 1000 })).toBe(false) // only 200 behind
  })
  it('stays quiet outside the window, without a goal and once the goal is reached', () => {
    expect(waterReminderDue({ ...base, minutes: at(8), drankMl: 0 })).toBe(false)
    expect(waterReminderDue({ ...base, minutes: at(22), drankMl: 0 })).toBe(false)
    expect(waterReminderDue({ ...base, minutes: at(15), drankMl: 0, goalMl: 0 })).toBe(false)
    expect(waterReminderDue({ ...base, minutes: at(20, 30), drankMl: 2400 })).toBe(false)
  })
  it('waits the chosen interval between reminders', () => {
    expect(waterReminderDue({ ...base, minutes: at(15), drankMl: 0, lastSentMs: base.nowMs - 60 * 60_000 })).toBe(false)
    expect(waterReminderDue({ ...base, minutes: at(15), drankMl: 0, lastSentMs: base.nowMs - 121 * 60_000 })).toBe(true)
  })
  it('reads local date and time in a time zone', () => {
    const d = new Date('2026-10-10T22:30:00Z')
    expect(localNow(d, 'Europe/Zurich')).toEqual({ date: '2026-10-11', minutes: 30 })
    expect(localNow(d, 'America/New_York')).toEqual({ date: '2026-10-10', minutes: 18 * 60 + 30 })
  })

  it('keeps the day before until the person\'s day start, the clock stays the clock', () => {
    const d = new Date('2026-10-10T23:30:00Z') // 01:30 in Zurich on the 11th
    expect(localNow(d, 'Europe/Zurich', 4)).toEqual({ date: '2026-10-10', minutes: 90 })
    expect(localNow(d, 'Europe/Zurich', 1)).toEqual({ date: '2026-10-11', minutes: 90 })
    expect(localNow(d, 'Europe/Zurich', 0)).toEqual({ date: '2026-10-11', minutes: 90 })
    // nonsense is ignored
    expect(localNow(d, 'Europe/Zurich', 12).date).toBe('2026-10-11')
  })
})

describe('push endpoints', () => {
  it('accepts the browsers push services over https and nothing else', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true)
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true)
    expect(isPushEndpoint('https://web.push.apple.com/QAbc')).toBe(true)
    expect(isPushEndpoint('http://fcm.googleapis.com/x')).toBe(false)
    expect(isPushEndpoint('https://10.0.0.5/x')).toBe(false)
    expect(isPushEndpoint('https://evil.example/fcm.googleapis.com')).toBe(false)
  })
})

describe('supplement reminders', () => {
  const items = [
    { supplementId: 'a', name: 'Kreatin', doses: [{ time: '08:00', servings: 1, taken: false }, { time: '20:00', servings: 1, taken: false }] },
    { supplementId: 'b', name: 'Vitamin D', doses: [{ time: '08:00', servings: 2, taken: false }] },
    { supplementId: 'c', name: 'Omega 3', doses: [{ time: '08:00', servings: 1, taken: true }] },
  ]
  it('groups the open doses of one time into one reminder, only in the minutes after it', () => {
    expect(dueDoses(items, 8 * 60 + 3)).toEqual([['08:00', [{ supplementId: 'a', name: 'Kreatin', servings: 1, time: '08:00' }, { supplementId: 'b', name: 'Vitamin D', servings: 2, time: '08:00' }]]])
    expect(dueDoses(items, 7 * 60 + 59)).toEqual([])
    expect(dueDoses(items, 8 * 60 + 10)).toEqual([]) // past the window: no late nagging
  })
})
