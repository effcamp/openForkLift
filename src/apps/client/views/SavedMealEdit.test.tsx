// @vitest-environment happy-dom
// A saved meal changed: what stays is sent by its place in the meal, with the amount set here, and
// a food taken out is left out.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeServer } from '../test/utils/food-server.ts'
import { queryClient } from '../lib/query.ts'
import SavedMealEdit from './SavedMealEdit.tsx'

const item = (name: string, amount: number) => ({
  name,
  foodId: name,
  recipeId: null,
  amount,
  unit: 'g',
  snapshot: { source: 'usda', basisUnit: 'g', nutrients: { energy: 100 }, servings: [] }
})
const meal = {
  id: 'm1',
  name: 'Usual breakfast',
  items: [item('Oats', 60), item('Banana', 120), item('Milk', 200)],
  totals: { totals: { energy: 380 }, flags: {}, missing: {}, count: 3 }
}

let s: ReturnType<typeof fakeServer>
let host: HTMLElement
let root: Root
const until = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => new Promise(r => setTimeout(r, 10)))
    check()
  })
const field = (name: string) => host.querySelector<HTMLInputElement>(`[aria-label="Amount of ${name}"]`)
const tap = (name: string) =>
  act(async () =>
    [...host.querySelectorAll('button')]
      .find(b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name)
      ?.click()
  )

beforeEach(async () => {
  queryClient.clear()
  localStorage.clear()
  s = fakeServer({
    'food.savedMeals.list': () => ({ items: [meal] }),
    'food.savedMeals.update': () => ({ meal })
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/food/meals/m1?view=meals']}>
          <Routes>
            <Route path="/food/meals/:id" element={<SavedMealEdit />} />
            <Route path="/food/add" element={<p>The list</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('sends what stays by its place, with its new amount', async () => {
  await until(() => expect(field('Oats')?.value).toBe('60'))
  await tap('Remove Banana')
  await act(async () => {
    const el = field('Milk')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, '250')
    el?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await tap('Save')
  await until(() => expect(host.textContent).toBe('The list'))
  expect(s.calls.find(c => c.path === 'food.savedMeals.update')?.input).toEqual({
    id: 'm1',
    name: 'Usual breakfast',
    items: [
      { at: 0, amount: 60, unit: 'g' },
      { at: 2, amount: 250, unit: 'g' }
    ]
  })
})
