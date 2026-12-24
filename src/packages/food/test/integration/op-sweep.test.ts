// Every operation, called the way a broken client or an attacker would: wrong types, made-up ids,
// another person's. Each is refused or answered, never an error of the server's own.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FoodOp } from '@forklift/contract/food/ops'
import { ops } from '@/ops'
import { resetRateLimits } from '@/server/ratelimit'
import { exportedJson, freshDb, inputs, run, signUp, type Person } from '../helpers'

const list = Object.keys(ops).sort() as FoodOp[]
const IDS = ['not-a-uuid', '00000000-0000-0000-0000-000000000000', "'; drop table users; --", '..%2F..', '9'.repeat(400)]
/** Every field an operation may take: each schema keeps the ones it knows. */
const GOOD = {
  date: '2026-10-02', from: '2026-10-01', to: '2026-10-02', today: '2026-10-02', fromDate: '2026-10-01', toDate: '2026-10-02', effectiveFrom: '2026-10-01',
  mealSlot: 'lunch', amount: 2, unit: 'g', active: false, name: 'Bob', label: 'cup', quantity: 1, basisUnit: 'g', nutrients: { energy: 100 }, targets: { energy: 2000 },
  servings: 1, ingredients: [], category: 'other', form: 'other', servingQuantity: 1, servingUnit: 'g', schedule: { times: ['08:00'], days: [], servings: 1 },
  grams: 80, nutrient: 'iron', provider: 'off', q: 'oats', text: '100 g oats', action: 'skip', on: true, code: '4006381333931',
}
const BAD: unknown[] = [
  undefined, null, [], 'text', 42,
  { date: '2026-02-30', amount: -1, id: 'x'.repeat(5000) },
  { mealSlot: { $ne: 1 }, foodId: '../../etc', nutrients: { energy: 'NaN' } },
  { from: '2026-13-01', to: 'x', q: '\0', page: -1, pageSize: 99999 },
  { from: '2026-01-01', to: '2020-01-01' },
]

let h: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => {
  // nothing here may leave the machine
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network disabled in this test') }))
  h = await freshDb()
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await h.close()
})

describe('every operation', () => {
  let user: Person
  beforeAll(async () => { user = await signUp('sweep') })

  it('has its input checked by a procedure', () => expect(Object.keys(inputs).sort()).toEqual(list))

  // `run` throws what the gym API would answer with a 500
  it.each(list)('%s: a malformed input is refused or answered', async (op) => {
    resetRateLimits()
    for (const input of BAD) expect((await run(user, op, input)).status, JSON.stringify(input)?.slice(0, 80)).toBeLessThan(500)
    for (const id of IDS) {
      const ids = { ...GOOD, id, foodId: id, supplementId: id, duplicateOf: id, labelId: id, entryIds: [id], code: id }
      // 502: a source that is asked online and cannot be reached
      expect([200, 400, 403, 404, 409, 422, 429, 502], `${op} ${id}`).toContain((await run(user, op, ids)).status)
    }
  })
})

describe('one account never reaches another', () => {
  let alice: Person
  let bob: Person
  const ids: string[] = []
  const SECRET = /Alice (stew|breakfast|powder)|my bowl/
  /** Makes something of Alice's; its id is in the answer, under `key`. */
  const made = async (op: FoodOp, input: unknown, key: string) => {
    const r = await run(alice, op, input)
    expect(r.status, `${op} ${JSON.stringify(r.json)}`).toBe(200)
    const { id } = (r.json as Record<string, { id: string }>)[key]
    expect(id).toMatch(/[0-9a-f-]{36}$/)
    ids.push(id)
    return id
  }

  beforeAll(async () => {
    alice = await signUp('alice')
    bob = await signUp('bob')
    // a food of one's own is in the shared catalogue, so it is not one of the ids tried below
    const foodId = await made('foods.create', { name: 'Oat bar', basisUnit: 'g', nutrients: { energy: 400, protein: 30, vitamin_c: 60, iron: 8 } }, 'food')
    ids.pop()
    const entryId = await made('diary.add', { date: '2026-10-01', mealSlot: 'breakfast', foodId, amount: 50, unit: 'g' }, 'entry')
    await made('recipes.create', { name: 'Alice stew', servings: 2, ingredients: [{ foodId, amount: 100, unit: 'g' }] }, 'recipe')
    await made('savedMeals.create', { name: 'Alice breakfast', entryIds: [entryId] }, 'meal')
    const supplementId = await made('supplements.create', { name: 'Alice powder', category: 'other', form: 'powder', servingQuantity: 5, servingUnit: 'g', ingredients: [] }, 'supplement')
    await made('stack.add', { supplementId, schedule: { times: ['08:00'], days: [], servings: 1 } }, 'item')
    await made('intakes.take', { supplementId, servings: 1, date: '2026-10-01' }, 'intake')
    await made('servings.add', { foodId, label: 'my bowl', quantity: 60, unit: 'g' }, 'serving')
    await run(alice, 'volumeWeights.set', { foodId, amount: 1, unit: 'cup', grams: 80 })
    await run(alice, 'foodNames.set', { foodId, names: ['the usual'] })
    await run(alice, 'pantry.put', { foodId })
  })

  it('an operation on an id refuses the other account and leaks nothing', async () => {
    const everything = async () => {
      const { exportedAt: _, ...rest } = await exportedJson(alice)
      return rest
    }
    const before = await everything()
    const onIds = list.filter((op) => ['id', 'foodId', 'supplementId'].some((k) => k in ((inputs[op] as { shape?: object } | undefined)?.shape ?? {})))
    expect(onIds.length).toBeGreaterThan(15)
    for (const op of onIds) {
      for (const id of ids) {
        resetRateLimits()
        const r = await run(bob, op, { ...GOOD, id, foodId: id, supplementId: id, duplicateOf: id })
        const said = JSON.stringify(r.json)
        // taking out what one's own pantry does not have is done already
        const nothing = op === 'pantry.take' && said === '{"ok":true}'
        expect(nothing ? 400 : r.status, `${op} id=${id} -> ${said.slice(0, 160)}`).toBeGreaterThanOrEqual(400)
        expect(said, op).not.toMatch(SECRET)
      }
    }
    expect(await everything()).toEqual(before)
  })

  it('search and lists never show the other account\'s own', async () => {
    const asked = { from: '2026-09-01', to: '2026-10-31', date: '2026-10-01', today: '2026-10-02', q: 'Alice stew' }
    for (const op of ['foods.search', 'foods.recent', 'foods.frequent', 'favourites.list', 'pantry.list', 'recipes.list', 'savedMeals.list', 'stack.list', 'intakes.list', 'servings.list', 'volumeWeights.list', 'foodNames.list', 'supplements.search', 'diary.day'] as const) {
      const r = await run(bob, op, asked)
      expect(r.status, op).toBe(200)
      expect(JSON.stringify(r.json), op).not.toMatch(SECRET)
    }
  })
})
