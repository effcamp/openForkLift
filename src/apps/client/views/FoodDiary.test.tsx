// @vitest-environment happy-dom
// Logging a food and changing what was logged, from the screens a person does it on (FoodAdd and the
// diary, Food), against a diary that keeps what it is sent. A write that is refused leaves the sheet
// as it was; one without a connection waits on this device and is sent once.
import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DiaryEntry, Food as FoodItem } from '@forklift/contract/food/types'
import { BROKE, OFFLINE, foodScreen, serveFood, type Procedures } from '../test/utils/food-screen.tsx'
import { Refuse } from '../test/utils/food-server.ts'
import { aDay, aFood, anEntry, id } from '../test/utils/food-fixtures.ts'
import Food from './Food.tsx'
import FoodAdd from './FoodAdd.tsx'

const DATE = '2026-12-15'
const OATS = aFood(1, 'Oats', { last: { amount: 60, unit: 'g' } })
const RICE = aFood(2, 'Rice')
const foods: FoodItem[] = [OATS, RICE]

let entries: DiaryEntry[]
let energyUnit: 'kcal' | 'kj'
const find = (entry: string) => {
  const e = entries.find(x => x.id === entry)
  if (!e) throw new Error(`no entry ${entry}`)
  return e
}
const serve = (more: Procedures = {}) =>
  serveFood({
    'food.diary.day': ({ date }: { date: string }) => aDay(date, entries),
    'food.diary.add': (e: { foodId: string; amount: number; date: string; mealSlot: string }) => {
      const food = foods.find(f => f.id === e.foodId) ?? RICE
      const entry = anEntry(100 + entries.length, food, e.amount, { date: e.date, mealSlot: e.mealSlot })
      entries = [...entries, entry]
      return { entry }
    },
    'food.diary.update': ({ id: which, ...patch }: { id: string } & Partial<DiaryEntry>) => {
      entries = entries.map(e => (e.id === which ? { ...e, ...patch } : e))
      return { entry: find(which) }
    },
    'food.diary.copy': async (c: { fromDate: string; toDate: string; fromMeal?: string; toMeal?: string }) => {
      await new Promise(r => setTimeout(r, 40))
      const made = entries
        .filter(e => e.date === c.fromDate && (!c.fromMeal || e.mealSlot === c.fromMeal))
        .map((e, i) => ({ ...e, id: id(200 + entries.length + i), date: c.toDate }))
      entries = [...entries, ...made]
      return { entries: made }
    },
    'food.diary.remove': ({ id: which }: { id: string }) => {
      entries = entries.filter(e => e.id !== which)
      return { ok: true }
    },
    'food.targets.get': () => ({ current: null, base: null, day: { training: null, delta: 0 }, history: [] }),
    'food.foods.recent': () => ({ items: [OATS] }),
    'food.foods.recentSearches': () => ({ items: [] }),
    'food.foods.search': () => ({ items: [RICE], page: 1, hasMore: false }),
    'food.favourites.list': () => ({ items: [] }),
    'food.servings.list': () => ({ items: [] }),
    'food.savedMeals.list': () => ({ items: [] }),
    'food.stack.list': () => ({ items: [] }),
    'food.intakes.list': () => ({ items: [] }),
    'food.me.get': () => ({ user: { id: 'u', energyUnit, unitSystem: 'metric', settings: {} } }),
    ...more
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = (path: string) => screen.open(path, { '/food': <Food />, '/food/add': <FoodAdd /> })

beforeEach(() => {
  entries = []
  energyUnit = 'kcal'
  s = serve()
})

describe('adding a food', () => {
  const add = () => open(`/food/add?meal=lunch&date=${DATE}`)

  it('logs the amount typed into the meal picked, stays in the list, and back shows it on the day', async () => {
    await add()
    await screen.tap(/^Oats/)
    expect(await screen.value('Amount')).toBe('60') // as last time
    await screen.type('Amount', '85.5')
    await screen.tap('Dinner')
    await screen.tap('Log')
    await screen.until(() => expect(screen.said()).toBe('Logged Oats · Dinner'))
    expect(s.sent('food.diary.add')).toEqual([
      { date: DATE, mealSlot: 'dinner', foodId: OATS.id, amount: 85.5, unit: 'g', sourceKind: 'recent' }
    ])
    await screen.until(() => expect(screen.sheet()).toBeNull())
    expect(screen.at()).toContain('/food/add')
    await screen.tap('Food')
    expect(screen.at()).toBe(`/food?date=${DATE}`)
    await screen.tap(/^Dinner 1 food/)
    await screen.get(/^Oats85.5 g/)
  })

  it('keeps the search and offers the new amount in it, until it is undone', async () => {
    await add()
    await screen.type('Search foods', 'rice')
    await screen.tap(/^Rice/)
    await screen.type('Amount', '180')
    await screen.tap('Log')
    await screen.until(() => expect(entries).toMatchObject([{ amount: 180 }]))
    await screen.get('Log Rice, 180 g')
    expect(await screen.value('Search foods')).toBe('rice')
    // not asked again: the rows would move
    expect(s.calls.filter(c => c.path === 'food.foods.search')).toHaveLength(1)
    await screen.tap('Undo')
    await screen.until(() => expect(entries).toEqual([]))
    await screen.get('Log Rice, 100 g')
  })

  it('Recent offers the amount just logged, until it is undone', async () => {
    await add()
    await screen.tap(/^Oats/)
    await screen.type('Amount', '85')
    await screen.tap('Log')
    await screen.get('Log Oats, 85 g')
    await screen.tap('Undo')
    await screen.get('Log Oats, 60 g')
    expect(s.calls.filter(c => c.path === 'food.foods.recent')).toHaveLength(1)
  })

  it('a row’s + logs what the search says it was logged at last', async () => {
    const last = { amount: 180, unit: 'g', mealSlot: 'lunch' }
    s = serve({ 'food.foods.search': () => ({ items: [{ ...RICE, last }], page: 1, hasMore: false }) })
    await add()
    await screen.type('Search foods', 'rice')
    await screen.tap('Log Rice, 180 g')
    await screen.until(() => expect(entries).toMatchObject([{ amount: 180, mealSlot: 'lunch' }]))
    expect(s.sent('food.diary.add')).toMatchObject([{ sourceKind: 'recent' }])
  })

  it('a portion of one’s own that was forgotten is not offered', async () => {
    const last = { amount: 1, unit: 'serving:gone' }
    s = serve({ 'food.foods.search': () => ({ items: [{ ...RICE, last }], page: 1, hasMore: false }) })
    await add()
    await screen.type('Search foods', 'rice')
    await screen.get('Log Rice, 100 g')
    expect(screen.page()).not.toContain('1 × ')
  })

  it('logs into the meal picked on the page, one after the other', async () => {
    await add()
    await screen.tap('Dinner')
    await screen.until(() => expect(screen.page()).toContain('Add to Dinner'))
    await screen.tap('Log Oats, 60 g')
    await screen.until(() => expect(screen.said()).toBe('Logged Oats · Dinner'))
    await screen.tap('Log Oats, 60 g')
    await screen.until(() => expect(entries).toHaveLength(2))
    expect(entries.map(e => e.mealSlot)).toEqual(['dinner', 'dinner'])
    expect(screen.at()).toContain('/food/add')
  })

  it('one that fails keeps the sheet with what was typed, to send again', async () => {
    await add()
    await screen.tap(/^Oats/)
    await screen.type('Amount', '90')
    s.fail('food.diary.add', 500)
    await screen.tap('Log')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Amount')).toBe('90')
    expect(entries).toEqual([])
    s.fail('food.diary.add', null)
    await screen.tap('Log')
    await screen.until(() => expect(entries).toMatchObject([{ amount: 90, mealSlot: 'lunch' }]))
    await screen.until(() => expect(screen.sheet()).toBeNull())
  })

  it('without a connection it waits on the day, and is sent once when the connection is back', async () => {
    await add()
    await screen.get(/^Oats/)
    s.online = false
    await screen.tap(/^Oats/)
    await screen.type('Amount', '75')
    await screen.tap('Log')
    await screen.until(() => expect(screen.said()).toBe('Logged Oats · Lunch'))
    await screen.tap('Food')
    await screen.until(() => expect(screen.page()).toContain('Waiting to send: 1.'))
    await screen.tap(/^Lunch 1 food/)
    await screen.get(/^OatsWaiting to send/)
    s.online = true
    await screen.online()
    await screen.online()
    await screen.get(/^Oats75 g/)
    await screen.until(() => expect(screen.page()).not.toContain('Waiting to send'))
    expect(s.sent('food.diary.add')).toMatchObject([{ date: DATE, mealSlot: 'lunch', foodId: OATS.id, amount: 75 }])
  })

  it('one that waited and is then refused stays to be read, with its amount', async () => {
    await add()
    await screen.get(/^Oats/)
    s.online = false
    await screen.tap(/^Oats/)
    await screen.type('Amount', '75')
    await screen.tap('Log')
    await screen.until(() => expect(screen.said()).toBe('Logged Oats · Lunch'))
    await screen.tap('Food')
    await screen.until(() => expect(screen.page()).toContain('Waiting to send: 1.'))
    s.fail('food.diary.add', 404, 'not_found')
    s.online = true
    await screen.online()
    await screen.until(() => expect(screen.page()).toContain('Oats: 75 g · Lunch · Tue 15 Dec'))
    await screen.until(() => expect(screen.page()).not.toContain('Waiting to send'))
    await screen.tap('OK')
    await screen.until(() => expect(screen.page()).not.toContain('Oats: 75 g'))
  })
})

describe('changing what was logged', () => {
  const day = async () => {
    await open(`/food?date=${DATE}`)
    await screen.tap(/^Lunch 2 foods/)
  }
  beforeEach(() => {
    entries = [anEntry(10, OATS, 60), anEntry(11, RICE, 150)]
  })

  it('saves another amount in another meal, and leaves the rest alone', async () => {
    await day()
    await screen.tap(/^Rice/)
    expect(await screen.value('Amount')).toBe('150')
    await screen.type('Amount', '200')
    await screen.tap('Dinner')
    await screen.tap('Save')
    await screen.until(() => expect(screen.sheet()).toBeNull())
    expect(s.sent('food.diary.update')).toEqual([{ id: id(11), amount: 200, unit: 'g', mealSlot: 'dinner' }])
    await screen.tap(/^Dinner 1 food/)
    await screen.get(/^Rice200 g/)
    await screen.get(/^Oats60 g/)
  })

  it('one that fails keeps the sheet with what was typed', async () => {
    await day()
    await screen.tap(/^Rice/)
    await screen.type('Amount', '210')
    s.fail('food.diary.update', 500)
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Amount')).toBe('210')
    expect(find(id(11)).amount).toBe(150)
  })

  it('without a connection it shows at once, and is sent when the connection is back', async () => {
    await day()
    await screen.get(/^Rice/)
    s.online = false
    await screen.tap(/^Rice/)
    await screen.type('Amount', '180')
    await screen.tap('Save')
    await screen.until(() => expect(screen.sheet()).toBeNull())
    await screen.until(() => expect(screen.page()).toContain('Waiting to send: 1.'))
    await screen.get(/^Rice180 g/)
    expect(find(id(11)).amount).toBe(150)
    s.online = true
    await screen.online()
    await screen.until(() => expect(find(id(11)).amount).toBe(180))
    await screen.until(() => expect(screen.page()).not.toContain('Waiting to send'))
    await screen.get(/^Rice180 g/)
  })

  it('a quick entry takes its numbers again, in kJ', async () => {
    energyUnit = 'kj'
    const quick = { source: 'custom', basisUnit: 'serving' as const, nutrients: { energy: 500, protein: 20 } }
    entries.push(
      anEntry(12, RICE, 1, {
        foodId: null,
        name: 'Lunch out',
        unit: 'serving',
        nutrients: { energy: 500, protein: 20 },
        snapshot: quick
      })
    )
    await open(`/food?date=${DATE}`)
    await screen.tap(/^Lunch 3 foods/)
    await screen.tap(/^Lunch out/)
    await screen.tap('More for Lunch out')
    await screen.tap('Edit')
    await screen.until(async () => expect(await screen.value('kJ')).toBe('2092'))
    await screen.type('kJ', '2500')
    expect(await screen.value('kJ')).toBe('2500')
    await screen.tap('Save')
    await screen.until(() => expect(screen.sheet()).toBeNull())
    const [sent] = s.sent('food.diary.update') as [{ custom: { nutrients: Record<string, number> } }]
    expect(sent.custom.nutrients.energy).toBeCloseTo(2500 / 4.184, 1)
    expect(sent.custom.nutrients.protein).toBe(20)
  })

  it('deletes one, and Undo logs it again as it was', async () => {
    await day()
    await screen.tap(/^Rice/)
    await screen.tap('More for Rice')
    await screen.tap('Delete')
    await screen.until(() => expect(screen.said()).toBe('Deleted'))
    expect(entries.map(e => e.name)).toEqual(['Oats'])
    expect(screen.has(/^Rice/)).toBe(false)
    await screen.tap('Undo')
    await screen.get(/^Rice150 g/)
    expect(entries).toMatchObject([{ name: 'Oats' }, { name: 'Rice', amount: 150, mealSlot: 'lunch', date: DATE }])
  })

  describe('Undo of a recipe', () => {
    const portion = { source: 'recipe', basisUnit: 'serving' as const, nutrients: { energy: 180 } }
    const logged = (more: Partial<DiaryEntry> = {}) =>
      anEntry(12, RICE, 1, {
        foodId: null,
        recipeId: id(50),
        name: 'Chili',
        unit: 'serving',
        nutrients: { energy: 180 },
        snapshot: portion,
        ...more
      })
    /** What a portion of the recipe has by now, and what remaking it gives. */
    let now: number
    let remade: number | null
    beforeEach(() => {
      now = 180
      remade = null
      s = serve({
        'food.diary.add': (e: { recipeId?: string; snapshot?: { nutrients: { energy: number } } }) => {
          const energy = e.recipeId ? now : (e.snapshot?.nutrients.energy ?? 0)
          const entry = logged({ id: id(100 + s.calls.length), recipeId: e.recipeId ?? null, nutrients: { energy } })
          entries = [...entries, entry]
          return { entry }
        },
        'food.diary.update': ({ id: which }: { id: string }) => {
          if (remade === null) throw new Refuse(404, 'not_found')
          const nutrients = { energy: remade }
          entries = entries.map(e => (e.id === which ? { ...e, nutrients } : e))
          return { entry: find(which) }
        }
      })
    })
    const undo = async () => {
      await open(`/food?date=${DATE}`)
      await screen.tap(/^Lunch/)
      await screen.tap(/^Chili/)
      await screen.tap('More for Chili')
      await screen.tap('Delete')
      await screen.tap('Undo')
      await screen.get(/^Chili/)
      await act(async () => new Promise(r => setTimeout(r, 50)))
    }
    const RECIPE = id(50)
    const made = {
      servings: 1,
      cookedWeightG: null,
      ingredients: [
        { foodId: null, amount: 80, unit: 'g', name: 'Bar', brand: null, snapshot: { ...portion, foodId: OATS.id } }
      ]
    }

    it.each([
      ['is logged from the recipe when that is as it was', 180, null, false, RECIPE],
      ['keeps its numbers when the recipe changed since', 150, null, false, null],
      ['is made again as it was that day, a deleted food too', 150, 180, true, RECIPE],
      ['keeps its numbers when it can not be made again', 150, null, true, null]
    ])('%s', async (_, energy, again, differently, recipeId) => {
      now = energy
      remade = again
      entries = [logged(differently ? { snapshot: { ...portion, made } } : {})]
      await undo()
      await screen.until(() => expect(entries).toMatchObject([{ nutrients: { energy: 180 }, recipeId }]))
      const recipe = { ingredients: [{ foodId: OATS.id, amount: 80, unit: 'g' }] }
      expect(s.sent('food.diary.update')).toMatchObject(again ? [{ recipe }] : [])
    })
  })

  it('says why a delete did not go through, and keeps the food', async () => {
    await day()
    s.fail('food.diary.remove', 500)
    await screen.tap(/^Rice/)
    await screen.tap('More for Rice')
    await screen.tap('Delete')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    await screen.get(/^Rice150 g/)
  })
})

describe('the day before again', () => {
  beforeEach(async () => {
    await new Promise(r => setTimeout(r, 700)) // the copy of the test before counts as just made until then
    entries = [
      anEntry(10, OATS, 60, { date: '2026-12-14' }),
      anEntry(11, RICE, 150, { date: '2026-12-14', mealSlot: 'dinner' })
    ]
  })
  const here = () => entries.filter(e => e.date === DATE)

  it.each([
    ['Repeat the day before · 2 foods', 'Copied 2 foods', 2],
    [/^Same as the day before/, 'Copied 1 food', 1]
  ])('“%s” tapped twice copies once', async (name, said, n) => {
    await open(`/food?date=${DATE}`)
    await screen.tap(/^Lunch/)
    const el = await screen.get(name)
    await act(async () => {
      el.click()
      el.click()
    })
    await act(async () => el.click())
    await screen.until(() => expect(screen.said()).toBe(said))
    await act(async () => new Promise(r => setTimeout(r, 100)))
    expect(here()).toHaveLength(n)
    await screen.tap('Undo')
    await screen.until(() => expect(here()).toHaveLength(0))
  })

  it('copies again when it is asked for later, on purpose', async () => {
    await open(`/food?date=${DATE}`)
    await screen.tap(/^Repeat the day before/)
    await screen.until(() => expect(screen.said()).toBe('Copied 2 foods'))
    await act(async () => new Promise(r => setTimeout(r, 700)))
    await screen.tap('Food options')
    await screen.tap('Copy all of the day before')
    await screen.until(() => expect(here()).toHaveLength(4))
  })
})

it('says it could not load a day it has never seen, and reads it once there is a connection', async () => {
  entries = [anEntry(10, OATS, 60)]
  s.online = false
  await open(`/food?date=${DATE}`)
  await screen.until(() => expect(screen.page()).toContain(OFFLINE))
  s.online = true
  await screen.tap('Try again')
  await screen.get(/^Lunch 1 food/)
})
