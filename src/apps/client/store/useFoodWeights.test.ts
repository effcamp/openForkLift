// @vitest-environment happy-dom
// "1/2 cup is 87 g", said over a server that comes and goes: it counts on this phone at once, and reaches
// the server before what is measured by it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiaryEntry, FoodVolumeWeight, NewEntry } from '@forklift/contract/food/types'
import { aFood, anEntry, id } from '../test/utils/food-fixtures.ts'
import { fakeServer, Refuse } from '../test/utils/food-server.ts'
import { nutrientsFor } from '../lib/food-amount.ts'
import { addServing, createRecipe } from '../lib/food-queries.ts'
import { loadWeightWrites } from '../lib/food-weights.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { diary, flushOutbox, useFood } from './useFood.ts'
import { basisNow, flushWeights, sayWeight, useWeightsWaiting, weightsMoved, weightsNow } from './useFoodWeights.ts'

const beans = aFood(1, 'Beans')
const egg = aFood(2, 'Egg')
const half = { amount: 0.5, unit: 'cup', grams: 87 } as const
const entry = (foodId: string, unit: string): NewEntry => ({
  date: '2026-12-14',
  mealSlot: 'lunch',
  foodId,
  amount: 1,
  unit,
  sourceKind: 'search'
})
let said: FoodVolumeWeight[]
let broken: boolean
let s: ReturnType<typeof fakeServer>
const list = () => queryClient.query({ ...trpc.food.volumeWeights.list.queryOptions(), staleTime: 0 })
const writes = () => s.calls.filter(c => !/list|day|get$/.test(c.path)).map(c => c.path)
/** as the API: a cup of a food in g is refused until it has a weight */
const weighs = (foodId: unknown, unit: unknown) => {
  if (unit === 'cup' && !said.some(w => w.foodId === foodId)) throw new Refuse(400, 'unit_mismatch')
}

beforeEach(async () => {
  queryClient.clear()
  localStorage.clear()
  useFood.setState({ outbox: [], refused: [] })
  useWeightsWaiting.setState({ waiting: [] })
  said = []
  broken = false
  s = fakeServer({
    'food.volumeWeights.list': () => ({ items: said }),
    'food.volumeWeights.set': ({ foodId, amount, unit, grams }: FoodVolumeWeight & { grams: number | null }) => {
      if (broken) throw new Refuse(500)
      if (foodId === id(99)) throw new Refuse(404, 'not_found')
      said = [...said.filter(w => w.foodId !== foodId), ...(grams ? [{ foodId, amount, unit, grams }] : [])]
      return { ok: true }
    },
    'food.diary.add': (b: NewEntry) => {
      if (!b.snapshot?.density) weighs(b.foodId, b.unit)
      return { entry: { id: 'e1', date: b.date, nutrients: {} } }
    },
    'food.diary.remove': () => ({ ok: true }),
    'food.recipes.create': (b: { ingredients: { foodId: string; unit: string }[] }) => {
      for (const i of b.ingredients) weighs(i.foodId, i.unit)
      return { recipe: { id: 'r1' } }
    },
    'food.servings.add': (b: object) => ({ serving: { id: 'mine', ...b } })
  })
  await list()
})
afterEach(async () => {
  await flushWeights()
  vi.unstubAllGlobals()
})

describe('with a connection', () => {
  it('counts at once, and is kept by the server', async () => {
    sayWeight(beans.id, half)
    expect(nutrientsFor(basisNow(beans), 1, 'cup')?.energy).toBeCloseTo(174)
    await flushWeights()
    expect(said).toEqual([{ foodId: beans.id, ...half }])
    expect(loadWeightWrites()).toEqual([])
    expect(weightsNow().get(beans.id)).toEqual(half)
  })
  it('is forgotten again', async () => {
    sayWeight(beans.id, half)
    sayWeight(beans.id, { ...half, grams: null })
    await flushWeights()
    await flushWeights()
    expect(said).toEqual([])
    expect(weightsNow().size).toBe(0)
  })
  it.each([
    ['an entry', () => diary.add(entry(beans.id, 'cup')), 'food.diary.add'],
    [
      'a recipe',
      () =>
        createRecipe({
          name: 'Chili',
          servings: 2,
          cookedWeightG: null,
          ingredients: [{ foodId: beans.id, amount: 1, unit: 'cup' }]
        }),
      'food.recipes.create'
    ],
    [
      'an own portion',
      () => addServing({ foodId: beans.id, label: 'mug', quantity: 300, unit: 'ml' }),
      'food.servings.add'
    ]
  ])('is there before %s in cups', async (_, write, path) => {
    sayWeight(beans.id, half)
    await write()
    expect(writes()).toEqual(['food.volumeWeights.set', path])
  })
  it('one the server will never take is said, and does not wait', async () => {
    sayWeight(id(99), half)
    await flushWeights()
    expect(loadWeightWrites()).toEqual([])
    expect(weightsNow().size).toBe(0)
  })
})

