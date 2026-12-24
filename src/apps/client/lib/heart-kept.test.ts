// @vitest-environment happy-dom
// The phone's copy of the heart rate (#603): whose it is, what it was counted with, and that it goes at a sign-out.
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('./mobile.ts', () => ({ MOBILE: true }))
import {
  _rereadHeart,
  forgetHeart,
  keepAbout,
  keepGraph,
  keepMonth,
  keptAbout,
  keptGraph,
  keptMonth
} from './heart-kept.ts'

const KEY = 'forklift_heart'
const about = { first: '2026-05-18', last: '2026-06-10', resting: 58, lastUpload: 5 }
const LIMITS = [110, 130, 160]
const days = [
  { day: '2026-06-08', measured: 900, minutes: { lifting: [20, 12, 0], activity: [0, 0, 0], rest: [1, 0, 0] } }
] as never
const graph = { start: 0, end: 1, zones: [], minutes: [1], bpm: [60], spans: [], marks: [] } as never

beforeEach(() => {
  localStorage.clear()
  _rereadHeart()
})

it('is there after a restart, for the account it is of', () => {
  keepAbout('ana', about)
  keepMonth('ana', LIMITS, '2026-06', days)
  _rereadHeart()
  expect(keptAbout('ana')?.data).toEqual(about)
  expect(keptMonth('ana', LIMITS, '2026-06')?.data).toEqual(days)
  expect(keptAbout('bea')).toBeUndefined()
  keepAbout('bea', about)
  expect(localStorage.getItem(KEY)).not.toContain('ana')
  expect(keptMonth('bea', LIMITS, '2026-06')).toBeUndefined()
})

it('a month counted with other limits is no copy, and goes', () => {
  keepMonth('ana', LIMITS, '2026-06', days)
  expect(keptMonth('ana', [111, 130, 160], '2026-06')).toBeUndefined()
  keepMonth('ana', [111, 130, 160], '2026-05', days)
  expect(keptMonth('ana', LIMITS, '2026-06')).toBeUndefined()
  expect(keptMonth('ana', [111, 130, 160], '2026-06')).toBeUndefined()
})

it('holds a year of months and a few days', () => {
  for (let m = 1; m <= 12; m++)
    for (const y of [2025, 2026]) keepMonth('ana', LIMITS, `${y}-${String(m).padStart(2, '0')}`, days)
  expect(keptMonth('ana', LIMITS, '2026-01')).toBeDefined()
  expect(keptMonth('ana', LIMITS, '2025-01')).toBeUndefined()
  vi.useFakeTimers()
  for (let d = 1; d <= 9; d++) {
    vi.advanceTimersByTime(1000)
    keepGraph('ana', `2026-06-0${d}`, graph)
  }
  vi.useRealTimers()
  expect(keptGraph('ana', '2026-06-09')).toBeDefined()
  expect(keptGraph('ana', '2026-06-04')).toBeUndefined()
})

it('goes with the account, and a broken one is none', () => {
  keepAbout('ana', about)
  forgetHeart()
  expect(localStorage.getItem(KEY)).toBeNull()
  expect(keptAbout('ana')).toBeUndefined()
  localStorage.setItem(KEY, '{"user":"ana","months":{"2026-06":{"at":1,"data":"x"}},"days":{}}')
  _rereadHeart()
  expect(keptAbout('ana')).toBeUndefined()
  expect(keptMonth('ana', LIMITS, '2026-06')).toBeUndefined()
})
