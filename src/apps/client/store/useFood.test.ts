// @vitest-environment happy-dom
// The diary over a server that comes and goes: a day starts from the copy on this device, food
// logged without a connection waits on top of it and is sent once, with the same key; and a write
// asks for what it changed again, in one request.
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeServer, Refuse } from '../test/utils/food-server.ts'
import { answered } from '../test/utils/trpc.ts'
import { _forgetDays, keptDay } from '../lib/food-days.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { dayQuery } from '../lib/food-queries.ts'
import { diary, flushOutbox, patchMe, useFood, useFoodDay, type FoodDay } from './useFood.ts'
import type { DiaryDay, DiaryEntry, NewEntry } from '@forklift/contract/food/types'

const D = '2026-12-14'
const YESTERDAY = '2026-12-13'
const egg: NewEntry = {
  date: D,
  mealSlot: 'breakfast',
  foodId: 'f1',
  amount: 1,
  unit: 'serving',
  sourceKind: 'search'
}
interface Logged {
  id: string
  date: string
  name: string
}
const dayOf = (date: string, logged: Logged[]): DiaryDay =>
  ({
    date,
    meals: [
      {
        id: 'breakfast',
        name: 'Breakfast',
        subtotal: { totals: {} },
        entries: logged
          .filter(e => e.date === date)
          .map(e => ({ ...e, mealSlot: 'breakfast', amount: 1, unit: 'serving', nutrients: {}, snapshot: {} }))
      }
    ],
    drinks: { entries: [], ml: 0 },
    totals: { food: {}, supplements: {}, combined: {} }
  }) as unknown as DiaryDay

function server() {
  const logged: Logged[] = []
  const keys = new Map<string, Logged>()
  /** What goes wrong with the next adds, in order. */
  const failing: (number | 'lost')[] = []
  let n = 0
  const s = fakeServer({
    'food.diary.day': ({ date }: { date: string }) => dayOf(date, logged),
    'food.targets.get': () => ({
      current: { energy: 2200 },
      base: null,
      day: { training: null, delta: 0 },
      history: []
    }),
    'food.diary.add': ({ key, date, foodId }: { key: string; date: string; foodId: string }) => {
      if (foodId === 'gone') throw new Refuse(404, 'not_found')
      const no = failing.shift()
      if (no && no !== 'lost') throw new Refuse(no, no === 409 ? 'in_progress' : null)
      const entry = keys.get(key) ?? { id: `e${++n}`, date, name: 'Egg' }
      if (!keys.has(key)) logged.push(entry)
      keys.set(key, entry)
      if (no === 'lost') throw new TypeError('Failed to fetch') // saved, and the answer never arrived
      return { entry }
    },
    'food.diary.update': ({ id }: { id: string }) => ({ entry: logged.find(e => e.id === id) }),
    'food.diary.remove': ({ id }: { id: string }) => {
      const i = logged.findIndex(e => e.id === id)
      if (i < 0) throw new Refuse(404, 'not_found')
      logged.splice(i, 1)
      return { ok: true }
    },
    'food.me.update': () => ({ user: { id: 'u', energyUnit: 'kj', unitSystem: 'metric', settings: {} } })
  })
  return Object.assign(s, { logged, failing })
}

let root: Root
let seen: FoodDay
const saw = (d: FoodDay) => {
  seen = d
}
const Day = ({ date }: { date: string }) => {
  saw(useFoodDay(date))
  return null
}
/** Puts a day on screen and waits for the server's answer, or for its absence. */
async function show(date = D) {
  root = createRoot(document.createElement('div'))
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Day, { date })))
  })
  await settled()
}
const settled = () =>
  act(async () => {
    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0), { timeout: 3000 })
    await answered() // the screen hears of an answer on the next tick
  })
/** Does something as the person would, and lets the screen follow. */
const doing = (what: () => Promise<unknown>) =>
  act(async () => {
    await what()
    await answered()
  })
const names = () => seen.day?.meals[0]?.entries.map(e => e.name)
const ids = () => seen.day?.meals[0]?.entries.map(e => e.id)

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(() => {
  act(() => root?.unmount())
  queryClient.clear()
  useFood.setState({ outbox: [], refused: [] })
  localStorage.clear()
  _forgetDays()
  vi.unstubAllGlobals()
})