it('sent before the others were read, it leaves them to be known', async () => {
  said = [{ foodId: egg.id, ...half }]
  queryClient.clear()
  const reading = list().catch(() => null)
  sayWeight(beans.id, half)
  await flushWeights()
  await reading
  expect([...weightsNow().keys()].toSorted()).toEqual([beans.id, egg.id])
})
it('is kept when something on the way says no, not the server', async () => {
  sayWeight(beans.id, half)
  await flushWeights()
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>Forbidden</html>', { status: 403 })))
  sayWeight(beans.id, { ...half, grams: 90 })
  await flushWeights()
  expect(loadWeightWrites()).toMatchObject([{ grams: 90 }])
  useWeightsWaiting.setState({ waiting: [] })
})

describe('Undo of a deleted entry', () => {
  const was = {
    ...anEntry(5, beans, 1),
    unit: 'cup',
    nutrients: { energy: 213 },
    snapshot: { name: 'Beans', source: 'off', basisUnit: 'g', nutrients: { energy: 90 }, density: 1 }
  } as unknown as DiaryEntry
  it('has its own numbers when the food can’t be measured that way any more', async () => {
    await diary.restore(was)
    const [first, second] = s.calls.filter(c => c.path === 'food.diary.add').map(c => c.input)
    expect(first).toMatchObject({ foodId: beans.id, unit: 'cup' })
    expect(second).toMatchObject({ unit: 'cup', snapshot: { density: 1, nutrients: { energy: 90 } } })
    expect(second).not.toHaveProperty('foodId')
  })
  it('and when the food gives other numbers now', async () => {
    said = [{ foodId: beans.id, ...half }]
    await diary.restore(was) // the server's answer says nothing of 213 kcal
    expect(writes()).toEqual(['food.diary.add', 'food.diary.remove', 'food.diary.add'])
  })
})

describe('without one', () => {
  it('waits, also over a restart, and arrives before the entry in cups', async () => {
    s.online = false
    sayWeight(beans.id, half)
    const e = await diary.add(entry(beans.id, 'cup'), 'Beans', basisNow(beans))
    expect(e.id).toMatch(/^pending:/)
    expect(loadWeightWrites()).toMatchObject([{ foodId: beans.id, grams: 87 }])
    useWeightsWaiting.setState({ waiting: loadWeightWrites() })
    s.online = true
    s.calls.length = 0
    await flushOutbox()
    expect(writes()).toEqual(['food.volumeWeights.set', 'food.diary.add'])
    expect(useFood.getState()).toMatchObject({ outbox: [], refused: [] })
  })
  it('an entry goes on waiting while its weight does, and holds up no other food', async () => {
    s.online = false
    sayWeight(beans.id, half)
    await diary.add(entry(beans.id, 'cup'), 'Beans', basisNow(beans))
    await diary.add(entry(egg.id, 'g'), 'Egg', basisNow(egg))
    s.online = true
    broken = true
    await flushOutbox()
    const left = () => useFood.getState().outbox.map(x => x.op === 'add' && x.body.foodId)
    expect(left()).toEqual([beans.id])
    expect(useFood.getState().refused).toEqual([])
    broken = false
    await flushOutbox()
    expect(left()).toEqual([])
  })
  it('goes with the food to the version of it that is put right', async () => {
    s.online = false
    sayWeight(beans.id, half)
    weightsMoved(beans.id, egg.id)
    s.online = true
    await flushWeights()
    await flushWeights()
    expect(said.map(w => w.foodId)).toContain(egg.id)
  })
})
