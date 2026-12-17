import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, setFoodPrefs } from '@forklift/core/food-prefs'
import type { FoodWeight, FoodWeightDay, PairWeek, Verdict } from '@forklift/contract/food/types'
import { answerOf, changeText, fatText, leftOut, leftOutText, weekNote } from './food-weight.ts'

const none: FoodWeight = {
  today: '2026-12-17',
  ready: false,
  burn: 2400,
  trendKg: 80,
  missing: { completeDays: 4, weighIns: 0, days: 9 },
  first: '2026-12-10',
  days: [],
  weeks: [],
  verdict: null,
  wait: null,
  fat: null
}
const ready: FoodWeight = { ...none, ready: true, missing: null, wait: { reason: 'early', weeks: 5 } }
const verdict: Verdict = {
  kind: 'agree',
  from: '2026-11-16',
  to: '2026-12-13',
  weeks: 4,
  eaten: 2100,
  burn: 2400,
  expectedKg: -0.27,
  changeKg: -0.31,
  gapKcal: -40
}
const week: PairWeek = {
  from: '2026-12-07',
  to: '2026-12-13',
  done: true,
  fullDays: 6,
  weighIns: 5,
  eaten: 2100,
  estimated: 0,
  burn: 2400,
  expectedKg: -0.27,
  changeKg: -0.3,
  trendKg: 80,
  fatPct: 22,
  counts: true,
  settling: false
}
beforeEach(() => setFoodPrefs(DEFAULT_PREFS))

describe('answerOf', () => {
  it('says what is missing, then when it can compare, then whether they match', () => {
    expect(answerOf(none, 'kg')).toMatchObject({
      title: 'Not enough data yet',
      text: expect.stringContaining('about 9 more days') as string
    })
    expect(answerOf({ ...none, missing: { completeDays: 7, weighIns: 3 } }, 'kg').text).not.toContain('{0}')
    expect(answerOf(ready, 'kg').title).toBe('You burn about 2,400 kcal a day')
    expect(answerOf(ready, 'kg').text).toContain('in about 5 weeks')
    expect(answerOf({ ...ready, wait: { reason: 'gaps', weeks: null } }, 'kg').text).toMatch(/^Too few .* scale\.$/)
    expect(answerOf({ ...ready, wait: { reason: 'settling', weeks: 1 } }, 'kg').text).toContain('in about 1 week.')
    expect(answerOf({ ...ready, verdict }, 'kg').text).toContain('by −0.3 kg a week, and it changed by −0.3 kg.')
  })

  it('follows the units', () => {
    setFoodPrefs({ ...DEFAULT_PREFS, energyUnit: 'kj' })
    const { text } = answerOf({ ...ready, verdict }, 'lb')
    expect(text).toContain('8,786 kJ')
    expect(text).toContain('−0.6 lb a week')
  })

  it('names the likely side of a mismatch', () => {
    const apart = (gapKcal: number) =>
      answerOf({ ...ready, verdict: { ...verdict, kind: 'apart', gapKcal } }, 'kg').text
    expect(apart(350)).toContain('350 kcal a day more than you logged')
    expect(apart(-350)).toContain('350 kcal a day less than you logged')
  })
})

it('writes a change with its sign', () => {
  expect([0.31, -1.2, 0.01].map(v => changeText(v, 'kg'))).toEqual(['+0.3 kg', '−1.2 kg', '0 kg'])
})

it('says where body fat is going', () => {
  const fat = {
    direction: 'down' as const,
    nowPct: 22.4,
    changePct: -0.8,
    fatKg: 18,
    leanKg: 62,
    fatChangeKg: -1,
    leanChangeKg: 0
  }
  expect(fatText({ ...ready, fat })).toBe('Body fat is going down: 0.8 points in four weeks, to about 22.4 %.')
  expect(fatText({ ...ready, fat: { ...fat, direction: 'steady' } })).toContain('steady at about 22.4 %')
  expect(fatText(ready)).toBeNull()
})

it('says why a week is not compared', () => {
  expect(weekNote(week)).toBeNull()
  expect(weekNote({ ...week, done: false })).toBe('Still running')
  expect(weekNote({ ...week, counts: false, fullDays: 3 })).toContain('3 full days, 5 weigh-ins')
  expect(weekNote({ ...week, settling: true })).toContain('water')
  expect(weekNote({ ...week, expectedKg: null })).toContain('not known yet')
})

it('lists the days left out, newest first, and why', () => {
  const day = (date: string, o: Partial<FoodWeightDay>): FoodWeightDay => ({
    date,
    weightKg: null,
    fatPct: null,
    trendKg: 80,
    fatTrendPct: null,
    kcal: 1500,
    full: false,
    open: [],
    burn: null,
    ...o
  })
  const days = [
    day('2026-12-01', { open: ['Lunch', 'Dinner'] }),
    day('2026-12-02', { full: true }),
    day('2026-12-03', { kcal: null }),
    day('2026-12-04', {})
  ]
  expect(leftOut(days).map(d => d.date)).toEqual(['2026-12-04', '2026-12-01'])
  expect(leftOut(days).map(leftOutText)).toEqual([
    expect.stringContaining('Very little logged'),
    'Nothing in Lunch, Dinner'
  ])
})
