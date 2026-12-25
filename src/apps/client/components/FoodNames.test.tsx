// @vitest-environment happy-dom
// "You call it chickpeas": typed on the food's page, and then why that food comes up in the picker, with its real
// name still there to read. Where else it is shown: views/FoodOwnNames.test.tsx.
import { beforeEach, describe, expect, it } from 'vitest'
import type { Food, FoodNames } from '@forklift/contract/food/types'
import { foodPickerSheet } from '../sheets/FoodPickerSheet.tsx'
import { aFood } from '../test/utils/food-fixtures.ts'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { queryClient, trpc } from '../lib/query.ts'
import { useNamesWaiting } from '../store/useFoodNames.ts'
import FoodDetails from '../views/FoodDetails.tsx'

const can = aFood(1, 'Pois chiches', { source: 'off', brand: 'Exemple' })
const seeds = aFood(2, 'Chickpeas, raw')
const named = (f: Food, ...names: string[]): FoodNames => ({ foodId: f.id, names, name: f.name, brand: f.brand })
let kept: FoodNames[]
/** what the list waits for before it answers */
let held: Promise<void>
let s: ReturnType<typeof serveFood>
const screen = foodScreen()

beforeEach(() => {
  kept = []
  held = Promise.resolve()
  s = serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.foods.get': () => ({ food: can }),
    'food.foods.details': () => ({ note: null, pictures: [] }),
    'food.foods.recent': () => ({ items: [can] }),
    'food.foods.search': ({ page }: { page: number }) => ({ items: [seeds], page, hasMore: false }),
    'food.pantry.list': () => ({ items: [] }),
    'food.volumeWeights.list': () => ({ items: [] }),
    'food.foodNames.list': () => held.then(() => ({ items: kept })),
    'food.foodNames.set': ({ foodId, names }: { foodId: string; names: string[] }) => {
      kept = [...kept.filter(k => k.foodId !== foodId), ...(names.length ? [named(can, ...names)] : [])]
      return { names }
    }
  })
})
const open = () => screen.open(`/food/details/${can.id}`, { '/food/details/:id': <FoodDetails /> })

describe('the field on the food’s page', () => {
  it('saves the names, and says which other food is called so', async () => {
    kept = [named(seeds, 'chickpeas')]
    await open()
    await screen.get('You call it')
    expect(screen.has('Save names')).toBe(false)
    await screen.type('You call it', 'Chickpeas, my can')
    expect(screen.page()).toContain('You call Chickpeas, raw “chickpeas” too.')
    await screen.tap('Save names')
    await screen.until(() =>
      expect(s.sent('food.foodNames.set')).toEqual([{ foodId: can.id, names: ['Chickpeas', 'my can'] }])
    )
    expect(await screen.value('You call it')).toBe('Chickpeas, my can')
    await screen.type('You call it', '')
    await screen.tap('Save names')
    await screen.until(() => expect(kept).toEqual([named(seeds, 'chickpeas')]))
  })

  it('keeps a name that came while it was typed, and shows one the assistant added since', async () => {
    kept = [named(can, 'chickpeas')]
    await open()
    expect(await screen.value('You call it')).toBe('chickpeas')
    await screen.type('You call it', 'my can')
    kept = [named(can, 'chickpeas', 'garbanzos')]
    await queryClient.invalidateQueries(trpc.food.foodNames.pathFilter())
    await screen.tap('Save names')
    await screen.until(() =>
      expect(s.sent('food.foodNames.set')).toEqual([{ foodId: can.id, names: ['my can', 'garbanzos'] }])
    )
  })

  it('asks again as it opens: an assistant may have added a name', async () => {
    // read a moment ago: anywhere else that would do
    queryClient.setQueryData(trpc.food.foodNames.list.queryKey(), { items: [named(can, 'chickpeas')] })
    kept = [named(can, 'chickpeas', 'garbanzos')]
    await open()
    await screen.until(async () => expect(await screen.value('You call it')).toBe('chickpeas, garbanzos'))
  })

  it('keeps such a name also when the save was faster than the answer', async () => {
    queryClient.setQueryData(trpc.food.foodNames.list.queryKey(), { items: [named(can, 'chickpeas')] })
    kept = [named(can, 'chickpeas', 'garbanzos')]
    let answer = () => {}
    held = new Promise<void>(r => (answer = r))
    await open()
    await screen.type('You call it', 'my can')
    await screen.tap('Save names')
    expect(await screen.value('You call it')).toBe('my can')
    expect(s.sent('food.foodNames.set')).toEqual([])
    answer()
    await screen.until(() => expect(kept).toEqual([named(can, 'my can', 'garbanzos')]))
    await screen.until(async () => expect(await screen.value('You call it')).toBe('my can, garbanzos'))
  })

  it('does not take a name that is too long', async () => {
    await open()
    await screen.type('You call it', 'x'.repeat(61))
    expect(screen.page()).toContain('A name can have up to 60 letters.')
    expect((await screen.get('Save names')).hasAttribute('disabled')).toBe(true)
  })

  it('waits on this phone without a connection', async () => {
    await open()
    await screen.get('You call it')
    s.fail('food.foodNames.set', 503)
    await screen.type('You call it', 'chickpeas')
    await screen.tap('Save names')
    await screen.until(() => expect(useNamesWaiting.getState().waiting).toHaveLength(1))
    expect(await screen.value('You call it')).toBe('chickpeas')
  })

  it('is not there where the server keeps no names', async () => {
    s.fail('food.foodNames.list', 404)
    await open()
    await screen.get('Note')
    expect(screen.has('You call it')).toBe(false)
  })
})

it('the picker puts it first, and says why it is there', async () => {
  kept = [named(can, 'chickpeas')]
  await screen.open('/', {
    '/': (
      <button type="button" onClick={() => foodPickerSheet(() => {})}>
        Pick
      </button>
    )
  })
  await screen.tap('Pick')
  await screen.get(/^chickpeasPois chiches/)
  await screen.type('Search foods', 'chickpea')
  await screen.get(/^Chickpeas, raw/)
  const page = document.querySelector('#modal-root')?.textContent ?? ''
  // shown by the name that was typed, so there is nothing more to say about it
  expect(page).toContain('chickpeasPois chiches · Exemple')
  expect(page.indexOf('Pois chiches')).toBeLessThan(page.indexOf('Chickpeas, raw'))
})