describe('a day', () => {
  it('is read with its targets in one request, and kept on this device', async () => {
    const s = server()
    await show()
    expect(s.requests).toBe(1)
    expect(s.asked().toSorted()).toEqual(['food.diary.day', 'food.targets.get'])
    expect(seen).toMatchObject({ targets: { energy: 2200 }, targetsKnown: true, error: null })
    expect(keptDay(D)?.day?.date).toBe(D)
    expect(keptDay(D)?.info?.current).toEqual({ energy: 2200 })
  })
  it('opens from the copy on this device without a connection, and says so', async () => {
    const s = server()
    s.logged.push({ id: 'e0', date: D, name: 'Porridge' })
    await show()
    act(() => root.unmount())
    queryClient.clear()
    _forgetDays() // as after a restart: from storage
    s.online = false
    await show()
    expect(names()).toEqual(['Porridge'])
    expect(seen.targets).toEqual({ energy: 2200 })
    expect(seen.error).toMatch(/offline/)
  })
  it('asks again after a restart, however new the copy on this device is', async () => {
    const s = server()
    await show()
    act(() => root.unmount())
    queryClient.clear()
    _forgetDays()
    s.logged.push({ id: 'e0', date: D, name: 'Porridge' }) // logged, and the app closed before it read the day
    await show()
    expect(names()).toEqual(['Porridge'])
  })
  it('does not call targets it could not read "none"', async () => {
    const s = server()
    s.online = false
    await show()
    expect(seen).toMatchObject({ day: null, targets: null, targetsKnown: false })
    expect(seen.error).toMatch(/Could not reach/)
  })
})

describe('logging food', () => {
  it('asks for the day again, and not for its targets or a day that did not change', async () => {
    const s = server()
    await show()
    await queryClient.query(dayQuery(YESTERDAY))
    await queryClient.query(trpc.food.targets.get.queryOptions({ date: D }))
    s.asked()
    await doing(() => diary.add(egg))
    expect(names()).toEqual(['Egg'])
    expect(s.asked()).toEqual(['food.diary.add', 'food.diary.day'])
  })
  it('without a connection shows it as waiting, and sends it once with the same key', async () => {
    const s = server()
    await show()
    s.online = false
    let e!: DiaryEntry
    await doing(async () => {
      e = await diary.add(egg, 'Egg')
    })
    expect(e.id).toMatch(/^pending:/)
    expect(names()).toEqual(['Egg'])
    expect(JSON.parse(localStorage.getItem('forklift_food_outbox') ?? '[]')).toHaveLength(1)

    s.online = true
    s.calls.length = 0
    await doing(() => flushOutbox())
    expect(useFood.getState().outbox).toEqual([])
    expect(s.logged).toHaveLength(1)
    expect(ids()).toEqual(['e1'])
    expect(s.calls[0]?.input.key).toBe(e.id.replace('pending:', ''))
  })
  it('sends what waits as soon as a day is answered', async () => {
    const s = server()
    s.online = false
    await doing(() => diary.add(egg, 'Egg'))
    s.online = true
    await show()
    await doing(() => flushOutbox())
    expect(s.logged).toHaveLength(1)
    expect(useFood.getState().outbox).toEqual([])
    expect(ids()).toEqual(['e1'])
  })
  it.each([500, 429, 409])('keeps it waiting when the server fails once with a %i, and logs it once', async status => {
    const s = server()
    await show()
    s.online = false
    await doing(() => diary.add(egg, 'Egg'))
    s.online = true
    s.failing.push(status)
    await doing(() => flushOutbox())
    expect(s.logged).toEqual([])
    expect(names()).toEqual(['Egg'])
    expect(JSON.parse(localStorage.getItem('forklift_food_outbox') ?? '[]')).toHaveLength(1)
    expect(useFood.getState().refused).toEqual([])
    await doing(() => flushOutbox())
    expect(s.logged).toHaveLength(1)
    expect(ids()).toEqual(['e1'])
    expect(useFood.getState().outbox).toEqual([])
  })
  it('one that keeps failing does not hold up the next, and is tried once each time', async () => {
    const s = server()
    await show()
    s.online = false
    await doing(() => diary.add(egg, 'Bad'))
    await doing(() => diary.add(egg, 'Good'))
    s.online = true
    s.failing.push(500)
    s.calls.length = 0
    await doing(() => flushOutbox())
    expect(s.logged).toHaveLength(1)
    expect(useFood.getState().outbox).toMatchObject([{ name: 'Bad' }])
    expect(s.asked().filter(p => p === 'food.diary.add')).toHaveLength(2)
  })
  it('one the server has, though its answer was lost, is deleted there too when it is deleted here', async () => {
    const s = server()
    await show()
    s.failing.push('lost')
    await doing(() => diary.add(egg, 'Egg'))
    expect(s.logged).toHaveLength(1)
    s.online = false
    await doing(() => diary.remove(seen.day?.meals[0]?.entries.at(-1) as DiaryEntry))
    expect(names()).toEqual([])
    s.online = true
    await doing(() => flushOutbox())
    expect(s.logged).toEqual([])
    expect(useFood.getState().outbox).toEqual([])
    expect(names()).toEqual([])
  })
  it('a change that waited says how old it is; one made now does not', async () => {
    const s = server()
    s.logged.push({ id: 'e0', date: D, name: 'Porridge' })
    await show()
    const e = seen.day?.meals[0]?.entries[0] as DiaryEntry
    await doing(() => diary.update(e, { amount: 2 }))
    s.online = false
    await doing(() => diary.update(e, { amount: 3 }))
    s.online = true
    await doing(() => flushOutbox())
    const sent = s.calls.filter(c => c.path === 'food.diary.update').map(c => c.input)
    expect(sent).toEqual([
      { id: 'e0', amount: 2 },
      { id: 'e0', amount: 3, agoMs: expect.any(Number) as number }
    ])
  })
  it('a change made while an earlier one waits goes together with it', async () => {
    const s = server()
    s.logged.push({ id: 'e0', date: D, name: 'Rolls' })
    await show()
    const e = seen.day?.meals[0]?.entries[0] as DiaryEntry
    const custom = { name: 'California rolls', nutrients: { energy: 500 } }
    s.online = false
    await doing(() => diary.update(e, { custom }))
    s.online = true // and nothing has said so yet
    s.calls.length = 0
    await doing(() => diary.update(e, { mealSlot: 'lunch' }))
    expect(s.calls.filter(c => c.path === 'food.diary.update').map(c => c.input)).toMatchObject([
      { id: 'e0', custom, mealSlot: 'lunch' }
    ])
    expect(useFood.getState().outbox).toEqual([])
  })
  it('Undo still deletes a waiting food that was sent in the meantime', async () => {
    const s = server()
    await show()
    s.online = false
    let e!: DiaryEntry
    await doing(async () => {
      e = await diary.add(egg, 'Egg')
    })
    s.online = true
    await doing(() => flushOutbox())
    expect(s.logged).toHaveLength(1)
    await doing(() => diary.remove(e))
    expect(s.logged).toEqual([])
    expect(names()).toEqual([])
  })
  it('a waiting food taken back is off the day at once, and not on the server after', async () => {
    const s = server()
    await show()
    s.online = false
    await doing(async () => diary.remove(await diary.add(egg, 'Egg')))
    expect(names()).toEqual([])
    s.online = true
    await doing(() => flushOutbox())
    expect(useFood.getState().outbox).toEqual([])
    expect(s.logged).toEqual([])
  })
  it('says which waiting food the server would not take', async () => {
    const s = server()
    await show()
    s.online = false
    await doing(() => diary.add({ ...egg, foodId: 'gone' }, 'Old food'))
    s.online = true
    await doing(() => flushOutbox())
    const kept = [{ name: 'Old food', body: { amount: 1, unit: 'serving' } }]
    expect(useFood.getState()).toMatchObject({ outbox: [], refused: kept })
    expect(names()).toEqual([])
    // still there after a restart, until the person has seen it
    expect(JSON.parse(localStorage.getItem('forklift_food_refused') ?? '[]')).toMatchObject(kept)
    act(() => useFood.getState().clearRefused())
    expect(localStorage.getItem('forklift_food_refused')).toBeNull()
  })
  it('logs several foods and reads the day once', async () => {
    const s = server()
    await show()
    s.asked()
    await doing(() => diary.addMany([egg, egg, egg]))
    expect(names()).toEqual(['Egg', 'Egg', 'Egg'])
    expect(s.asked()).toEqual(['food.diary.add', 'food.diary.add', 'food.diary.add', 'food.diary.day'])
  })
  it('a refusal is said in words a person can read', async () => {
    server()
    await expect(diary.add({ ...egg, foodId: 'gone' })).rejects.toThrow('That is not there any more.')
    expect(useFood.getState().outbox).toEqual([])
  })
})

