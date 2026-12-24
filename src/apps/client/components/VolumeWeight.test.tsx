// @vitest-environment happy-dom
// "What does 1/2 cup weigh?", where it is asked: in the amount sheet once an amount can't be worked out, in a
// recipe under the ingredient, and on the food's page. After one answer cups count everywhere.
import { beforeEach, describe, expect, it } from 'vitest'
import type { DiaryEntry, Food, FoodVolumeWeight, SavedMeal } from '@forklift/contract/food/types'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, aRecipe, anEntry, id } from '../test/utils/food-fixtures.ts'
import FoodDetails from '../views/FoodDetails.tsx'
import RecipeEdit from '../views/RecipeEdit.tsx'
import SavedMealEdit from '../views/SavedMealEdit.tsx'
import { basisOf } from '../lib/food-amount.ts'
import { foodAmountSheet } from './FoodAmountSheet.tsx'
import { foodToLog, logSheet } from './FoodLog.ts'

const HALF_CUP = { id: 'label', label: '1/2 cup (125 ml)', quantity: 125, unit: 'ml' } as const
const BEANS = aFood(1, 'Black beans', { nutrients: { energy: 90 }, servings: [HALF_CUP] })
const MILK = aFood(2, 'Milk', { basisUnit: 'ml', density: 1.03 })
const CHILI = aRecipe(7, 'Chili', [[BEANS, 200]])
const meals = [{ id: 'lunch', name: 'Lunch' }]
let said: FoodVolumeWeight[]
let saved: SavedMeal[]
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.volumeWeights.list': () => ({ items: said }),
    'food.volumeWeights.set': ({ foodId, amount, unit, grams }: FoodVolumeWeight & { grams: number | null }) => {
      said = [...said.filter(w => w.foodId !== foodId), ...(grams ? [{ foodId, amount, unit, grams }] : [])]
      return { ok: true }
    },
    'food.servings.list': () => ({ items: [] }),
    'food.favourites.list': () => ({ items: [] }),
    'food.pantry.list': () => ({ items: [] }),
    'food.foods.get': ({ id: which }: { id: string }) => ({ food: [BEANS, MILK].find(f => f.id === which) }),
    'food.foods.details': () => ({ note: null, pictures: [] }),
    'food.foods.duplicates': () => ({ candidates: [] }),
    'food.recipes.list': () => ({ items: [CHILI] }),
    'food.recipes.get': () => ({ recipe: CHILI }),
    'food.recipes.update': () => ({ recipe: CHILI }),
    'food.savedMeals.list': () => ({ items: saved }),
    'food.diary.add': () => ({ entry: anEntry(5, BEANS, 100) })
  })
let s: ReturnType<typeof serve>
const screen = foodScreen()
beforeEach(() => {
  said = []
  saved = []
  s = serve()
})

const log = async (f: Food) => {
  await screen.open('/', {})
  logSheet(foodToLog(f, 'search'), { date: '2026-12-14', meal: 'lunch', meals })
}
const kcal = () => /(\d+|–)\s*(?:kcal|Energy)/i.exec(screen.sheet() ?? '')?.[1]

