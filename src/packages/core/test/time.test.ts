import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addDays,
  addMonths,
  clockOf,
  DAY_MS,
  dayFrom,
  dayNumber,
  dayOf,
  daysBetween,
  daysInMonth,
  eachDay,
  instantAt,
  isClock,
  isDay,
  isoAt,
  isoWeek,
  noonOf,
  offsetOf,
  parseInstant,
  startOfDay,
  startOfWeek,
  today,
  weekdayOf,
  zoneHere
} from '../time.ts'

// Every case runs in each zone: the device's zone must never leak into a calendar day.
// UTC (CI), Halifax (the user's, DST −4/−3), Lord Howe (+10:30/+11, a 30-minute DST shift).
const ZONES = ['UTC', 'America/Halifax', 'Australia/Lord_Howe']
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const at = (iso: string): number => Temporal.Instant.from(iso).epochMilliseconds

describe.each(ZONES)('in %s', zone => {
  const here = () => {
    vi.stubEnv('TZ', zone)
  }

  it('knows the zone it runs in', () => {
    here()
    expect(zoneHere()).toBe(zone)
  })

  it('checks calendar days and clock times strictly', () => {
    here()
    expect(isDay('2028-02-29')).toBe(true)
    expect(isDay('2027-02-29')).toBe(false)
    expect(isDay('2026-02-30')).toBe(false)
    expect(isDay('2026-2-3')).toBe(false)
    expect(isDay('2026-12-14T10:00')).toBe(false)
    expect(isDay(20261214)).toBe(false)
    expect(isClock('00:00')).toBe(true)
    expect(isClock('23:59')).toBe(true)
    expect(isClock('24:00')).toBe(false)
    expect(isClock('7:30')).toBe(false)
  })

  it('does calendar arithmetic the same in every zone, across DST and year ends', () => {
    here()
    expect(addDays('2027-03-13', 1)).toBe('2027-03-14') // Halifax springs forward on the 14th
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15')
    expect(addDays('2027-11-07', 1)).toBe('2027-11-08') // and falls back on 7 November
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(daysBetween('2027-03-01', '2027-04-01')).toBe(31)
    expect(daysBetween('2027-11-08', '2027-11-01')).toBe(-7)
    expect(daysBetween('2026-12-14', '2026-12-14')).toBe(0)
  })

  it('numbers weekdays as Date#getDay does and finds the week start', () => {
    here()
    expect(weekdayOf('2026-12-13')).toBe(0) // a Sunday
    expect(weekdayOf('2026-12-14')).toBe(1)
    expect(weekdayOf('2026-12-19')).toBe(6)
    expect(startOfWeek('2026-12-13')).toBe('2026-12-07')
    expect(startOfWeek('2026-12-13', 0)).toBe('2026-12-13')
    expect(startOfWeek('2026-12-19', 0)).toBe('2026-12-13')
    expect(startOfWeek('2027-01-01')).toBe('2026-12-28')
  })

  it('counts days, months and ISO weeks by the calendar', () => {
    here()
    expect(dayNumber('1970-01-01')).toBe(0)
    expect(dayNumber('2026-12-14') - dayNumber('2026-10-14')).toBe(61) // over the clocks going back
    expect(addMonths('2026-10-31', -3)).toBe('2026-07-31')
    expect(addMonths('2026-05-31', -3)).toBe('2026-02-28') // a shorter month: its last day
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28')
    expect(daysInMonth('2028-02-10')).toBe(29)
    expect(daysInMonth('2026-12-01')).toBe(31)
    expect(eachDay('2026-10-31', '2026-11-02')).toEqual(['2026-10-31', '2026-11-01', '2026-11-02'])
    expect(eachDay('2026-11-02', '2026-11-01')).toEqual([])
    expect(eachDay('9999-12-31', '9999-12-31')).toEqual(['9999-12-31']) // the next one is '+010000-01-01'
    expect(isoWeek('2026-10-05')).toBe('2026-W41')
    expect(isoWeek('2026-01-01')).toBe('2026-W01')
    expect(isoWeek('2027-01-01')).toBe('2026-W53')
  })

  it('puts a day on a time line at its noon and its first minute', () => {
    here()
    expect(clockOf(noonOf('2026-11-01'))).toBe('12:00')
    expect(clockOf(startOfDay('2026-11-01'))).toBe('00:00')
    // Halifax puts its clocks back on 1 November 2026: that day has 25 hours
    expect(startOfDay('2026-11-02', 'America/Halifax') - startOfDay('2026-11-01', 'America/Halifax')).toBe(
      DAY_MS + 3600e3
    )
    // Santiago skips midnight on 6 September 2026: the day begins at 01:00
    expect(clockOf(startOfDay('2026-09-06', 'America/Santiago'), 'America/Santiago')).toBe('01:00')
  })

  it("takes today from the zone it is asked for, not the device's", () => {
    here()
    // 21:30 in Halifax on 14 December is already the 15th in UTC (the evening bug in #92).
    vi.useFakeTimers({ now: at('2026-12-15T01:30:00Z'), toFake: ['Date'] })
    expect(today('America/Halifax')).toBe('2026-12-14')
    expect(today('UTC')).toBe('2026-12-15')
    expect(today('Pacific/Kiritimati')).toBe('2026-12-15')
    expect(today()).toBe(zone === 'America/Halifax' ? '2026-12-14' : '2026-12-15')
  })

  it("reads an instant's day and clock in a given zone", () => {
    here()
    const evening = at('2026-12-15T01:30:00Z')
    expect(dayOf(evening, 'America/Halifax')).toBe('2026-12-14')
    expect(clockOf(evening, 'America/Halifax')).toBe('21:30')
    expect(dayOf(evening, 'UTC')).toBe('2026-12-15')
    expect(clockOf(evening, 'UTC')).toBe('01:30')
    expect(clockOf(evening, 'Australia/Lord_Howe')).toBe('12:30')
    expect(offsetOf(evening, 'America/Halifax')).toBe('-04:00')
    expect(offsetOf(evening, 'UTC')).toBe('+00:00')
    expect(offsetOf(at('2026-07-01T00:00:00Z'), 'Australia/Lord_Howe')).toBe('+10:30')
    expect(dayOf(evening)).toBe(dayOf(evening, zone))
    expect(clockOf(evening + 0.5, 'UTC')).toBe('01:30')
  })

  it('places a wall-clock time on a day in a zone, through DST gaps and repeats', () => {
    here()
    expect(instantAt('2026-12-14', '08:00', 'America/Halifax')).toBe(at('2026-12-14T12:00:00Z'))
    expect(instantAt('2027-07-01', '08:00', 'America/Halifax')).toBe(at('2027-07-01T11:00:00Z'))
    // Spring forward: 02:30 does not exist on 14 March 2027 in Halifax; it fires at 03:30 ADT.
    expect(instantAt('2027-03-14', '02:30', 'America/Halifax')).toBe(at('2027-03-14T06:30:00Z'))
    expect(clockOf(instantAt('2027-03-14', '02:30', 'America/Halifax'), 'America/Halifax')).toBe('03:30')
    // Fall back: 01:30 on 7 November 2027 happens twice; the first one counts.
    expect(instantAt('2027-11-07', '01:30', 'America/Halifax')).toBe(at('2027-11-07T04:30:00Z'))
    // Lord Howe moves 30 minutes: 02:15 on 3 October 2027 is skipped, so 02:45.
    expect(clockOf(instantAt('2027-10-03', '02:15', 'Australia/Lord_Howe'), 'Australia/Lord_Howe')).toBe('02:45')
    expect(() => instantAt('2026-12-14', '25:00', 'UTC')).toThrow(RangeError)
    expect(instantAt('2026-12-14', '08:00')).toBe(instantAt('2026-12-14', '08:00', zone))
  })

  it('rolls over at local midnight', () => {
    here()
    const local = (s: string) => Temporal.PlainDateTime.from(s).toZonedDateTime(zone).epochMilliseconds
    vi.useFakeTimers({ now: local('2026-12-31T23:59:59'), toFake: ['Date'] })
    expect(today()).toBe('2026-12-31')
    vi.setSystemTime(local('2027-01-01T00:00:00'))
    expect(today()).toBe('2027-01-01')
  })
})

