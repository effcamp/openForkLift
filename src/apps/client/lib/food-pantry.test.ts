import { describe, expect, it } from 'vitest'
import { aFood } from '../test/utils/food-fixtures.ts'
import { enqueue, inPantryLike, partsOf, placeOf, withWaiting, writeOf, type PantryWrite } from './food-pantry.ts'
import type { PantryItem } from '@forklift/contract/food/types'

const oats = aFood(1, 'Rolled oats', { brand: 'Mill & Co', barcode: '2001234510028' })
const skyr = aFood(2, 'Skyr', { barcode: '2001234510011' })
const pie = aFood(3, 'Leftover pie')
const item = (
  id: string,
  food: PantryItem['food'],
  usedUpAt: string | null = null,
  barcode = food?.barcode ?? null
) => ({
  id,
  barcode,
  addedAt: '2026-12-01T10:00:00.000Z',
  usedUpAt,
  food
})
const names = (list: PantryItem[], ...w: PantryWrite[]) =>
  withWaiting(list, w).map(i => (i.usedUpAt ? '-' : '') + (i.food?.name ?? i.barcode))

describe('what waits, on top of the list', () => {
  const list = [item('a', oats), item('b', skyr, '2026-12-02T10:00:00.000Z')]
  it('something new is first, and is once', () => {
    expect(names(list, writeOf('put', { food: pie }, 'w'))).toEqual(['Leftover pie', 'Rolled oats', '-Skyr'])
    expect(names(list, writeOf('put', { food: oats }, 'w'))).toEqual(['Rolled oats', '-Skyr'])
    // by the 12 digits of the same code too
    expect(
      names([item('a', { ...oats, barcode: '0036000291452' })], writeOf('put', { barcode: '036000291452' }, 'w'))
    ).toEqual(['Rolled oats'])
  })
  it('a barcode shows as one until its food is known', () => {
    const rows = withWaiting(list, [{ ...writeOf('put', { barcode: '4006381333931' }, 'w'), waits: true }])
    expect(partsOf(rows).unknown).toMatchObject([{ barcode: '4006381333931', waiting: true }])
  })
  it('a food made for an unknown barcode takes its place', () => {
    const rows = withWaiting([item('a', null, null, skyr.barcode)], [writeOf('put', { food: skyr }, 'w')])
    expect(rows).toMatchObject([{ id: 'a', food: { name: 'Skyr' } }])
  })
  it('used up goes behind, bought again comes back, forgotten is gone', () => {
    expect(names(list, writeOf('take', { food: oats }, 'w'))).toEqual(['-Rolled oats', '-Skyr'])
    expect(names(list, writeOf('put', { food: skyr }, 'w'))).toEqual(['Skyr', 'Rolled oats'])
    expect(names(list, writeOf('forget', { barcode: skyr.barcode ?? '' }, 'w'))).toEqual(['Rolled oats'])
    expect(names(list, writeOf('take', { food: pie }, 'w'))).toEqual(['Rolled oats', '-Skyr'])
  })
  it('says where a product is', () => {
    expect(placeOf(list, { food: oats })).toBe('home')
    expect(placeOf(list, { barcode: skyr.barcode ?? '' })).toBe('usedUp')
    expect(placeOf(list, { food: pie })).toBeNull()
  })
})

it('one write waits per product, the last one', () => {
  const put = writeOf('put', { food: oats }, '1')
  const other = writeOf('put', { food: skyr }, '2')
  const gone = writeOf('forget', { food: oats }, '3')
  expect([put, other, gone].reduce(enqueue, [] as PantryWrite[]).map(w => w.id)).toEqual(['2', '3'])
})

it('search finds it by name and brand', () => {
  const { home } = partsOf(withWaiting([item('a', oats), item('b', skyr)], []))
  expect(inPantryLike(home, 'mill oat', new Map()).map(f => f.name)).toEqual(['Rolled oats'])
  expect(inPantryLike(home, '  ', new Map())).toEqual([])
})