describe('in the amount sheet', () => {
  it('starts in grams, asks when the serving is picked, and logs it in the label’s own words', async () => {
    await log(BEANS)
    expect(await screen.value('Amount')).toBe('100')
    expect(screen.has('Weight in grams')).toBe(false)
    await screen.tap(/^1\/2 cup/)
    expect(screen.sheet()).toContain('What does 1/2 cup (125 ml) weigh?')
    expect(kcal()).toBe('–')
    expect(await screen.can('Log')).toBe(false)
    await screen.type('Weight in grams', '88')
    await screen.tap('Save')
    await screen.until(() => expect(kcal()).toBe('79'))
    await screen.tap('Log')
    await screen.until(() =>
      expect(s.sent('food.diary.add')).toMatchObject([{ foodId: BEANS.id, amount: 1, unit: 'serving:label' }])
    )
    expect(s.sent('food.volumeWeights.set')).toEqual([{ foodId: BEANS.id, amount: 125, unit: 'ml', grams: 88 }])
  })
  it('goes back to grams when it is not answered, and refuses what no food weighs', async () => {
    await log(BEANS)
    await screen.tap('Use cups or ml')
    await screen.type('Weight in grams', '9000')
    expect(screen.sheet()).toContain('No food weighs that')
    expect(await screen.can('Save')).toBe(false)
    await screen.tap('Cancel')
    await screen.tap(/^1\/2 cup/)
    await screen.tap('Cancel')
    expect(await screen.value('Amount')).toBe('100')
    expect(kcal()).toBe('90')
    expect(said).toEqual([])
  })
  it('is not asked where the label says both', async () => {
    await log(MILK)
    await screen.get('Amount')
    expect(screen.has('Use grams')).toBe(false)
    expect(screen.has('cup')).toBe(true)
  })
  it('changes and forgets an answer', async () => {
    said = [{ foodId: BEANS.id, amount: 0.5, unit: 'cup', grams: 87 }]
    await log(BEANS)
    await screen.tap('cup')
    await screen.tap('0.5 cup weighs 87 g')
    expect(await screen.value('Weight in grams')).toBe('87')
    const inCups = await screen.value('Amount')
    await screen.tap('Cancel')
    expect(await screen.value('Amount')).toBe(inCups)
    await screen.tap('0.5 cup weighs 87 g')
    await screen.tap('Forget it')
    await screen.until(() => expect(said).toEqual([]))
    expect(await screen.value('Amount')).toBe('100')
    expect(screen.has('Use cups or ml')).toBe(true)
    expect(screen.has('cup')).toBe(false)
  })
  it('leaves an entry the weight it was logged with', async () => {
    said = [{ foodId: BEANS.id, amount: 0.5, unit: 'cup', grams: 87 }]
    const e: DiaryEntry = anEntry(3, BEANS, 1, {
      unit: 'cup',
      snapshot: { ...basisOf(BEANS), source: 'off', density: 1 }
    })
    await screen.open('/', {})
    foodAmountSheet({
      name: e.name,
      basis: basisOf(e.snapshot),
      amount: 1,
      unit: 'cup',
      meal: 'lunch',
      meals,
      action: 'Save',
      foodId: BEANS.id,
      kept: true,
      onSave: () => Promise.resolve()
    })
    await screen.until(() => expect(kcal()).toBe('213'))
    expect(screen.has('0.5 cup weighs 87 g')).toBe(false)
  })
  it('asks nothing of a server that does not keep it', async () => {
    s = serveFood({ 'food.servings.list': () => ({ items: [] }), 'food.favourites.list': () => ({ items: [] }) })
    await log(BEANS)
    await screen.until(() => expect(screen.has('Use cups or ml')).toBe(false))
  })
})

describe('in a recipe', () => {
  const open = () => screen.open(`/food/recipe/${CHILI.id}`, { '/food/recipe/:id': <RecipeEdit /> })
  it('asks under the ingredient, and then counts and saves the cup', async () => {
    await open()
    await screen.type('Amount of Black beans', '1')
    await screen.tap('Unit: g')
    await screen.tap('cup')
    await screen.until(() => expect(screen.has('Weight in grams')).toBe(true))
    await screen.type('Weight in grams', '180')
    await screen.tap('Save', 0)
    await screen.until(() => expect(said).toEqual([{ foodId: BEANS.id, amount: 1, unit: 'cup', grams: 180 }]))
    await screen.until(() => expect(screen.has('Weight in grams')).toBe(false))
    await screen.tap(/^Save/)
    await screen.until(() =>
      expect(s.sent('food.recipes.update')).toMatchObject([{ ingredients: [{ amount: 1, unit: 'cup' }] }])
    )
  })
})

describe('in a saved meal', () => {
  it('asks for what an item lacks', async () => {
    const item = { id: 'i1', foodId: BEANS.id, recipeId: null, name: BEANS.name, amount: 200, unit: 'g' }
    saved = [{ id: id(20), name: 'Usual', items: [{ ...item, snapshot: anEntry(3, BEANS, 200).snapshot }] }] as never
    await screen.open(`/food/meal/${id(20)}`, { '/food/meal/:id': <SavedMealEdit /> })
    await screen.tap('Unit: g')
    await screen.tap('tbsp')
    await screen.type('Weight in grams', '11')
    await screen.tap('Save', 0)
    await screen.until(() => expect(said).toEqual([{ foodId: BEANS.id, amount: 1, unit: 'tbsp', grams: 11 }]))
  })
})

describe('on the food’s page', () => {
  const open = (f: Food) => screen.open(`/food/details/${f.id}`, { '/food/details/:id': <FoodDetails /> })
  it('is said, shown and changed', async () => {
    await open(BEANS)
    await screen.tap(/^What does a cup weigh/)
    await screen.type('Weight in grams', '88')
    await screen.tap('Save')
    await screen.until(() => expect(screen.page()).toContain('125 ml weighs 88 g'))
    expect(said).toHaveLength(1)
  })
  it('is not there for a food whose label says both', async () => {
    await open(MILK)
    await screen.until(() => expect(screen.page()).toContain('Brand'))
    expect(screen.page()).not.toContain('Volume and weight')
  })
})
