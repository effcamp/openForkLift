// @vitest-environment happy-dom
// "You call it chickpeas", over a server that comes and goes, and what is found by it on this phone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Food, FoodNames } from '@forklift/contract/food/types'
import { _forgetNames, alsoCalled, calledLike, loadNameWrites, namesTyped, withWaiting } from '../lib/food-names.ts'
import { inPantryLike } from '../lib/food-pantry.ts'
import { withNamed } from '../lib/food-queries.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { aFood } from '../test/utils/food-fixtures.ts'
import { fakeServer, Refuse } from '../test/utils/food-server.ts'
import { flushNames, nameFood, namesGone, namesMoved, useNamesWaiting } from './useFoodNames.ts'

const can = aFood(1, 'Pois chiches', { source: 'off', brand: 'Exemple' })
const seeds = aFood(2, 'Chickpeas, raw')
let kept: FoodNames[]
let broken: boolean
const named = (f: Food, ...names: string[]): FoodNames => ({ foodId: f.id, names, name: f.name, brand: f.brand })
const read = () => queryClient.query({ ...trpc.food.foodNames.list.queryOptions(), staleTime: 0 })

beforeEach(async () => {
  queryClient.clear()
  localStorage.clear()
  _forgetNames()
  useNamesWaiting.setState({ waiting: [] })
  kept = []
  broken = false
  fakeServer({
    'food.foodNames.list': () => ({ items: kept }),
    'food.foodNames.set': ({ foodId, names }: { foodId: string; names: string[] }) => {
      if (broken) throw new Refuse(500)
      const f = [can, seeds].find(x => x.id === foodId)
      if (!f) throw new Refuse(404, 'not_found')
      kept = [...kept.filter(k => k.foodId !== foodId), ...(names.length ? [named(f, ...names)] : [])]
      return { names }
    }
  })
  await read()
})
afterEach(async () => {
  await flushNames()
  vi.unstubAllGlobals()
})

describe('what is typed', () => {
  it('is names with commas between, each once', () => {
    expect(namesTyped(' chickpeas,Garbanzos ,, CHICKPEAS').names).toEqual(['chickpeas', 'Garbanzos'])
    expect(namesTyped('').names).toEqual([])
    expect(namesTyped('x'.repeat(61)).problem).toBe('A name can have up to 60 letters.')
    expect(namesTyped('1,2,3,4,5,6,7,8,9').problem).toBe('Up to 8 names.')
  })
})

describe('found on this phone', () => {
  const names = withWaiting([named(can, 'Chickpeas', 'my can')], [])
  it('goes before what is only called so by the catalogue', () => {
    const rows = [seeds, can].map((food, i) => ({ id: `${i}`, barcode: null, addedAt: '', usedUpAt: null, food }))
    expect(inPantryLike(rows, 'chickpea', names).map(f => [f.name, f.called])).toEqual([
      ['Pois chiches', 'Chickpeas'],
      ['Chickpeas, raw', undefined]
    ])
    expect(calledLike([can], names, 'exemple chickpeas')).toHaveLength(1)
    expect(calledLike([can], names, 'other chickpeas')).toHaveLength(0)
  })
  it('also where the server has not heard of the name, and once where it has', () => {
    expect(withNamed(undefined, names, 'chickpeas')).toBeUndefined()
    queryClient.setQueryData(trpc.food.favourites.list.queryKey(), { items: [can] })
    expect(withNamed(undefined, names, 'chickpeas')?.map(f => f.id)).toEqual([can.id])
    expect(withNamed([seeds, can], names, 'chickpeas')?.map(f => f.id)).toEqual([can.id, seeds.id])
    const server = [{ ...can, called: 'Chickpeas' }, seeds]
    expect(withNamed(server, names, 'chickpeas')).toEqual(server)
    // in the order that was asked for, nothing is put first
    expect(withNamed([seeds], names, 'chickpeas', true)).toEqual([seeds])
  })
  it('says which other food has the name', () => {
    expect(alsoCalled(names, seeds.id, ['CHICKPEAS'])).toEqual([{ called: 'Chickpeas', name: 'Pois chiches' }])
    expect(alsoCalled(names, can.id, ['chickpeas'])).toEqual([])
  })
})

describe('over a poor connection', () => {
  it('counts at once and is sent when the server is back, only the last', async () => {
    broken = true
    nameFood(can.id, ['chick'], [])
    await flushNames()
    nameFood(can.id, ['chickpeas'], ['chick'])
    expect(loadNameWrites().map(w => w.names)).toEqual([['chickpeas']])
    broken = false
    await flushNames()
    expect(kept).toEqual([named(can, 'chickpeas')])
    expect(loadNameWrites()).toEqual([])
  })
  it('keeps a name the server got meanwhile, but none that was taken away', async () => {
    kept = [named(can, 'chickpeas', 'pois')]
    broken = true
    nameFood(can.id, ['pois', 'my can'], ['chickpeas', 'pois'])
    await flushNames()
    nameFood(can.id, ['my can'], ['pois', 'my can'])
    kept = [named(can, 'chickpeas', 'pois', 'garbanzos')]
    broken = false
    await flushNames()
    expect(kept).toEqual([named(can, 'my can', 'garbanzos')])
    // no more than fit: what was typed goes first
    const many = Array.from({ length: 8 }, (_, i) => `n${i}`)
    nameFood(can.id, many, ['my can'])
    await flushNames()
    expect(kept).toEqual([named(can, ...many)])
  })
  it('goes to the version that took the food’s place, and with a food that is gone', async () => {
    broken = true
    nameFood(can.id, ['chickpeas'], [])
    await flushNames()
    namesMoved(can.id, seeds.id)
    expect(loadNameWrites().map(w => w.foodId)).toEqual([seeds.id])
    namesGone(seeds.id)
    expect(loadNameWrites()).toEqual([])
  })
})
