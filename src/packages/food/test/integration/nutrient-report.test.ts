import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ask, freshDb, run, signUp } from '../helpers'
import { referenceFor, driStatus } from '@/lib/nutrients/dri'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
const entry = (date: string, name: string, nutrients: Record<string, number>) => ({ date, mealSlot: 'lunch', custom: { name, nutrients }, amount: 1, unit: 'serving', sourceKind: 'custom' })

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await run(alice, 'me.update', { settings: { profile: { goal: 'maintain', sex: 'female', birthYear: 1996, heightCm: 168, everyday: 'mixed', trainingDays: 3 } } })
  for (const d of ['2026-10-10', '2026-10-11']) {
    // iron and vitamin C stated on everything; calcium only on a small part of the energy
    await run(alice, 'diary.add', entry(d, 'Lentil bowl', { energy: 1500, iron: 6, vitamin_c: 90, sodium: 2600 }))
    await run(alice, 'diary.add', entry(d, 'Yogurt', { energy: 300, iron: 0, vitamin_c: 0, calcium: 400 }))
  }
})
afterAll(() => h.close())

describe('reference values', () => {
  it('depend on sex and age', () => {
    expect(referenceFor('iron', 'female', 30)?.value).toBe(18)
    expect(referenceFor('iron', 'female', 55)?.value).toBe(8)
    expect(referenceFor('iron', 'male', 30)?.value).toBe(8)
    expect(referenceFor('magnesium', 'other', 40)?.value).toBe(370)
    expect(referenceFor('energy', 'male', 30)).toBeNull()
  })
  it('never calls a nutrient low without the data to say so', () => {
    const ref = { value: 100, ul: 200, limit: false }
    expect(driStatus(50, ref, 0.9)).toBe('low')
    expect(driStatus(50, ref, 0.3)).toBe('unknown')
    expect(driStatus(90, ref, 1)).toBe('close')
    expect(driStatus(250, ref, 1)).toBe('high')
    expect(driStatus(2600, { value: 2300, ul: null, limit: true }, 1)).toBe('high')
  })
})

describe('nutrient report', () => {
  it('averages per logged day, judges iron low for a woman, calcium unknown, sodium high, with sources', async () => {
    const r = await run(alice, 'analytics.nutrients', { from: '2026-10-09', to: '2026-10-11' })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ days: 2, sex: 'female' })
    const by = Object.fromEntries(r.json.items.map((i: { code: string }) => [i.code, i]))
    expect(by.iron).toMatchObject({ avg: 6, reference: 18, status: 'low', coverage: 1 })
    expect(by.iron.sources[0]).toEqual({ name: 'Lentil bowl', foodId: null, share: 1 })
    expect(by.vitamin_c).toMatchObject({ avg: 90, status: 'good' })
    expect(by.calcium).toMatchObject({ status: 'unknown' })
    expect(by.calcium.coverage).toBeCloseTo(300 / 1800, 2)
    expect(by.sodium).toMatchObject({ status: 'high', limit: true })
  })
  it('says which food a source is, unless more than one has its name', async () => {
    const bob = await signUp('bob')
    const food = async (name: string) =>
      (await ask(bob, 'foods.create', { name, basisUnit: 'g', nutrients: { energy: 100, iron: 5 }, servings: [] })).food.id
    const [beans, one, other] = [await food('Beans'), await food('Bread'), await food('Bread')]
    for (const foodId of [beans, one, other]) await run(bob, 'diary.add', { date: '2026-10-10', mealSlot: 'lunch', foodId, amount: 100, unit: 'g', sourceKind: 'search' })
    const { items } = await ask(bob, 'analytics.nutrients', { from: '2026-10-10', to: '2026-10-10' })
    const iron = items.find(i => i.code === 'iron')
    expect(Object.fromEntries(iron?.sources.map(s => [s.name, s.foodId]) ?? [])).toEqual({ Beans: beans, Bread: null })
  })
  it('your own number replaces the reference until you take it back', async () => {
    const set = (refs: Record<string, number>) => run(alice, 'me.update', { settings: { nutrientRefs: refs } })
    expect((await set({ iron: 6 })).status).toBe(200)
    const get = async () => Object.fromEntries((await run(alice, 'analytics.nutrients', { from: '2026-10-09', to: '2026-10-11' })).json.items.map((i: { code: string }) => [i.code, i]))
    expect((await get()).iron).toMatchObject({ reference: 6, standard: 18, own: true, status: 'good' })
    expect((await set({ gold: 1 } as Record<string, number>)).status).toBe(400)
    expect((await set({ iron: -1 })).status).toBe(400)
    await set({})
    expect((await get()).iron).toMatchObject({ reference: 18, own: false, status: 'low' })
  })
})