describe('the units', () => {
  it('follow the answer to a change, and are remembered for the next start', async () => {
    server()
    await doing(() => patchMe({ energyUnit: 'kj' }))
    expect(useFood.getState().prefs.energyUnit).toBe('kj')
    expect(localStorage.getItem('forklift_food_prefs')).toContain('kj')
  })
})

it('a deleted recipe that was made differently comes back made that way', async () => {
  const s = fakeServer({
    'food.diary.add': () => ({ entry: { id: 'e2', date: D, nutrients: {} } }),
    'food.diary.update': () => ({ entry: { id: 'e2', date: D, nutrients: {} } })
  })
  await diary.restore({
    id: 'e1',
    date: D,
    mealSlot: 'dinner',
    recipeId: 'r1',
    foodId: null,
    name: 'Mashed potatoes',
    amount: 1,
    unit: 'serving:portion',
    sourceKind: 'recipe',
    nutrients: {},
    snapshot: {
      made: {
        servings: 4,
        cookedWeightG: null,
        ingredients: [{ foodId: 'potato', name: 'Potato', brand: null, amount: 3, unit: 'serving:p', snapshot: {} }]
      }
    }
  } as unknown as DiaryEntry)
  expect(s.calls.find(c => c.path === 'food.diary.update')?.input).toEqual({
    id: 'e2',
    recipe: { servings: 4, cookedWeightG: null, ingredients: [{ foodId: 'potato', amount: 3, unit: 'serving:p' }] }
  })
})
