// @vitest-environment happy-dom
// The supplements as a person keeps them: a dose taken and taken back, a product added, given other
// times and removed, and one of your own typed from its label. Everything here needs a connection: what
// fails says so and leaves what was typed.
import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  Intake,
  StackItem,
  StackSchedule,
  Supplement,
  SupplementBody,
  SupplementIngredient
} from '@forklift/contract/food/types'
import { todayISO } from '@forklift/core/format'
import { BROKE, OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { id } from '../test/utils/food-fixtures.ts'
import SupplementEdit from './SupplementEdit.tsx'
import Supplements from './Supplements.tsx'

const line = (name: string, amount: number, more: Partial<SupplementIngredient> = {}): SupplementIngredient => ({
  name,
  amount,
  unit: 'mg',
  form: null,
  amountBasis: 'nutrient',
  nutrientCode: null,
  elementalAmount: null,
  elementalSource: null,
  ...more
})
const product = (n: number, name: string, more: Partial<Supplement> = {}): Supplement => ({
  id: id(n),
  ownerId: null,
  source: 'dsld',
  brand: null,
  name,
  category: 'mineral',
  form: 'capsule',
  servingQuantity: 1,
  servingUnit: 'capsule',
  servingWeightG: null,
  barcode: null,
  license: '',
  attribution: '',
  sourceUrl: null,
  ingredients: [],
  ...more
})
const MAGNESIUM = product(1, 'Magnesium', {
  ownerId: 'u',
  source: 'user',
  brand: 'Own',
  ingredients: [
    line('Magnesium', 200, { nutrientCode: 'magnesium', elementalAmount: 200, elementalSource: 'declared' })
  ]
})
const ZINC = product(2, 'Zinc')

interface Kept {
  id: string
  supplementId: string
  schedule: StackSchedule | null
  snooze: number[] | null
  favourite: boolean
  countsTowardTotals: boolean
}
let products: Supplement[]
let stack: Kept[]
let taken: Intake[]
let made: number

const named = (which: string): Supplement => products.find(p => p.id === which) ?? ZINC
const stackOn = (date: string): StackItem[] =>
  stack.map(k => ({
    ...k,
    active: true,
    supplement: named(k.supplementId),
    today: {
      doses: (k.schedule?.times ?? []).map(time => ({
        time,
        servings: k.schedule?.servings ?? 1,
        taken: taken.some(i => i.supplementId === k.supplementId && i.date === date && i.scheduledTime === time)
      })),
      intakeCount: 0
    }
  }))
const takenAt = (
  { id: supplementId, name, brand, servingQuantity, servingUnit }: Supplement,
  time: string
): Intake => ({
  id: id(200),
  supplementId,
  date: todayISO(),
  takenAt: '2026-12-15T12:00:00.000Z',
  scheduledTime: time,
  servings: 2,
  countsTowardTotals: true,
  snapshot: { name, brand, servingQuantity, servingUnit }
})
const saved = (which: string, b: SupplementBody): Supplement => ({
  ...product(0, b.name),
  ...b,
  id: which,
  ownerId: 'u',
  source: 'user',
  ingredients: b.ingredients.map(i => line(i.name, i.amount ?? 0, { ...i, form: null }))
})

const serve = () =>
  serveFood({
    'food.me.get': () => ({ user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} } }),
    'food.stack.list': ({ date }: { date: string }) => ({ items: stackOn(date) }),
    'food.stack.add': (b: Omit<Kept, 'id'>) => {
      stack = [...stack, { ...b, id: id(100 + ++made) }]
      return { item: { id: id(100 + made) } }
    },
    'food.stack.update': (b: Kept) => {
      stack = stack.map(k => (k.id === b.id ? { ...k, ...b } : k))
      return { ok: true }
    },
    'food.stack.remove': ({ id: which }: { id: string }) => {
      stack = stack.filter(k => k.id !== which)
      return { ok: true }
    },
    'food.intakes.list': () => ({ items: taken }),
    'food.intakes.take': (b: Pick<Intake, 'supplementId' | 'date' | 'scheduledTime' | 'servings'>) => {
      const intake = { ...takenAt(named(b.supplementId ?? ''), ''), ...b, id: id(200 + ++made) }
      taken = [intake, ...taken]
      return { intake }
    },
    'food.intakes.remove': ({ id: which }: { id: string }) => {
      taken = taken.filter(i => i.id !== which)
      return { ok: true }
    },
    'food.supplements.compounds': () => ({
      items: [
        { id: 'mg-citrate', name: 'Magnesium citrate', formula: 'C6H6MgO7', nutrient: 'magnesium', fraction: 0.16 }
      ]
    }),
    'food.supplements.search': () => ({ items: [ZINC] }),
    'food.supplements.get': ({ id: which }: { id: string }) => ({ supplement: named(which) }),
    'food.supplements.create': (b: SupplementBody) => {
      const supplement = saved(id(300 + ++made), b)
      products = [...products, supplement]
      return { supplement }
    },
    'food.supplements.update': ({ id: which, ...b }: SupplementBody & { id: string }) => {
      const supplement = saved(which, b)
      products = products.map(p => (p.id === which ? supplement : p))
      return { supplement }
    },
    'food.supplements.remove': ({ id: which }: { id: string }) => {
      stack = stack.filter(k => k.supplementId !== which)
      return { ok: true }
    }
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = (path = '/food/supplements') =>
  screen.open(path, { '/food/supplements': <Supplements />, '/food/supplements/:id': <SupplementEdit /> })

beforeEach(() => {
  products = [MAGNESIUM, ZINC]
  stack = [
    {
      id: id(100),
      supplementId: MAGNESIUM.id,
      schedule: { times: ['08:00', '21:00'], days: [], servings: 2 },
      snooze: [15],
      favourite: true,
      countsTowardTotals: false
    }
  ]
  taken = []
  made = 0
  s = serve()
})

describe('a dose', () => {
  it('is taken for its time, and Undo takes it back', async () => {
    await open()
    await screen.tap('Take', 1) // the one at 21:00
    await screen.until(() => expect(screen.said()).toBe('Marked as taken'))
    expect(s.sent('food.intakes.take')).toMatchObject([
      { supplementId: MAGNESIUM.id, date: todayISO(), scheduledTime: '21:00', servings: 2 }
    ])
    await screen.until(() => expect(screen.page()).toContain('Dose taken'))
    await screen.tap('Undo')
    await screen.until(() => expect(taken).toEqual([]))
    await screen.until(() => expect(screen.page()).not.toContain('Dose taken'))
  })

  // The server answers before the second tap of a double tap, 40 to 300 ms after the first: waiting
  // for the answer alone would take that one as a dose of its own.
  const doubleTap = async (name: string, nth = 0) => {
    const el = await screen.get(name, nth)
    await screen.tap(name, nth)
    await screen.until(() => expect(screen.said()).toBe('Marked as taken'))
    await act(async () => new Promise(r => setTimeout(r, 200)))
    await act(async () => el.click())
    await act(async () => new Promise(r => setTimeout(r, 100)))
  }

  it('without a set time is taken once by a double tap, and again by a tap after it', async () => {
    stack = stack.map(k => ({ ...k, schedule: null }))
    await open()
    await doubleTap('Take')
    expect(taken).toHaveLength(1)
    await screen.tap('Take')
    await screen.until(() => expect(taken).toHaveLength(2))
    expect(taken.map(i => i.scheduledTime)).toEqual([null, null])
  })

  it('taken by a double tap in the list leaves the next one of the day open', async () => {
    await open()
    await doubleTap('Take', 2) // below the two that are due
    expect(taken.map(i => i.scheduledTime)).toEqual(['08:00'])
  })

  it('taken by a double tap in the sheet keeps it open, so that nothing under it is tapped', async () => {
    await open()
    await screen.tap(/^MagnesiumOwn/)
    await doubleTap('Take now')
    expect(taken).toHaveLength(1)
    expect(screen.sheet()).not.toBeNull()
    await screen.until(() => expect(screen.sheet()).toBeNull())
    expect(taken).toHaveLength(1)
  })

  it('of one supplement does not hold up the next one', async () => {
    stack = stack.flatMap(k => [
      { ...k, schedule: null },
      { ...k, id: id(101), supplementId: ZINC.id, schedule: null }
    ])
    await open()
    const [first, second] = [await screen.get('Take'), await screen.get('Take', 1)]
    await act(async () => {
      first.click()
      second.click()
    })
    await screen.until(() => expect(new Set(taken.map(i => i.supplementId))).toEqual(new Set([MAGNESIUM.id, ZINC.id])))
  })

  it('that did not go through is still to take', async () => {
    await open()
    await screen.get('Take')
    s.online = false
    await screen.tap('Take')
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    expect(screen.page()).not.toContain('Dose taken')
    expect(await screen.can('Take')).toBe(true)
  })

  it('taken from the product’s sheet counts as the next one due', async () => {
    await open()
    await screen.tap(/^MagnesiumOwn/)
    await screen.tap('Take now')
    await screen.until(() => expect(screen.sheet()).toBeNull())
    expect(taken).toMatchObject([{ scheduledTime: '08:00', servings: 2 }])
  })

  it('that fails from the sheet leaves it open with what was changed', async () => {
    await open()
    await screen.tap(/^MagnesiumOwn/)
    await screen.tap('Remove 21:00')
    await screen.tap('Increase Servings per dose')
    s.fail('food.intakes.take', 500)
    await screen.tap('Take now')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(screen.has('Remove 21:00')).toBe(false)
    expect(await screen.value('Servings per dose')).toBe('3')
    // one taken elsewhere meanwhile is taken: nothing is left to do here
    s.fail('food.intakes.take', 409, 'already_taken')
    taken = [takenAt(MAGNESIUM, '08:00')]
    await screen.tap('Take now')
    await screen.until(() => expect(screen.said()).toBe('Already taken for this time'))
    await screen.until(() => expect(screen.sheet()).toBeNull())
    await screen.until(() => expect(screen.page()).toContain('Dose taken'))
  })
})

describe('a product', () => {
  it('found in the catalogue is added with its times and days', async () => {
    await open()
    await screen.tap('Find a supplement')
    await screen.tap(/^Zinc/)
    await screen.tap('Add time')
    await screen.pick('Time', '07:30')
    await screen.tap('Monday')
    await screen.tap('Thursday')
    await screen.tap('Add to your supplements', 1) // the first opens this part
    await screen.until(() => expect(screen.said()).toBe('Added to your supplements'))
    expect(s.sent('food.stack.add')).toMatchObject([
      {
        supplementId: ZINC.id,
        schedule: { times: ['07:30'], days: [1, 4], servings: 1 },
        countsTowardTotals: true,
        favourite: false
      }
    ])
    await screen.get(/^Zinc.*07:30/)
  })

  it('gets other times, and a save that fails keeps them in the sheet', async () => {
    await open()
    await screen.tap(/^MagnesiumOwn/)
    await screen.tap('Remove 21:00')
    await screen.pick('Time', '09:15')
    s.online = false
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    expect(await screen.value('Time')).toBe('09:15')
    s.online = true
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    await screen.until(() => expect(screen.sheet()).toBeNull())
    // what was not touched is as it was
    expect(stack).toEqual([
      {
        id: id(100),
        supplementId: MAGNESIUM.id,
        schedule: { times: ['09:15'], days: [], servings: 2 },
        snooze: [15],
        favourite: true,
        countsTowardTotals: false
      }
    ])
  })

  it('removed comes back with Undo as it was', async () => {
    const was = stack.map(k => ({ ...k, id: '' }))
    await open()
    await screen.tap(/^MagnesiumOwn/)
    await screen.tap('Remove from your supplements')
    await screen.until(() => expect(screen.said()).toBe('Magnesium left your supplements'))
    expect(stack).toEqual([])
    await screen.tap('Undo')
    await screen.get(/^MagnesiumOwn/)
    expect(stack.map(k => ({ ...k, id: '' }))).toEqual(was)
  })
})

describe('a product of your own', () => {
  it('typed from its label is saved line by line, and opens to be added', async () => {
    await open('/food/supplements/new')
    expect(await screen.can('Save')).toBe(false)
    await screen.type('Name', 'Night mix')
    await screen.type('Serving size', '2')
    await screen.type('Protein', '1.5')
    await screen.type('Ingredient', 'Zinc')
    await screen.type('Amount', '12.5')
    await screen.tap('Add an ingredient')
    await screen.type('Ingredient', 'Lemon balm', 1)
    await screen.type('Amount', '300', 1)
    await screen.tap('Counts as: Pick a nutrient')
    await screen.tap('Another ingredient, not counted')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(s.sent('food.supplements.create')).toEqual([
      {
        name: 'Night mix',
        brand: null,
        category: 'other',
        form: 'capsule',
        servingQuantity: 2,
        servingUnit: 'capsule',
        servingWeightG: null,
        barcode: null,
        ingredients: [
          {
            name: 'Protein',
            amount: 1.5,
            unit: 'g',
            amountBasis: 'nutrient',
            nutrientCode: 'protein',
            compoundId: null
          },
          { name: 'Zinc', amount: 12.5, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'zinc', compoundId: null },
          {
            name: 'Lemon balm',
            amount: 300,
            unit: 'mg',
            amountBasis: 'ingredient',
            nutrientCode: null,
            compoundId: null
          }
        ]
      }
    ])
    // back on the list, its sheet is open
    await screen.until(() => expect(screen.sheet()).toContain('Night mix'))
    await screen.tap('Add to your supplements', 1)
    await screen.get(/^Night mix/)
  })

  it('a save that fails keeps what was typed', async () => {
    await open(`/food/supplements/${MAGNESIUM.id}`)
    await screen.type('Brand', 'Better')
    await screen.type('Amount', '250')
    s.online = false
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    s.online = true
    s.fail('food.supplements.update', 500)
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Brand')).toBe('Better')
    expect(await screen.value('Amount')).toBe('250')
    s.fail('food.supplements.update', null)
    // what was taken before keeps the old label
    await screen.tap('Correct past doses')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(s.sent('food.supplements.update')).toMatchObject([
      {
        id: MAGNESIUM.id,
        name: 'Magnesium',
        brand: 'Better',
        correctTaken: false,
        ingredients: [{ name: 'Magnesium', amount: 250, unit: 'mg', nutrientCode: 'magnesium' }]
      }
    ])
  })

  it('is deleted after a question, and stays when that fails', async () => {
    await open(`/food/supplements/${MAGNESIUM.id}`)
    s.fail('food.supplements.remove', 500)
    await screen.tap('Delete', 1) // the first is the line's
    await screen.tap('Delete')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Name')).toBe('Magnesium')
    s.fail('food.supplements.remove', null)
    await screen.tap('Delete', 1)
    await screen.tap('Delete')
    await screen.until(() => expect(screen.said()).toBe('Deleted'))
    expect(screen.at()).toBe('/food/supplements')
    await screen.until(() => expect(screen.page()).toContain('No supplements yet'))
  })
})
