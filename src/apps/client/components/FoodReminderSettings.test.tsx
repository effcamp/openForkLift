// @vitest-environment happy-dom
// The settings of the supplement and meal reminders: Settings, Reminders (FoodReminderSettings.tsx) and
// Settings, Food (MealReminderSettings.tsx).
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_FOOD_REMINDERS } from '@forklift/core/food-reminders'
import { queryClient, trpc } from '../lib/query.ts'
import { useStore } from '../store/useStore.ts'
import FoodReminderSettings from './FoodReminderSettings.tsx'
import MealReminderSettings from './MealReminderSettings.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const SLOTS = [
  { id: 'breakfast', name: 'Breakfast' },
  { id: 'lunch', name: 'Big BBQ' },
  { id: 'snacks', name: 'Snacks' },
  { id: 'dinner', name: 'Dinner' }
]
let host: HTMLDivElement, root: Root
const Where = () => <p data-at={useLocation().pathname} />
const render = async (screen: ReactElement) => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          {screen}
          <Where />
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
}
const sw = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
const time = (meal: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${meal} reminder time"]`)
const kept = () => useStore.getState().S.foodReminders
const original = useStore.getState().S
beforeEach(() => {
  const { foodReminders: _, ...S } = original
  useStore.setState({ S })
  queryClient.setQueryData(trpc.food.me.get.queryKey(), {
    user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: { mealSlots: SLOTS } }
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  queryClient.clear()
})

describe('Settings, Reminders', () => {
  it('has supplement reminders on, says where notifications work, and leads to the meals', async () => {
    await render(<FoodReminderSettings />)
    expect(sw('Supplement reminders')?.getAttribute('aria-checked')).toBe('true')
    // the web and the tests have no phone notifications
    expect(host.textContent).toMatch(/Only in the Android app/)
    expect(host.textContent).toMatch(/Meal remindersOff/)
    await act(async () => sw('Supplement reminders')?.click())
    expect(kept()?.supplements).toBe(false)
    const row = [...host.querySelectorAll('button')].find(b => /Meal reminders/.test(b.textContent ?? ''))
    await act(async () => row?.click())
    expect(host.querySelector('[data-at]')?.getAttribute('data-at')).toBe('/settings/food')
  })
  it('says which meals ring and when, by the names they have, also when that arrives from another device', async () => {
    await render(<FoodReminderSettings />)
    await act(async () =>
      useStore.setState(s => ({
        S: {
          ...s.S,
          foodReminders: { meals: { lunch: { on: true, time: '12:15' }, dinner: { on: true, time: '19:30' } } }
        }
      }))
    )
    expect(host.textContent).toContain('Big BBQ 12:15\u00a0PM · Dinner 7:30\u00a0PM')
  })
})

describe('Settings, Food', () => {
  it('has each meal with its time, also while it is off, by the names they have', async () => {
    await render(<MealReminderSettings slots={SLOTS} />)
    expect([...host.querySelectorAll('input')].map(i => i.value)).toEqual(['08:30', '13:00', '19:30'])
    expect(sw('Big BBQ reminder')?.getAttribute('aria-checked')).toBe('false')
    expect(time('Big BBQ')?.className).toContain('is-off')
    await act(async () => sw('Big BBQ reminder')?.click())
    expect(time('Big BBQ')?.className).not.toContain('is-off')
    expect(kept()?.meals?.lunch).toEqual({ on: true, time: '13:00' })
    expect(kept()?.supplements).toBe(DEFAULT_FOOD_REMINDERS.supplements)
  })
  it('a new time is kept, on or off', async () => {
    await render(<MealReminderSettings slots={SLOTS} />)
    const field = time('Dinner')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, '18:15')
      field?.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(kept()?.meals?.dinner).toEqual({ on: false, time: '18:15' })
  })
  it('leaves out a meal the diary does not have', async () => {
    await render(<MealReminderSettings slots={SLOTS.filter(m => m.id === 'dinner')} />)
    expect(host.querySelectorAll('input')).toHaveLength(1)
    await act(async () => root.render(<MealReminderSettings slots={[{ id: 'snacks', name: 'Snacks' }]} />))
    expect(host.textContent).toBe('')
  })
})
