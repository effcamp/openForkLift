// @vitest-environment happy-dom
// What a change to food asks again (lib/food-queries.ts, lib/supplement-data.ts): the lists that
// show it and nothing else, and never what goes online or fills a form.
import { QueryObserver, InfiniteQueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeServer, Refuse } from '../test/utils/food-server.ts'
import { queryClient, trpc } from './query.ts'
import {
  ONCE,
  addServing,
  diaryChanged,
  markDuplicate,
  removeServing,
  setFavourite,
  targetsChanged
} from './food-queries.ts'
import { takeDoses, untake } from './supplement-data.ts'
import type { Food, Intake, StackItem } from '@forklift/contract/food/types'

const D = '2026-12-14'
const food = (id: string) => ({ id, name: id }) as Food
const stops: (() => void)[] = []
/** A query on screen. */
const watch = (options: object) => {
  stops.push(new QueryObserver(queryClient, options as never).subscribe(() => {}))
}
const settled = () => vi.waitFor(() => expect(queryClient.isFetching()).toBe(0))
const answers = {
  'food.diary.day': () => ({ meals: [] }),
  'food.diary.gaps': () => ({ items: [] }),
  'food.foods.recent': () => ({ items: [] }),
  'food.foods.get': () => ({ food: food('f1') }),
  'food.foods.barcode': () => ({ status: 'invalid' }),
  'food.foods.search': () => ({ items: [], hasMore: false, page: 1 }),
  'food.foods.markDuplicate': () => ({ food: food('f1') }),
  'food.recipes.list': () => ({ items: [] }),
  'food.targets.get': () => ({ current: null }),
  'food.checkIn.get': () => ({ due: false }),
  'food.stack.list': () => ({ items: [] }),
  'food.intakes.list': () => ({ items: [] }),
  'food.intakes.take': () => ({ intake: { id: 'i' } }),
  'food.intakes.remove': () => ({ ok: true })
}
afterEach(() => {
  stops.splice(0).forEach(f => f())
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('a change to the diary', () => {
  it('asks for the days it touched now, in one request, and for recent foods when next shown', async () => {
    const s = fakeServer(answers)
    watch(trpc.food.diary.gaps.queryOptions({ from: D, to: D }))
    watch(trpc.food.diary.day.queryOptions({ date: D }))
    watch(trpc.food.diary.day.queryOptions({ date: '2026-12-13' }))
    watch(trpc.food.foods.recent.queryOptions())
    watch(trpc.food.targets.get.queryOptions({ date: D }))
    await settled()
    s.asked()
    s.requests = 0
    await diaryChanged(D, D)
    expect(s.asked()).toEqual(['food.diary.gaps', 'food.diary.day'])
    expect(s.requests).toBe(1)
    // not moved under the finger now, but asked the next time it opens
    expect(queryClient.getQueryState(trpc.food.foods.recent.queryKey())?.isInvalidated).toBe(true)
  })
})

describe('a change to your foods', () => {
  it('asks for the lists again, not for a lookup or the food open in a form', async () => {
    const s = fakeServer(answers)
    watch(trpc.food.foods.get.queryOptions({ id: 'f1' }, ONCE))
    watch(trpc.food.foods.barcode.queryOptions({ code: '4006381333931' }, ONCE))
    watch(trpc.food.recipes.list.queryOptions())
    // the key of useFoodPages
    stops.push(
      new InfiniteQueryObserver(queryClient, {
        queryKey: [...trpc.food.foods.search.pathKey(), { input: { q: '', mine: true }, type: 'pages' }],
        queryFn: () => fetch('/api/trpc/food.foods.search?input={}').then(r => r.json()),
        initialPageParam: 1,
        getNextPageParam: () => null
      }).subscribe(() => {})
    )
    await settled()
    s.asked()
    await markDuplicate('f1', null)
    await settled()
    expect(s.asked().toSorted()).toEqual(['food.foods.markDuplicate', 'food.foods.search', 'food.recipes.list'])
  })
})

describe('new targets', () => {
  it('ask for the targets and the check-in again', async () => {
    const s = fakeServer(answers)
    watch(trpc.food.targets.get.queryOptions({ date: D }))
    watch(trpc.food.checkIn.get.queryOptions({ date: D }))
    await settled()
    s.asked()
    await targetsChanged()
    expect(s.asked().toSorted()).toEqual(['food.checkIn.get', 'food.targets.get'])
  })
})

describe('favourites and portions', () => {
  const favs = trpc.food.favourites.list.queryKey()
  const ids = () => queryClient.getQueryData(favs)?.items.map(f => f.id)
  it('shows a favourite at once, and takes it back when the server says no', async () => {
    const tried: unknown[] = []
    fakeServer({
      'food.favourites.set': ({ foodId }: { foodId: string }) => {
        tried.push(ids())
        if (foodId === 'bad') throw new Refuse(404, 'not_found')
        return { favourite: true }
      }
    })
    queryClient.setQueryData(favs, { items: [food('a')] })
    await setFavourite(food('b'), true)
    await expect(setFavourite(food('bad'), true)).rejects.toThrow('That is not there any more.')
    expect(tried).toEqual([
      ['b', 'a'],
      ['bad', 'b', 'a']
    ])
    expect(ids()).toEqual(['b', 'a'])
    await setFavourite(food('a'), false)
    expect(ids()).toEqual(['b'])
  })
  it('a star or a portion set before its list was read asks for the list', async () => {
    fakeServer({
      'food.favourites.set': () => ({ favourite: true }),
      'food.favourites.list': () => ({ items: [food('b'), food('a')] }),
      'food.servings.add': (b: object) => ({ serving: { id: 'u-2', ...b } }),
      'food.servings.list': () => ({ items: [{ id: 'u-1' }, { id: 'u-2' }] })
    })
    watch(trpc.food.favourites.list.queryOptions())
    watch(trpc.food.servings.list.queryOptions())
    await setFavourite(food('b'), true)
    await addServing({ foodId: 'f', label: 'scoop', quantity: 30, unit: 'g' })
    await settled()
    expect(ids()).toEqual(['b', 'a'])
    expect(queryClient.getQueryData(trpc.food.servings.list.queryKey())?.items).toHaveLength(2)
  })
  it('a portion named again replaces its old size', async () => {
    const key = trpc.food.servings.list.queryKey()
    fakeServer({
      'food.servings.add': (b: object) => ({ serving: { id: 'u-1', ...b } }),
      'food.servings.remove': () => ({ ok: true })
    })
    queryClient.setQueryData(key, { items: [] })
    await addServing({ foodId: 'f', label: 'scoop', quantity: 30, unit: 'g' })
    await addServing({ foodId: 'f', label: 'scoop', quantity: 32, unit: 'g' })
    expect(queryClient.getQueryData(key)?.items.map(x => x.quantity)).toEqual([32])
    await removeServing('u-1')
    expect(queryClient.getQueryData(key)?.items).toEqual([])
  })
})

describe('taking supplements', () => {
  const dose = { item: { supplementId: 'p1' } as StackItem, time: '08:00', servings: 1 }
  it('sends each dose with a key of its own, then asks for the day once', async () => {
    const s = fakeServer(answers)
    watch(trpc.food.stack.list.queryOptions({ date: D }))
    watch(trpc.food.diary.day.queryOptions({ date: D }))
    await settled()
    s.calls.length = 0
    expect(await takeDoses([dose, { ...dose, time: '20:00' }], D)).toBe(2)
    const takes = s.calls.filter(c => c.path === 'food.intakes.take').map(c => c.input)
    expect(takes.map(i => i.scheduledTime)).toEqual(['08:00', '20:00'])
    expect(new Set(takes.map(i => i.key)).size).toBe(2)
    expect(s.asked().slice(2).toSorted()).toEqual(['food.diary.day', 'food.stack.list'])
  })
  it('a dose taken back changes the history too', async () => {
    const s = fakeServer(answers)
    watch(trpc.food.intakes.list.queryOptions({ from: D, to: D }))
    await settled()
    s.asked()
    await untake({ id: 'i', date: D } as Intake)
    expect(s.asked()).toEqual(['food.intakes.remove', 'food.intakes.list'])
  })
})
