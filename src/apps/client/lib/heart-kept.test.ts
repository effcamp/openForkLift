// The phone's copy of the heart rate (#603): whose it is, what it was counted with, and that it goes at a sign-out.
import { beforeEach, expect, it, vi } from 'vitest'

const files = vi.hoisted(() => new Map<string, string>())
vi.mock('./mobile.ts', () => ({
  MOBILE: true,
  readJsonFile: async (n: string) => JSON.parse(files.get(n) ?? 'null') as unknown,
  saveJsonFile: async (n: string, v: unknown) => !!files.set(n, JSON.stringify(v))
}))
vi.mock('./save-file.ts', () => ({ dropFile: async (n: string) => void files.delete(n) }))
import {
  _rereadHeart,
  dropMonths,
  forgetHeart,
  keepAbout,
  keepBirthYear,
  keepGraph,
  keepLine,
  keepMonth,
  keepResting,
  keptAbout,
  keptBirthYear,
  keptGraph,
  keptLine,
  keptMonth,
  keptResting,
  loadHeart
} from './heart-kept.ts'

const FILE = 'forklift-heart.json'
const about = { first: '2026-05-18', last: '2026-06-10', resting: 58, lastUpload: 5 }
const LIMITS = [110, 130, 160]
const days = [
  { day: '2026-06-08', measured: 900, minutes: { lifting: [20, 12, 0], activity: [0, 0, 0], rest: [1, 0, 0] } }
] as never
const graph = { start: 0, end: 1, zones: [], minutes: [1], bpm: [60], spans: [], marks: [] } as never
const restart = async () => {
  _rereadHeart()
  await loadHeart()
}

beforeEach(async () => {
  files.clear()
  await restart()
})

it('is there after a restart, for the account it is of', async () => {
  keepAbout('ana', about)
  keepMonth('ana', LIMITS, '2026-06', days)
  keepBirthYear('ana', 1986)
  await restart()
  expect(keptAbout('ana')?.data).toEqual(about)
  expect(keptMonth('ana', LIMITS, '2026-06')?.data).toEqual(days)
  expect(keptBirthYear('ana')).toBe(1986)
  expect([keptAbout('bea'), keptBirthYear('bea')]).toEqual([undefined, null])
  keepAbout('bea', about)
  expect(files.get(FILE)).not.toContain('ana')
  expect(keptMonth('bea', LIMITS, '2026-06')).toBeUndefined()
})

it('a month counted with other limits is no copy, and a late one of them takes nothing else away', () => {
  keepMonth('ana', LIMITS, '2026-06', days)
  expect(keptMonth('ana', [111, 130, 160], '2026-06')).toBeUndefined()
  keepMonth('ana', [111, 130, 160], '2026-05', days)
  expect(keptMonth('ana', LIMITS, '2026-06')).toBeDefined()
  expect(keptMonth('ana', LIMITS, '2026-05')).toBeUndefined()
})

it('holds a year of months and a few days, and lets go of months that have more by now', () => {
  for (let m = 1; m <= 12; m++)
    for (const y of [2025, 2026]) keepMonth('ana', LIMITS, `${y}-${String(m).padStart(2, '0')}`, days)
  expect(keptMonth('ana', LIMITS, '2026-01')).toBeDefined()
  expect(keptMonth('ana', LIMITS, '2025-01')).toBeUndefined()
  dropMonths('ana', m => m >= '2026-11')
  expect(keptMonth('ana', LIMITS, '2026-12')).toBeUndefined()
  expect(keptMonth('ana', LIMITS, '2026-10')).toBeDefined()
  vi.useFakeTimers()
  for (let d = 1; d <= 9; d++) {
    vi.advanceTimersByTime(1000)
    keepGraph('ana', `2026-06-0${d}`, graph)
  }
  vi.useRealTimers()
  expect(keptGraph('ana', '2026-06-09')).toBeDefined()
  expect(keptGraph('ana', '2026-06-04')).toBeUndefined()
})

it('keeps the workouts looked at last, and reads a file from before there were any', async () => {
  const line = { app: 'x', step: 10_000, at: [1], bpm: [120], average: 120, highest: 121 }
  keepAbout('ana', about)
  expect(files.get(FILE)).not.toContain('lines')
  await restart()
  expect(keptAbout('ana')).toBeDefined()
  vi.useFakeTimers()
  for (let i = 1; i <= 22; i++) {
    vi.advanceTimersByTime(1000)
    keepLine('ana', `w${i}`, line)
  }
  vi.useRealTimers()
  await restart()
  expect(keptLine('ana', 'w22')?.data).toEqual(line)
  expect([keptLine('ana', 'w2'), keptLine('bea', 'w22')]).toEqual([undefined, undefined])
})

it('keeps the resting heart rate, and a broken one is not read', async () => {
  const resting = { apps: ['x'], day: ['2026-06-08'], bpm: [58], app: [0] }
  keepResting('ana', resting)
  await restart()
  expect([keptResting('ana')?.data, keptResting('bea')]).toEqual([resting, undefined])
  keepResting('ana', { ...resting, bpm: null } as never)
  await restart()
  expect(keptResting('ana')).toBeUndefined()
})

it('goes with the account, also when it is still being read, and a broken one is none', async () => {
  keepAbout('ana', about)
  forgetHeart()
  expect([files.size, keptAbout('ana')]).toEqual([0, undefined])
  keepAbout('ana', about)
  _rereadHeart()
  const reading = loadHeart()
  forgetHeart()
  await reading
  expect([files.size, keptAbout('ana')]).toEqual([0, undefined])
  files.set(FILE, '{"user":"ana","months":{"2026-06":{"at":1,"data":"x"}},"days":{}}')
  await restart()
  expect(keptMonth('ana', LIMITS, '2026-06')).toBeUndefined()
})
