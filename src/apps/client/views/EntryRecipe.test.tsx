// @vitest-environment happy-dom
// What went into one logged recipe: the amount changed there is sent for that entry alone, or for
// the recipe first when asked; an entry made its own way opens as it was made.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeServer } from '../test/utils/food-server.ts'
import { _forgetDays } from '../lib/food-days.ts'
import { queryClient } from '../lib/query.ts'
import EntryRecipe from './EntryRecipe.tsx'

const POTATO = '11111111-1111-4111-8111-111111111111'
const D = '2026-12-14'
const potatoes = (amount: number) => ({
  id: 'i1',
  foodId: POTATO,
  amount,
  unit: 'serving:p',
  name: 'Potato',
  brand: null,
  snapshot: {
    source: 'usda',
    basisUnit: 'g',
    nutrients: { energy: 80 },
    servings: [{ id: 'p', label: '1 potato', quantity: 200, unit: 'g' }]
  }
})
const recipe = {
  id: 'r1',
  name: 'Mashed potatoes',
  servings: 4,
  cookedWeightG: null,
  notes: 'With butter',
  ingredients: [potatoes(4)],
  nutrition: { total: {}, perServing: {}, flags: {}, missing: {}, rawWeightG: 800, weightG: 800 }
}
const serve = (made?: object) =>
  fakeServer({
    'food.diary.day': () => ({
      date: D,
      meals: [
        {
          id: 'dinner',
          name: 'Dinner',
          subtotal: { totals: {} },
          entries: [
            {
              id: 'e1',
              date: D,
              mealSlot: 'dinner',
              recipeId: 'r1',
              name: recipe.name,
              snapshot: { made },
              nutrients: {}
            }
          ]
        }
      ],
      drinks: { entries: [], ml: 0 },
      totals: {}
    }),
    'food.recipes.get': () => ({ recipe }),
    'food.recipes.update': () => ({ recipe }),
    'food.diary.update': () => ({ entry: { id: 'e1', date: D } })
  })

let host: HTMLElement
let root: Root
const until = (check: () => void) =>
  vi.waitFor(async () => {
    await act(async () => new Promise(r => setTimeout(r, 10)))
    check()
  })
const amount = () => host.querySelector<HTMLInputElement>('[aria-label="Amount of Potato"]')
const tap = (name: string) =>
  act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === name)?.click())
async function open() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/food/entry/e1?date=${D}`]}>
          <Routes>
            <Route path="/food/entry/:id" element={<EntryRecipe />} />
            <Route path="/food" element={<p>The day</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
  await until(() => expect(amount()).toBeTruthy())
}
async function type(v: string) {
  await act(async () => {
    const el = amount()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v)
    el?.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  queryClient.clear()
  localStorage.clear()
  _forgetDays()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const three = { servings: 4, cookedWeightG: null, ingredients: [{ foodId: POTATO, amount: 3, unit: 'serving:p' }] }

it('changes three potatoes for this meal only, and leaves the recipe', async () => {
  const s = serve()
  await open()
  expect(amount()?.value).toBe('4')
  await type('3')
  await tap('Save for this meal only')
  await until(() => expect(host.textContent).toBe('The day'))
  expect(s.calls.find(c => c.path === 'food.diary.update')?.input).toEqual({ id: 'e1', recipe: three })
  expect(s.calls.some(c => c.path === 'food.recipes.update')).toBe(false)
})

it('changes the recipe too when asked, with its name and notes', async () => {
  const s = serve()
  await open()
  await type('3')
  await tap('Save and change the recipe too')
  await until(() => expect(host.textContent).toBe('The day'))
  const writes = s.calls.filter(c => c.path.endsWith('.update'))
  expect(writes).toEqual([
    { path: 'food.recipes.update', input: { id: 'r1', name: 'Mashed potatoes', notes: 'With butter', ...three } },
    { path: 'food.diary.update', input: { id: 'e1', recipe: three } }
  ])
})

it('opens an entry made its own way as it was made', async () => {
  serve({ servings: 4, cookedWeightG: null, ingredients: [potatoes(3)] })
  await open()
  expect(amount()?.value).toBe('3')
})
