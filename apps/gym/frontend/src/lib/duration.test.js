import { describe, expect, it } from 'vitest'
import { REST_MAX, REST_PAUSE_MIN, REST_PAUSE_MAX, clampDuration, splitDuration, fmtDuration, durationText, fmtRest, stepDuration, parseDuration, REST_TIMES, REST_PAUSE_TIMES, CAP_TIMES } from './duration.ts'

describe('durations for the time picker', () => {
  it('has the ranges the picker offers: rest 0 to 15:00, a rest-pause burst 5 s to 5:00', () => {
    expect(REST_MAX).toBe(900)
    expect([REST_PAUSE_MIN, REST_PAUSE_MAX]).toEqual([5, 300])
  })

  it('clamps to whole seconds in range, and reads junk as the minimum', () => {
    expect(clampDuration(105)).toBe(105)
    expect(clampDuration(1000)).toBe(900)
    expect(clampDuration(-4)).toBe(0)
    expect(clampDuration(89.6)).toBe(90)
    expect(clampDuration('75')).toBe(75)
    expect(clampDuration(undefined)).toBe(0)
    expect(clampDuration(null, 5, 300)).toBe(5)
    expect(clampDuration(2, 5, 300)).toBe(5)
  })

  it('splits minutes and seconds', () => {
    expect(splitDuration(105)).toEqual({ m: 1, s: 45 })
    expect(splitDuration(0)).toEqual({ m: 0, s: 0 })
    expect(splitDuration(900)).toEqual({ m: 15, s: 0 })
  })

  it('steps a rest by 15 s up to 3:00 and by 30 s from there, onto round times', () => {
    const up = s => stepDuration(s, 1, REST_TIMES), down = s => stepDuration(s, -1, REST_TIMES)
    expect([0, 90, 165, 180, 210].map(up)).toEqual([15, 105, 180, 210, 240])
    expect([15, 90, 180, 210, 240].map(down)).toEqual([0, 75, 165, 180, 210])
    expect([up(107), down(107)]).toEqual([120, 105])   // 1:47 left on the running rest
    expect([up(895), down(0)]).toEqual([900, 0])
    expect(stepDuration(10, 1, REST_PAUSE_TIMES)).toBe(15)
    expect(stepDuration(60, -1, REST_PAUSE_TIMES)).toBe(55)
    expect(stepDuration(720, 1, CAP_TIMES)).toBe(780)
  })

  it('reads a typed time', () => {
    const rest = s => parseDuration(s, 'rest')
    expect(rest('130')).toBe(90)
    expect(rest('3')).toBe(180)
    expect(rest('45')).toBe(45)
    expect(rest('1000')).toBe(600)
    expect(rest('190')).toBe(150)
    expect(['1:30', '1.30', ' 1 30 ', '01:30'].map(rest)).toEqual([90, 90, 90, 90])
    expect(rest('1:00:00')).toBe(3600)
    expect(rest('١٣٠')).toBe(90)                        // an Arabic number pad
    expect(['', ':', 'abc'].map(rest)).toEqual([null, null, null])
    expect(parseDuration('8', 'sec')).toBe(8)
    expect(parseDuration('12', 'min')).toBe(720)
  })

  it('formats any value, not only the old 60/90/120/150/180 list', () => {
    expect(fmtDuration(45)).toBe('45s')
    expect(fmtDuration(60)).toBe('1:00')
    expect(fmtDuration(105)).toBe('1:45')
    expect(fmtDuration(605)).toBe('10:05')
    expect(fmtDuration(0)).toBe('0s')
    expect(fmtDuration(0, { off: 'Off' })).toBe('Off')
    expect(fmtRest(0)).toBe('Off')
    expect(fmtRest(undefined)).toBe('Off')
    expect(fmtRest(135)).toBe('2:15')
  })

  it('reads out a duration for a screen reader', () => {
    expect(durationText(90)).toBe('1 minute 30 seconds')
    expect(durationText(61)).toBe('1 minute 1 second')
    expect(durationText(120)).toBe('2 minutes')
    expect(durationText(45)).toBe('45 seconds')
    expect(durationText(0)).toBe('0 seconds')
    expect(durationText(0, { off: 'Off' })).toBe('Off')
  })
})
