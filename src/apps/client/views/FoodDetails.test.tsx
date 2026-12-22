// @vitest-environment happy-dom
// A food's own page: what the package said, with a note and pictures of one's own, and the way to put a
// catalogue food right without touching what was logged.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Food, FoodDetails as Details, OwnFoodBody } from '@forklift/contract/food/types'
import { OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { aFood, id } from '../test/utils/food-fixtures.ts'
import { useDetailsWaiting } from '../store/useFoodDetails.ts'
import FoodDetails from './FoodDetails.tsx'
import OwnFood from './OwnFood.tsx'

vi.mock('../components/CustomMedia.tsx', async real => ({
  ...(await real<object>()),
  useMediaUrl: ({ hash }: { hash: string }) => ({ url: 'blob:' + hash.slice(0, 1), status: 'ready', load: () => {} })
}))

const COOKIES = aFood(1, 'Oat & raisin cookies', {
  source: 'off',
  brand: 'Corner Bakery',
  barcode: '2001234510097',
  nutrients: { energy: 462.123, protein: 6.5, vitamin_c: 3 },
  servings: [
    { id: 's1', label: '3 cookies', quantity: 30, unit: 'g' },
    { id: 's2', label: 'bag', quantity: 60, unit: 'g' }
  ],
  packageQuantity: 300,
  packageUnit: 'g',
  ingredientsText: 'oats, raisins, butter'
})
const PLAIN = aFood(2, 'Leftover pie', { source: 'user', nutrients: { energy: 250 } })
const pic = (c: string) => ({ hash: c.repeat(64), mime: 'image/webp', size: 1, width: 4, height: 3, poster: null })

let foods: Food[]
let details: Record<string, Details>
const of = (which: string) => (details[which] ??= { note: null, pictures: [] })
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.foods.get': ({ id: which }: { id: string }) => ({ food: foods.find(f => f.id === which) }),
    'food.foods.details': ({ id: which }: { id: string }) => of(which),
    'food.foods.note': ({ foodId, note }: { foodId: string; note: string }) => {
      of(foodId).note = note || null
      return of(foodId)
    },
    'food.foods.removePicture': ({ foodId, hash }: { foodId: string; hash: string }) => {
      of(foodId).pictures = of(foodId).pictures.filter(p => p.hash !== hash)
      return of(foodId)
    },
    'food.foods.create': (b: OwnFoodBody) => {
      const f = { ...aFood(9, b.name), ...b, id: id(9), source: 'user' } as Food
      foods.push(f)
      if (b.copyOf) details[f.id] = of(b.copyOf)
      return { food: f }
    },
    'food.foods.remove': () => ({ ok: true }),
    'food.foods.duplicates': () => ({ candidates: [] }),
    'food.recipes.list': () => ({ items: [] }),
    'food.pantry.list': () => ({ items: [] })
  })
let s: ReturnType<typeof serve>
const screen = foodScreen()
const FROM = '/food/foods?view=pantry'
const page = (f: Food) => `/food/details/${f.id}?${new URLSearchParams({ from: FROM }).toString()}`
const open = (path: string) =>
  screen.open(path, { '/food/details/:id': <FoodDetails />, '/food/foods/:id': <OwnFood /> })

beforeEach(() => {
  foods = [COOKIES, PLAIN]
  details = {}
  s = serve()
})

describe('what is known of a food', () => {
  it('says what the package said', async () => {
    await open(page(COOKIES))
    await screen.until(() => expect(screen.page()).toContain('Whole package300 g'))
    for (const x of [
      'BrandCorner Bakery',
      'Serving3 cookies (30 g)bag (60 g)',
      '2001234510097',
      'oats, raisins, butter',
      '462kcal'
    ])
      expect(screen.page()).toContain(x)
    await screen.tap('Back')
    expect(screen.at()).toBe(FROM)
  })
  it('says so where nothing is known', async () => {
    await open(page(PLAIN))
    await screen.until(() => expect(screen.page()).toContain('BrandNot knownServingNot knownWhole packageNot known'))
    expect(screen.page()).not.toContain('Barcode')
    expect(screen.has('Correct it')).toBe(false)
  })
})

