// @vitest-environment happy-dom
// The pantry over a server that comes and goes: what is put away without a connection waits, shows, and
// arrives once, in the order it was said.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aFood } from '../test/utils/food-fixtures.ts'
import { fakeServer } from '../test/utils/food-server.ts'
import { pantryServer } from '../test/utils/pantry-server.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { loadWaiting } from '../lib/food-pantry.ts'
import { flushPantry, pantry, pantryPlace, usePantryWaiting } from './usePantry.ts'

const OATS = '2001234510028'
const oats = aFood(1, 'Rolled oats', { barcode: OATS })
const pie = aFood(3, 'Leftover pie')
let p: ReturnType<typeof pantryServer>
let s: ReturnType<typeof fakeServer>
const list = () => queryClient.query({ ...trpc.food.pantry.list.queryOptions(), staleTime: 0 })

beforeEach(async () => {
  queryClient.clear()
  localStorage.clear()
  usePantryWaiting.setState({ waiting: [] })
  p = pantryServer([oats, pie])
  s = fakeServer(p.procedures)
  await list()
})
afterEach(() => vi.unstubAllGlobals())

describe('with a connection', () => {
  it('answers what the product is, and shows it before the list is read again', async () => {
    expect(await pantry.put({ barcode: OATS })).toMatchObject({ done: true, was: 'new', food: { name: 'Rolled oats' } })
    expect(pantryPlace({ food: oats })).toBe('home')
    expect(await pantry.put({ barcode: OATS })).toMatchObject({ was: 'home' })
    expect(p.has()).toEqual(['Rolled oats'])
    expect(loadWaiting()).toEqual([])
  })
  it('Undo tapped before the answer is there comes after it', async () => {
    const put = pantry.put({ barcode: OATS })
    await Promise.all([put, pantry.forget({ barcode: OATS })])
    expect(p.has()).toEqual([])
    expect(pantryPlace({ food: oats })).toBeNull()
  })
  it('what the server will never take is said and does not wait', async () => {
    await expect(pantry.put({ food: aFood(9, 'Gone') })).rejects.toThrow('That is not there any more.')
    expect(loadWaiting()).toEqual([])
  })
})

describe('without one', () => {
  it('waits, also over a restart, and arrives once', async () => {
    s.online = false
    expect(await pantry.put({ barcode: OATS })).toEqual({ done: false })
    expect(await pantry.put({ barcode: OATS })).toEqual({ done: false })
    expect(await pantry.put({ food: pie })).toEqual({ done: false })
    expect(pantryPlace({ food: pie })).toBe('home')
    expect(loadWaiting()).toMatchObject([{ barcode: OATS }, { food: { name: 'Leftover pie' } }])
    usePantryWaiting.setState({ waiting: loadWaiting() })
    s.online = true
    await flushPantry()
    expect(p.has()).toEqual(['Leftover pie', 'Rolled oats'])
    expect(loadWaiting()).toEqual([])
  })
  it('put away and used up again before it was sent ends used up', async () => {
    s.online = false
    await pantry.put({ food: oats })
    await pantry.usedUp({ food: oats })
    expect(loadWaiting().map(w => w.op)).toEqual(['put', 'take'])
    s.online = true
    await flushPantry()
    expect(p.has()).toEqual(['(Rolled oats)'])
    expect(loadWaiting()).toEqual([])
  })
  it('put away and taken off again before it was sent leaves nothing', async () => {
    s.online = false
    await pantry.put({ food: oats })
    await pantry.forget({ food: oats })
    s.online = true
    await flushPantry()
    expect(p.has()).toEqual([])
  })
  it('a write the server refuses says so, also when others were waiting', async () => {
    s.online = false
    await pantry.put({ barcode: OATS })
    s.online = true
    const gone = { ...oats, id: '00000000-0000-4000-8000-00000000dead' }
    await expect(pantry.put({ food: gone })).rejects.toMatchObject({ code: 'not_found' })
    expect(loadWaiting()).toEqual([])
    expect(p.has()).toEqual(['Rolled oats'])
  })
  it('what waited goes before a new write about the same product', async () => {
    s.online = false
    await pantry.put({ barcode: OATS })
    s.online = true
    expect(await pantry.usedUp({ food: oats })).toMatchObject({ done: true })
    expect(p.has()).toEqual(['(Rolled oats)'])
  })
  it('a server too busy is asked again later', async () => {
    const busy = fakeServer({
      'food.pantry.put': () => {
        throw Object.assign(new Error('busy'), { status: 429, code: 'rate_limited' })
      }
    })
    expect(await pantry.put({ food: oats })).toEqual({ done: false, busy: 'requests' })
    expect(busy.calls).toHaveLength(1)
    expect(loadWaiting()).toHaveLength(1)
  })
})
