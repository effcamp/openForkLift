// @vitest-environment happy-dom
// Settings, Reminders, Supplements and meals (components/FoodReminderSettings.tsx).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_FOOD_REMINDERS } from '@forklift/core/food-reminders'
import { useStore } from '../store/useStore.ts'
import FoodReminderSettings from './FoodReminderSettings.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement, root: Root
const render = async () => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<FoodReminderSettings />))
  return host
}
const sw = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
const original = useStore.getState().S
beforeEach(() => {
  const { foodReminders: _, ...S } = original
  useStore.setState({ S })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('food reminder settings', () => {
  it('has supplement reminders on and the meals off, and says where notifications work', async () => {
    await render()
    expect(host.textContent).toMatch(/Supplements and meals/)
    expect(sw('Supplement reminders')?.getAttribute('aria-checked')).toBe('true')
    for (const m of ['Breakfast', 'Lunch', 'Dinner'])
      expect(sw(`${m} reminder`)?.getAttribute('aria-checked')).toBe('false')
    // the web and the tests have no phone notifications
    expect(host.textContent).toMatch(/Only in the Android app/)
    expect(host.querySelector('input[type="time"]')).toBeNull()
  })
  it('a meal switched on shows its time, and both are kept in the profile', async () => {
    await render()
    await act(async () => sw('Dinner reminder')?.click())
    const time = host.querySelector<HTMLInputElement>('input[aria-label="Dinner reminder time"]')
    expect(time?.value).toBe('19:30')
    const kept = () => useStore.getState().S.foodReminders
    expect(kept()?.meals?.dinner).toEqual({ on: true, time: '19:30' })
    await act(async () => sw('Supplement reminders')?.click())
    expect(kept()?.supplements).toBe(false)
    expect(sw('Supplement reminders')?.getAttribute('aria-checked')).toBe('false')
  })
  it('settings that arrive from another device show at once', async () => {
    await render()
    await act(async () =>
      useStore.setState(s => ({
        S: { ...s.S, foodReminders: { ...DEFAULT_FOOD_REMINDERS, meals: { lunch: { on: true, time: '12:15' } } } }
      }))
    )
    expect(sw('Lunch reminder')?.getAttribute('aria-checked')).toBe('true')
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Lunch reminder time"]')?.value).toBe('12:15')
  })
})