describe('instants as ISO 8601', () => {
  it('says an instant in a zone, or at an offset, and reads it back', () => {
    const ms = at('2026-07-02T02:41:00Z')
    expect(isoAt(ms, 'America/Halifax')).toBe('2026-07-01T23:41:00-03:00')
    expect(isoAt(ms, '-05:00')).toBe('2026-07-01T21:41:00-05:00')
    expect(isoAt(ms, 'Australia/Lord_Howe')).toBe('2026-07-02T13:11:00+10:30')
    expect(parseInstant(isoAt(ms, 'America/Halifax'), 'UTC')).toBe(ms)
  })
  it('reads a time without an offset in the zone given', () => {
    expect(parseInstant('2026-07-01T23:41', 'America/Halifax')).toBe(at('2026-07-02T02:41:00Z'))
    expect(parseInstant('2026-07-01T23:41Z', 'America/Halifax')).toBe(at('2026-07-01T23:41:00Z'))
  })
  it('answers null for what is no time', () => {
    for (const s of ['', 'soon', '2026-07-01', '2026-02-30T10:00', '2026-07-01T25:00', '2026-07-01T10:00[Mars/Base]'])
      expect(parseInstant(s, 'UTC')).toBe(null)
  })
  it('dayFrom is dayNumber the other way round', () => {
    for (const d of ['1969-12-31', '1970-01-01', '2024-02-29', '2026-11-01']) expect(dayFrom(dayNumber(d))).toBe(d)
  })
})
