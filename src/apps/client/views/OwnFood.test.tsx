// @vitest-environment happy-dom
// A food of your own typed from its label, changed and deleted: what the server keeps is per 100 g with
// the lines the label did not have left out, and a save that fails leaves the form as it was typed.
import { beforeEach, describe, expect, it } from 'vitest'
import type { Food, OwnFoodBody, Recipe } from '@forklift/contract/food/types'
import { BROKE, OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, aRecipe, id } from '../test/utils/food-fixtures.ts'
import OwnFood from './OwnFood.tsx'

const BAR = aFood(1, 'Oat bar', {
  source: 'user',
  brand: 'Mill',
  category: 'Snacks',
  barcode: '4006381333931',
  nutrients: { energy: 412.5, protein: 9, carbohydrate: 60, fat: 14, sodium: 120 },
  servings: [{ id: 's1', label: 'bar', quantity: 40, unit: 'g' }],
  packageQuantity: 200,
  packageUnit: 'g'
})
const CATALOGUE = aFood(5, 'Oat bar, plain', { source: 'off' })

let mine: Food | null
let energyUnit: 'kcal' | 'kj'
let duplicates: Food[]
let recipes: Recipe[]
const keep = (which: string, b: OwnFoodBody): Food => ({ ...aFood(1, b.name), ...b, id: which, source: 'user' }) as Food

const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit, unitSystem: 'metric', settings: {} } }),
    'food.foods.get': () => ({ food: mine }),
    'food.foods.create': (b: OwnFoodBody) => ({ food: (mine = keep(id(1), b)) }),
    'food.foods.update': ({ id: which, ...b }: OwnFoodBody & { id: string }) => ({ food: (mine = keep(which, b)) }),
    'food.foods.remove': () => {
      mine = null
      return { ok: true }
    },
    'food.recipes.list': () => ({ items: recipes }),
    'food.foods.duplicates': () => ({ candidates: duplicates }),
    'food.foods.markDuplicate': () => ({ food: mine })
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = (path: string) => screen.open(path, { '/food/foods/:id': <OwnFood /> })
const LIST = '/food/add?view=mine'

beforeEach(() => {
  mine = null
  energyUnit = 'kcal'
  duplicates = []
  recipes = []
  s = serve()
})

describe('a new food', () => {
  const NEW = '/food/foods/new?view=mine'

  it('typed per serving is kept per 100 g, without the lines the label did not have', async () => {
    await open(NEW)
    expect(await screen.can('Add to your foods')).toBe(false)
    await screen.type('Name', 'Granola')
    await screen.tap('Per serving')
    await screen.type('Serving size', '40')
    await screen.type('Energy', '180')
    await screen.type('Protein', '4.2')
    await screen.type('Sodium', '0')
    await screen.type('Serving name', 'bowl')
    await screen.tap('Add to your foods')
    await screen.until(() => expect(screen.said()).toBe('Added to your foods'))
    const [body, ...more] = s.sent('food.foods.create')
    expect(more).toEqual([])
    expect(body).toMatchObject({
      name: 'Granola',
      brand: null,
      basisUnit: 'g',
      servings: [{ label: 'bowl', quantity: 40, unit: 'g' }]
    })
    // a zero on the label is a zero; an empty line is not known
    const { energy, protein, ...rest } = mine?.nutrients ?? {}
    expect(energy).toBeCloseTo(450)
    expect(protein).toBeCloseTo(10.5)
    expect(rest).toEqual({ sodium: 0 })
    expect(screen.at()).toBe(LIST)
  })

  it('takes the energy in kJ', async () => {
    energyUnit = 'kj'
    await open(NEW)
    await screen.type('Name', 'Crackers')
    await screen.until(() => expect(screen.page()).toContain('kJ'))
    await screen.type('Energy', '1875')
    expect(await screen.value('Energy')).toBe('1875')
    await screen.tap('Add to your foods')
    await screen.until(() => expect(s.sent('food.foods.create')).toHaveLength(1))
    expect((mine?.nutrients.energy ?? 0) * 4.184).toBeCloseTo(1875, 0)
  })

  it('one that fails keeps the form, and is added once when it works', async () => {
    await open(NEW)
    await screen.type('Name', 'Granola')
    await screen.type('Energy', '450')
    s.online = false
    await screen.tap('Add to your foods')
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    s.online = true
    s.fail('food.foods.create', 500)
    await screen.tap('Add to your foods')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Name')).toBe('Granola')
    expect(await screen.value('Energy')).toBe('450')
    s.fail('food.foods.create', null)
    await screen.tap('Add to your foods')
    await screen.until(() => expect(screen.at()).toBe(LIST))
    expect(s.sent('food.foods.create')).toHaveLength(1)
  })

  it('with a barcode that is taken offers the product that has it', async () => {
    await open(NEW)
    await screen.type('Name', 'Pencil')
    await screen.type('Energy', '1')
    await screen.type('Barcode', '4006381333932')
    expect(screen.page()).toContain('That is not a valid barcode.')
    expect(await screen.can('Add to your foods')).toBe(false)
    await screen.type('Barcode', '4006381333931')
    s.fail('food.foods.create', 409, 'barcode_exists')
    await screen.tap('Add to your foods')
    await screen.until(() => expect(screen.said()).toBe('A product with this barcode is already there.'))
    expect(await screen.value('Name')).toBe('Pencil')
    await screen.tap('Show it')
    await screen.until(() => expect(screen.at()).toMatch(/^\/food\/barcode\/0?4006381333931/))
  })
})

