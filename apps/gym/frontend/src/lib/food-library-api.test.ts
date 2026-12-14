import { afterEach, describe, expect, it } from 'vitest'
import { _setTransport } from './food-api.ts'
import { categories, createFood, onLibraryChange, deleteFood, duplicatesOf, foodsInCategory, markDuplicate, myFoods, updateFood } from './food-library-api.ts'
import { bodyFromForm, emptyForm } from './own-food.ts'

type Call = { path: string; opts?: { method?: string; body?: string } }
function record(answer: unknown = {}) {
  const calls: Call[] = []
  _setTransport(async (path, opts) => { calls.push({ path, opts }); return answer })
  return calls
}
afterEach(() => _setTransport(null))

describe('your foods and categories', () => {
  it('lists your own foods and a category, page by page', async () => {
    const calls = record({ items: [{ id: 'a' }], hasMore: true })
    expect(await myFoods(2)).toEqual({ items: [{ id: 'a' }], hasMore: true })
    await foodsInCategory('Fats and Oils')
    expect(calls.map(c => c.path)).toEqual([
      '/api/nutrition/v1/foods?mine=true&page=2&pageSize=50',
      '/api/nutrition/v1/foods?category=Fats%20and%20Oils&page=1&pageSize=20',
    ])
  })
  it('creates, changes and deletes a food of your own', async () => {
    const calls = record({ food: { id: 'f1' } })
    const body = bodyFromForm({ ...emptyForm('Bar'), values: { energy: 400 } }, 'serving')
    expect((await createFood(body)).id).toBe('f1')
    await updateFood('f1', body)
    await deleteFood('f1')
    expect(calls.map(c => [c.opts?.method, c.path])).toEqual([
      ['POST', '/api/nutrition/v1/foods'], ['PUT', '/api/nutrition/v1/foods/f1'], ['DELETE', '/api/nutrition/v1/foods/f1'],
    ])
    expect(JSON.parse(calls[0]!.opts!.body!)).toEqual(body)
  })
  it('reads categories and duplicates, and marks or clears a duplicate', async () => {
    let calls = record({ items: [{ name: 'Beef Products', count: 3 }] })
    expect(await categories()).toEqual([{ name: 'Beef Products', count: 3 }])
    calls = record({ candidates: [{ id: 'b' }], food: { id: 'a' } })
    expect(await duplicatesOf('a')).toEqual([{ id: 'b' }])
    await markDuplicate('a', 'b')
    await markDuplicate('a', null)
    expect(calls.slice(1).map(c => [c.path, JSON.parse(c.opts!.body!)])).toEqual([
      ['/api/nutrition/v1/foods/a/duplicate', { duplicateOf: 'b' }], ['/api/nutrition/v1/foods/a/duplicate', { duplicateOf: null }],
    ])
  })
  it('tells the lists on screen when your foods change, and not on a read', async () => {
    record({ food: { id: 'a' }, items: [] })
    let n = 0
    const off = onLibraryChange(() => { n++ })
    await myFoods()
    await markDuplicate('a', null)
    await deleteFood('a')
    off()
    await deleteFood('a')
    expect(n).toBe(2)
  })
})
