// Times of day as a person reads them (issue #492): AM/PM, from an instant or from a stored 'HH:MM'.
import { describe, expect, it } from 'vitest'
import { fmtClock, fmtClockTime } from '../format.ts'
import { clockOf, instantAt } from '../time.ts'

describe('fmtClockTime', () => {
  it('writes a stored time as AM/PM, midnight and noon included', () => {
    const shown = Object.fromEntries(
      ['00:00', '00:05', '01:00', '09:07', '11:59', '12:00', '12:30', '13:12', '23:59'].map(c => [c, fmtClockTime(c)])
    )
    expect(shown).toEqual({
      '00:00': '12:00\u00a0AM',
      '00:05': '12:05\u00a0AM',
      '01:00': '1:00\u00a0AM',
      '09:07': '9:07\u00a0AM',
      '11:59': '11:59\u00a0AM',
      '12:00': '12:00\u00a0PM',
      '12:30': '12:30\u00a0PM',
      '13:12': '1:12\u00a0PM',
      '23:59': '11:59\u00a0PM'
    })
  })

  it('reads what an older profile may hold, and says nothing for what is not a time', () => {
    expect(fmtClockTime('8:05')).toBe('8:05\u00a0AM')
    expect(['24:00', '12:60', 'noon', '', null, undefined].map(fmtClockTime)).toEqual(['', '', '', '', '', ''])
  })
})

describe('fmtClock', () => {
  it('writes an instant on this device’s clock, whatever its zone', () => {
    const at = (clock: string) => fmtClock(instantAt('2026-12-21', clock))
    expect(['00:00', '00:05', '12:00', '13:12'].map(at)).toEqual([
      '12:00\u00a0AM',
      '12:05\u00a0AM',
      '12:00\u00a0PM',
      '1:12\u00a0PM'
    ])
  })

  it('says the same as clockOf, also around a clock change', () => {
    // Halifax falls back on 2026-11-01, Lord Howe springs forward by half an hour on 2026-10-04.
    for (const day of ['2026-11-01', '2026-10-04']) {
      const start = instantAt(day, '00:00')
      for (let ms = start; ms < start + 6 * 3600e3; ms += 30 * 60e3)
        expect(fmtClock(ms)).toBe(fmtClockTime(clockOf(ms)))
    }
  })

  it('has seconds when asked, and nothing for what is not an instant', () => {
    expect(fmtClock(instantAt('2026-12-21', '13:12') + 5_400, { seconds: true })).toBe('1:12:05\u00a0PM')
    expect([undefined, null, Number.NaN, 'x'].map(v => fmtClock(v))).toEqual(['', '', '', ''])
  })
})