describe('a food you added', () => {
  beforeEach(() => {
    mine = BAR
  })
  const EDIT = `/food/foods/${BAR.id}?view=mine`

  it('saves the line that was changed and keeps the rest', async () => {
    await open(EDIT)
    expect(await screen.value('Energy')).toBe('412.5')
    await screen.type('Protein', '11.5')
    await screen.type('Sodium', '')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(s.sent('food.foods.update')).toEqual([
      {
        id: BAR.id,
        name: 'Oat bar',
        brand: 'Mill',
        category: 'Snacks',
        barcode: '4006381333931',
        basisUnit: 'g',
        nutrients: { energy: 412.5, protein: 11.5, carbohydrate: 60, fat: 14 },
        servings: [{ label: 'bar', quantity: 40, unit: 'g' }],
        packageQuantity: 200
      }
    ])
    expect(screen.at()).toBe(LIST)
  })

  it('one that fails keeps what was typed', async () => {
    await open(EDIT)
    await screen.type('Name', 'Oat bar with nuts')
    s.fail('food.foods.update', 500)
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Name')).toBe('Oat bar with nuts')
    expect(mine?.name).toBe('Oat bar')
  })

  it('is deleted only once that was answered, and stays when it fails', async () => {
    await open(EDIT)
    await screen.tap('Delete')
    await screen.tap('Cancel')
    await screen.until(() => expect(screen.sheet()).toBeNull())
    expect(mine).toBe(BAR)
    s.online = false
    await screen.tap('Delete')
    await screen.tap('Delete') // the question's
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    expect(await screen.value('Name')).toBe('Oat bar')
    s.online = true
    await screen.tap('Delete')
    await screen.tap('Delete')
    await screen.until(() => expect(screen.at()).toBe(LIST))
    expect(mine).toBeNull()
  })

  it.each([
    [['Trail mix'], 'It is in Trail mix. Recipes keep it with its numbers.'],
    [['Trail mix', 'Cake', 'Bake', 'Porridge', 'Crumble'], 'It is in Trail mix, Cake, Bake and 2 more of your recipes.']
  ])('says before it is deleted that %s use it', async (names, says) => {
    recipes = names.map((n, i) => aRecipe(20 + i, n, [[BAR, 40]]))
    recipes.push(aRecipe(30, 'Soup', [[CATALOGUE, 40]]))
    await open(EDIT)
    await screen.tap('Delete')
    await screen.until(() => expect(screen.sheet()).toContain(says))
  })

  it('steps aside for the same food in the catalogue, with Undo', async () => {
    duplicates = [CATALOGUE]
    await open(EDIT)
    await screen.tap('Keep that one')
    await screen.until(() => expect(screen.said()).toBe('Yours is hidden. Oat bar, plain stays.'))
    await screen.tap('Undo')
    await screen.until(() =>
      expect(s.sent('food.foods.markDuplicate')).toMatchObject([{ duplicateOf: CATALOGUE.id }, { duplicateOf: null }])
    )
  })
})
