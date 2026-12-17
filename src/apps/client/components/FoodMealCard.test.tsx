// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import FoodMealCard from './FoodMealCard.tsx'
import { PENDING } from '../lib/food-outbox.ts'
import type { DiaryEntry, DiaryMeal } from '@forklift/contract/food/types'

const meal = (ids: string[], subtotal: Partial<DiaryMeal['subtotal']>): DiaryMeal => ({
  id: 'breakfast',
  name: 'Breakfast',
  entries: ids.map(id => ({ id, name: 'Oats' }) as DiaryEntry),
  subtotal: { totals: {}, flags: {}, missing: {}, count: ids.length, ...subtotal }
})

function show(m: DiaryMeal, p: { open?: boolean; planned?: number; toggle?: () => void; info?: () => void } = {}) {
  const host = document.createElement('div')
  const on = { open: false, toggle: () => {}, info: () => {}, ...p }
  act(() =>
    createRoot(host).render(
      <FoodMealCard name={m.name} entries={m.entries} subtotal={m.subtotal} {...on}>
        <p>the foods</p>
      </FoodMealCard>
    )
  )
  return host
}

describe('a meal of the diary', () => {
  it('counts the foods and adds up the macros and the energy, and opens on a tap', () => {
    const toggle = vi.fn<() => void>()
    const host = show(
      meal(['a', 'b'], {
        totals: { energy: 412.4, protein: 21, carbohydrate: 50.2 },
        flags: { protein: 'partial' }
      }),
      { toggle }
    )
    expect(host.querySelector('.lrow-t')?.textContent).toBe('Breakfast 2 foods')
    expect(host.querySelector('.lrow-s')?.textContent).toBe('Protein ≥ 21 gCarbs 50 gFat – g')
    expect(host.querySelector('.lrow-v')?.textContent).toBe('412 kcal')
    act(() => host.querySelector('button')?.click())
    expect(toggle).toHaveBeenCalledOnce()
    expect(host.textContent).not.toContain('the foods')
  })
  it('says when a food still waiting to be sent is not counted', () => {
    expect(show(meal([PENDING + 'x'], {})).textContent).toContain('not counted yet')
  })
  it('shows its foods when open, where the name and the arrow do different things', () => {
    const toggle = vi.fn<() => void>()
    const info = vi.fn<() => void>()
    const host = show(meal(['a'], { totals: { energy: 100 } }), { open: true, toggle, info })
    expect(host.textContent).toContain('the foods')
    act(() => host.querySelector<HTMLElement>('.food-meal-n')?.click())
    expect(info).toHaveBeenCalledOnce()
    expect(toggle).not.toHaveBeenCalled()
    act(() => host.querySelector<HTMLElement>('[aria-label="Collapse Breakfast"]')?.click())
    expect(toggle).toHaveBeenCalledOnce()
  })
  it('says what an empty meal has waiting', () => {
    expect(show(meal([], {})).textContent).toBe('Breakfast Nothing logged yet')
    expect(show(meal([], {}), { planned: 1 }).textContent).toContain('1 planned')
  })
})
