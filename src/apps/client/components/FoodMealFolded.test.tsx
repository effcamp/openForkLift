// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import FoodMealFolded from './FoodMealFolded.tsx'
import { PENDING } from '../lib/food-outbox.ts'
import type { DiaryEntry, DiaryMeal } from '@forklift/contract/food/types'

const meal = (ids: string[], subtotal: Partial<DiaryMeal['subtotal']>): DiaryMeal => ({
  id: 'breakfast',
  name: 'Breakfast',
  entries: ids.map(id => ({ id, name: 'Oats' }) as DiaryEntry),
  subtotal: { totals: {}, flags: {}, missing: {}, count: ids.length, ...subtotal }
})

function show(m: DiaryMeal, open = () => {}) {
  const host = document.createElement('div')
  act(() => createRoot(host).render(<FoodMealFolded meal={m} open={open} />))
  return host
}

describe('a folded meal', () => {
  it('counts the foods and adds up the macros and the energy, and opens on a tap', () => {
    const open = vi.fn<() => void>()
    const host = show(
      meal(['a', 'b'], {
        totals: { energy: 412.4, protein: 21, carbohydrate: 50.2 },
        flags: { protein: 'partial' }
      }),
      open
    )
    expect(host.querySelector('.lrow-t')?.textContent).toBe('Breakfast 2 foods')
    expect(host.querySelector('.lrow-s')?.textContent).toBe('Protein ≥ 21 gCarbs 50 gFat – g')
    expect(host.querySelector('.lrow-v')?.textContent).toBe('412 kcal')
    act(() => host.querySelector('button')?.click())
    expect(open).toHaveBeenCalledOnce()
  })
  it('says when a food still waiting to be sent is not counted', () => {
    expect(show(meal([PENDING + 'x'], {})).textContent).toContain('not counted yet')
  })
})