describe('the note', () => {
  it('is saved, changed and deleted', async () => {
    await open(page(COOKIES))
    await screen.get('Note')
    expect(screen.has('Save note')).toBe(false)
    await screen.type('Note', 'In the blue tin')
    await screen.tap('Save note')
    await screen.until(() => expect(of(COOKIES.id).note).toBe('In the blue tin'))
    expect(screen.said()).toBe('Note saved')
    expect(screen.has('Save note')).toBe(false)
    await screen.type('Note', ' ')
    await screen.tap('Save note')
    await screen.until(() => expect(of(COOKIES.id).note).toBeNull())
  })
  it('is not offered for writing over while the one on the server is not known', async () => {
    s.fail('food.foods.details', 500)
    await open(page(COOKIES))
    await screen.until(() => expect(screen.page()).toContain('Something went wrong'))
    expect(screen.has('Note')).toBe(false)
    expect(screen.has('Take a picture')).toBe(true)
  })
  it('waits without a connection, and shows', async () => {
    await open(page(COOKIES))
    await screen.get('Note')
    s.online = false
    await screen.type('Note', 'Top shelf')
    await screen.tap('Save note')
    expect(await screen.value('Note')).toBe('Top shelf')
    expect(screen.said()).not.toBe(OFFLINE)
    s.online = true
    await screen.online()
    await screen.until(() => expect(of(COOKIES.id).note).toBe('Top shelf'))
  })
})

it('without a connection after a restart, what waits on this phone shows, and what is typed survives the food', async () => {
  s.online = false
  useDetailsWaiting.setState({ waiting: [{ id: 'w', foodId: COOKIES.id, op: 'note', note: 'Top shelf' }] })
  await open(page(COOKIES))
  expect(await screen.value('Note')).toBe('Top shelf')
  expect(screen.page().split('Could not reach the server')).toHaveLength(2)
  await screen.type('Note', 'Bottom shelf')
  s.online = true
  await screen.tap('Try again')
  await screen.until(() => expect(screen.page()).toContain('Whole package300 g'))
  expect(await screen.value('Note')).toBe('Bottom shelf')
})

it('a picture opens full screen, comes closer, and is taken off after a question', async () => {
  of(COOKIES.id).pictures = [pic('a'), pic('b')]
  await open(page(COOKIES))
  await screen.tap('Picture 2 of 2')
  await screen.tap('Look closer')
  await screen.tap('Show all of it')
  await screen.tap('Remove')
  expect(of(COOKIES.id).pictures).toHaveLength(2)
  await screen.tap('Remove', 1)
  await screen.until(() => expect(of(COOKIES.id).pictures).toEqual([pic('a')]))
})

describe('“Correct it”', () => {
  it('is not offered by a server that keeps no versions yet', async () => {
    s.fail('food.foods.details', 404)
    await open(page(COOKIES))
    await screen.until(() => expect(screen.page()).toContain('Whole package300 g'))
    await screen.until(() => expect(screen.has('Correct it')).toBe(false))
  })
  it('cannot be saved while the food did not load, which can be tried again', async () => {
    foods.push({ ...PLAIN, id: id(9) })
    s.online = false
    await open('/food/foods/' + id(9))
    await screen.get('Try again')
    expect(screen.has('Save')).toBe(false)
    s.online = true
    await screen.tap('Try again')
    await screen.until(async () => expect(await screen.value('Name')).toBe('Leftover pie'))
  })
  it('makes one’s own version, with what the form does not show, and comes back to its page', async () => {
    of(COOKIES.id).note = 'In the tin'
    await open(page(COOKIES))
    await screen.tap('Correct it')
    expect(await screen.value('Name')).toBe('Oat & raisin cookies')
    await screen.type('Serving size', '36')
    await screen.tap('Save as your version')
    await screen.until(() => expect(screen.at()).toBe(page({ ...COOKIES, id: id(9) })))
    expect(s.sent('food.foods.create')).toEqual([
      {
        copyOf: COOKIES.id,
        name: 'Oat & raisin cookies',
        brand: 'Corner Bakery',
        category: null,
        barcode: '2001234510097',
        basisUnit: 'g',
        // as exact as it was
        nutrients: { energy: 462.123, protein: 6.5, vitamin_c: 3 },
        servings: [
          { label: '3 cookies', quantity: 36, unit: 'g' },
          { label: 'bag', quantity: 60, unit: 'g' }
        ],
        packageQuantity: 300
      }
    ])
    await screen.until(() => expect(screen.page()).toContain('Your version'))
    expect(await screen.value('Note')).toBe('In the tin')
  })
  it('deleted, it goes back to the food it stood in for', async () => {
    foods.push({ ...COOKIES, id: id(9), source: 'user', copyOf: COOKIES.id })
    await open(page({ ...COOKIES, id: id(9) }))
    await screen.tap('Edit')
    await screen.tap('Delete')
    await screen.until(() => expect(screen.sheet()).toContain('comes back, with your note and pictures'))
    await screen.tap('Delete')
    await screen.until(() => expect(screen.at()).toBe(page(COOKIES)))
    expect(s.sent('food.foods.remove')).toEqual([{ id: id(9) }])
  })
})
