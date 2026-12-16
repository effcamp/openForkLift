import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, signUp } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
})
afterAll(() => h.close())

interface Slot {
  id: string
  name: string
  proteinMeal?: boolean
}
const breakfast: Slot = { id: 'breakfast', name: 'Breakfast' }
const snacks: Slot = { id: 'snacks', name: 'Snacks' }

const save = async (mealSlots: Slot[]) => {
  const { json } = (await run(alice, 'me.update', { settings: { mealSlots } })) as { json: { user: { settings: { mealSlots: Slot[] } } } }
  return json.user.settings.mealSlots
}
const dayMeals = async () => {
  const { json } = (await run(alice, 'diary.day', { date: '2026-12-15' })) as { json: { meals: Slot[] } }
  return json.meals
}

describe('which meals count as protein meals', () => {
  it('stores only a choice, never a default', async () => {
    expect(await save([breakfast, snacks])).toEqual([breakfast, snacks])
    expect((await dayMeals()).map((m) => 'proteinMeal' in m)).toEqual([false, false])
  })

  it('keeps a choice when the meals are saved without it, and shows it on the day', async () => {
    await save([breakfast, { ...snacks, proteinMeal: true }])
    // another meal's choice, then a rename from an app that does not know the setting
    await save([{ ...breakfast, proteinMeal: false }, snacks])
    expect(await save([{ id: 'snacks', name: 'Shakes' }, breakfast])).toEqual([
      { id: 'snacks', name: 'Shakes', proteinMeal: true },
      { ...breakfast, proteinMeal: false },
    ])
    expect((await dayMeals()).map((m) => m.proteinMeal)).toEqual([true, false])
  })

  it('a removed meal takes its choice with it', async () => {
    await save([breakfast])
    expect(await save([{ ...breakfast, proteinMeal: true }, snacks])).toEqual([{ ...breakfast, proteinMeal: true }, snacks])
  })
})
