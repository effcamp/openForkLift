// @vitest-environment happy-dom
// Settings, Reminders, Supplements and meals (components/FoodReminderSettings.tsx).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_FOOD_REMINDERS } from '@forklift/core/food-reminders'
import { SETTINGS_KEY, useFoodReminders } from '../lib/food-reminders.ts'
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
beforeEach(() => {
  localStorage.removeItem(SETTINGS_KEY)
  useFoodReminders.setState(structuredClone(DEFAULT_FOOD_REMINDERS), true)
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
  it('a meal switched on shows its time, and both are kept on this phone', async () => {
    await render()
    await act(async () => sw('Dinner reminder')?.click())
    const time = host.querySelector<HTMLInputElement>('input[aria-label="Dinner reminder time"]')
    expect(time?.value).toBe('19:30')
    const kept = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as typeof DEFAULT_FOOD_REMINDERS
    expect(kept.meals.dinner).toEqual({ on: true, time: '19:30' })
    await act(async () => sw('Supplement reminders')?.click())
    expect(useFoodReminders.getState().supplements).toBe(false)
  })
})
