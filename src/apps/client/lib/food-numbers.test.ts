import { describe, expect, it } from 'vitest'
import {
  avgKnown,
  barMax,
  canFindSources,
  groupReport,
  pctOf,
  per100kcal,
  reportRange,
  roundAmount,
  withOwnReference
} from './food-numbers.ts'
import type { NutrientReportItem } from '@forklift/contract/food/types'

const item = (code: string, p: Partial<NutrientReportItem> = {}): NutrientReportItem => ({
  code,
  unit: 'mg',
  avg: 10,
  avgFood: 10,
  avgSupp: 0,
  reference: 18,
  standard: 18,
  own: false,
  ul: null,
  limit: false,
  pct: 56,
  coverage: 1,
  status: 'low',
  sources: [],
  ...p
})

describe('the vitamins and minerals report', () => {
  it('groups what needs a look first and leaves out empty groups', () => {
    const g = groupReport([
      item('zinc', { status: 'good' }),
      item('iron'),
      item('sodium', { status: 'high', limit: true }),
      item('iodine', { status: 'unknown' })
    ])
    expect(g.map(x => x.status)).toEqual(['low', 'high', 'good', 'unknown'])
    expect(g[0]!.items.map(i => i.code)).toEqual(['iron'])
  })
  it('averages up to yesterday, since today is not over', () => {
    expect(reportRange('2026-12-14', 7)).toEqual({ from: '2026-12-07', to: '2026-12-13' })
    expect(reportRange('2026-03-01', 30)).toEqual({ from: '2026-01-30', to: '2026-02-28' })
  })
  it('lets a covered bar run past the reference and keeps the unknown unknown', () => {
    expect(barMax(item('c', { status: 'good', avg: 140, reference: 90 }))).toBe(140)
    expect(barMax(item('c', { status: 'close', avg: 80, reference: 90 }))).toBe(90)
    expect(avgKnown(item('d', { status: 'unknown', coverage: 0 }))).toBe(false)
    expect(avgKnown(item('d', { status: 'unknown', coverage: 0, avgSupp: 10 }))).toBe(true)
    expect(avgKnown(item('d', { status: 'unknown', coverage: 0.3 }))).toBe(true)
  })
  it('offers good sources only for what could use more', () => {
    expect(canFindSources(item('iron'))).toBe(true)
    expect(canFindSources(item('iodine', { status: 'unknown' }))).toBe(true)
    expect(canFindSources(item('zinc', { status: 'good' }))).toBe(false)
    expect(canFindSources(item('sodium', { status: 'unknown', limit: true }))).toBe(false)
  })
  it('rounds and compares like the report', () => {
    expect(roundAmount(2.44)).toBe(2.4)
    expect(roundAmount(12.6)).toBe(13)
    expect(pctOf(9, 18)).toBe(50)
    expect(pctOf(9, 0)).toBe(0)
    expect(per100kcal(3, 150)).toBe(2)
    expect(per100kcal(3, 0)).toBe(3)
  })
  it('sets and takes back your own reference', () => {
    expect(withOwnReference(undefined, 'iron', 8)).toEqual({ iron: 8 })
    const refs = { iron: 8, zinc: 12 }
    expect(withOwnReference(refs, 'iron', null)).toEqual({ zinc: 12 })
    expect(withOwnReference(refs, 'zinc', 0)).toEqual({ iron: 8 })
    expect(refs).toEqual({ iron: 8, zinc: 12 })
  })
})
