import { afterEach, describe, expect, it } from 'vitest'
import {
  addEntry,
  lookupBarcode,
  companions,
  copyEntries,
  deleteSavedMeal,
  logSavedMeal,
  saveMeal,
  savedMeals,
  addMyServing,
  againOf,
  decideCheckIn,
  deleteEntry,
  describeMeal,
  duplicateEntry,
  externalSearch,
  foodError,
  frequentFoods,
  getCheckIn,
  getDay,
  getTargets,
  getTargetsInfo,
  liveProviders,
  patchSettings,
  putTargets,
  recentSearches,
  removeMyServing,
  searchFoods,
  setFavourite,
  _setTransport,
  updateEntry
} from './food-api.ts'
import type { DiaryEntry } from '../types/food.ts'

type Call = { path: string; opts?: { method?: string; body?: string; headers?: Record<string, string> } }
function record(answer: unknown = {}) {
  const calls: Call[] = []
  _setTransport(async (path, opts) => {
    calls.push({ path, opts })
    return answer
  })
  return calls
}
afterEach(() => _setTransport(null))

const httpError = (status: number, data: unknown) => Object.assign(new Error('[object Object]'), { status, data })

describe('the food calls', () => {
  it('reads a day and its targets under /api/nutrition/v1', async () => {
    const calls = record({ current: { energy: 2200 } })
    await getDay('2026-12-14')
    expect(await getTargets('2026-12-14')).toEqual({ energy: 2200 })
    expect(calls.map(c => c.path)).toEqual([
      '/api/nutrition/v1/diary/2026-12-14',
      '/api/nutrition/v1/me/targets?date=2026-12-14'
    ])
  })
  it('says no targets as null', async () => {
    record({ current: null })
    expect(await getTargets('2026-12-14')).toBeNull()
  })
  it('reads the targets with the training day and history, and fills in what an older server leaves out', async () => {
    record({
      current: { energy: 2200 },
      base: { energy: 2000 },
      day: { training: true, delta: 200 },
      history: [{ effectiveFrom: '2026-12-01', targets: { energy: 2000 } }]
    })
    expect(await getTargetsInfo('2026-12-14')).toMatchObject({
      base: { energy: 2000 },
      day: { training: true, delta: 200 }
    })
    record({ current: { energy: 2000 } })
    expect(await getTargetsInfo('2026-12-14')).toEqual({
      current: { energy: 2000 },
      base: { energy: 2000 },
      day: { training: null, delta: 0 },
      history: []
    })
  })
  it('saves targets, settings and a check-in decision', async () => {
    const calls = record({ user: { id: 'u', settings: {} }, checkIn: { id: 'c' } })
    await putTargets('2026-12-14', { energy: 2100 })
    await patchSettings({ macroPerKg: null })
    await getCheckIn('2026-12-14')
    await decideCheckIn('2026-12-14', 'skip')
    expect(calls.map(c => [c.path, c.opts?.method, c.opts?.body])).toEqual([
      [
        '/api/nutrition/v1/me/targets',
        'PUT',
        JSON.stringify({ effectiveFrom: '2026-12-14', targets: { energy: 2100 } })
      ],
      ['/api/nutrition/v1/me', 'PATCH', JSON.stringify({ settings: { macroPerKg: null } })],
      ['/api/nutrition/v1/checkin?date=2026-12-14', undefined, undefined],
      ['/api/nutrition/v1/checkin', 'POST', JSON.stringify({ action: 'skip', date: '2026-12-14' })]
    ])
  })
  it('searches with the words escaped and remembers the search', async () => {
    const calls = record({ items: [{ id: 'a' }], hasMore: true })
    expect(await searchFoods('mac & cheese')).toEqual({ items: [{ id: 'a' }], hasMore: true })
    expect(calls[0]!.path).toBe('/api/nutrition/v1/foods?q=mac%20%26%20cheese&page=1&pageSize=20&remember=1')
  })
  it('logs with an Idempotency-Key, so a retry of the same tap logs once', async () => {
    const calls = record({ entry: { id: 'e1' } })
    const e = {
      date: '2026-12-14',
      mealSlot: 'lunch',
      foodId: 'f',
      amount: 100,
      unit: 'g',
      sourceKind: 'search' as const
    }
    expect((await addEntry(e, 'k1')).id).toBe('e1')
    await addEntry(e)
    expect(calls[0]!.opts).toMatchObject({ method: 'POST', headers: { 'Idempotency-Key': 'k1' } })
    expect(JSON.parse(calls[0]!.opts!.body!)).toEqual(e)
    expect(calls[1]!.opts!.headers!['Idempotency-Key']).toMatch(/.{8,}/)
    expect(calls[1]!.opts!.headers!['Idempotency-Key']).not.toBe('k1')
  })
  it('changes and deletes an entry by its id', async () => {
    const calls = record({ entry: { id: 'e/1' } })
    await updateEntry('e/1', { amount: 50 })
    await deleteEntry('e/1')
    expect(calls.map(c => [c.opts?.method, c.path])).toEqual([
      ['PATCH', '/api/nutrition/v1/diary/entries/e%2F1'],
      ['DELETE', '/api/nutrition/v1/diary/entries/e%2F1']
    ])
  })
})

describe('foodError', () => {
  it("never shows nutrition's error object as [object Object]", async () => {
    _setTransport(async () => {
      throw httpError(400, { error: { code: 'invalid_input', message: 'Invalid input' } })
    })
    const e = await getDay('x').catch(x => x)
    expect(e.message).not.toContain('object')
    expect(e).toMatchObject({ status: 400, code: 'invalid_input' })
  })
  it('says what the status means', () => {
    expect(foodError(httpError(401, {})).message).toMatch(/Sign in/)
    expect(foodError(httpError(503, { error: 'starting' })).message).toMatch(/not available/)
    expect(foodError(httpError(404, { error: { code: 'not_found' } })).message).toMatch(/not there/)
    expect(foodError(httpError(500, {})).message).toMatch(/went wrong/)
  })
  it("keeps the app's own words for no server or no answer", () => {
    const notPaired = Object.assign(new Error('This phone is not connected to a server.'), {
      code: 'not-paired',
      status: 0
    })
    expect(foodError(notPaired).message).toBe('This phone is not connected to a server.')
    expect(foodError(new TypeError('Failed to fetch')).message).toMatch(/Could not reach/)
  })
})

describe('againOf', () => {
  const entry = {
    id: 'e',
    date: '2026-12-14',
    mealSlot: 'dinner',
    amount: 2,
    unit: 'serving:s',
    foodId: 'f',
    recipeId: null,
    name: 'Egg',
    brand: null,
    snapshot: {
      source: 'usda',
      basisUnit: 'g',
      nutrients: { energy: 143 },
      servings: [],
      license: 'CC0-1.0',
      attribution: 'USDA'
    }
  } as unknown as DiaryEntry
  it('logs the same food, amount, meal and day again', () => {
    expect(againOf(entry)).toEqual({
      date: '2026-12-14',
      mealSlot: 'dinner',
      amount: 2,
      unit: 'serving:s',
      sourceKind: 'copy',
      foodId: 'f'
    })
  })
  it('sends the snapshot for a food that is not in the catalogue', () => {
    const a = againOf({ ...entry, foodId: null })
    expect(a.foodId).toBeUndefined()
    expect(a.snapshot).toMatchObject({
      name: 'Egg',
      source: 'usda',
      basisUnit: 'g',
      nutrients: { energy: 143 },
      license: 'CC0-1.0'
    })
  })
})

describe('the shortcuts', () => {
  it('asks for frequent foods in a meal, favourites and the searches made lately', async () => {
    const calls = record({ items: ['x'] })
    await frequentFoods('2026-12-14', 'lunch')
    await frequentFoods('2026-12-14')
    expect(await recentSearches()).toEqual(['x'])
    await setFavourite('f1', true)
    await setFavourite('f1', false)
    expect(calls.map(c => [c.opts?.method, c.path])).toEqual([
      [undefined, '/api/nutrition/v1/foods/frequent?today=2026-12-14&meal=lunch'],
      [undefined, '/api/nutrition/v1/foods/frequent?today=2026-12-14'],
      [undefined, '/api/nutrition/v1/foods/recent-searches'],
      ['PUT', '/api/nutrition/v1/favourites/f1'],
      ['DELETE', '/api/nutrition/v1/favourites/f1']
    ])
  })
  it('sorts by protein per kcal only when asked', async () => {
    const calls = record({ items: [] })
    await searchFoods('skyr', 2, true)
    expect(calls[0]!.path).toBe('/api/nutrition/v1/foods?q=skyr&page=2&pageSize=20&remember=1&sort=protein')
  })
  it('offers only the online sources the server has turned on', async () => {
    record({
      sources: [
        { id: 'off', live: true },
        { id: 'usda', live: false },
        { id: 'dsld', live: true }
      ]
    })
    expect(await liveProviders()).toEqual(['off'])
  })
  it('posts searches online, descriptions, portions and duplicates', async () => {
    const calls = record({ items: [], serving: { id: 'u-1' }, entry: { id: 'e2' } })
    await externalSearch('usda', 'quark')
    await describeMeal('2 eggs')
    expect((await addMyServing({ foodId: 'f', label: 'my scoop', quantity: 32, unit: 'g' })).id).toBe('u-1')
    await removeMyServing('u-1')
    expect((await duplicateEntry('e1', 'k')).id).toBe('e2')
    expect(calls.map(c => [c.opts?.method, c.path, c.opts?.body && JSON.parse(c.opts.body)])).toEqual([
      ['POST', '/api/nutrition/v1/foods/external-search', { provider: 'usda', q: 'quark' }],
      ['POST', '/api/nutrition/v1/foods/describe', { text: '2 eggs' }],
      ['POST', '/api/nutrition/v1/me/servings', { foodId: 'f', label: 'my scoop', quantity: 32, unit: 'g' }],
      ['DELETE', '/api/nutrition/v1/me/servings/u-1', undefined],
      ['POST', '/api/nutrition/v1/diary/entries/e1/duplicate', {}]
    ])
    expect(calls[4]!.opts!.headers).toEqual({ 'Idempotency-Key': 'k' })
  })
})

describe('logging again', () => {
  it('copies a meal or a day once per tap, and reads companions and saved meals', async () => {
    const calls = record({ entries: [{ id: 'c1' }], meals: { lunch: [] }, items: [] })
    expect(
      await copyEntries({ fromDate: '2026-12-13', toDate: '2026-12-14', fromMeal: 'lunch', toMeal: 'lunch' }, 'k')
    ).toEqual([{ id: 'c1' }])
    expect(await companions('2026-12-14')).toEqual({ lunch: [] })
    await savedMeals()
    await saveMeal('Oats', ['e1', 'e2'])
    expect(await logSavedMeal('m1', '2026-12-14', 'breakfast')).toEqual([{ id: 'c1' }])
    await deleteSavedMeal('m1')
    expect(calls.map(c => [c.opts?.method, c.path, c.opts?.body && JSON.parse(c.opts.body)])).toEqual([
      [
        'POST',
        '/api/nutrition/v1/diary/copy',
        { fromDate: '2026-12-13', toDate: '2026-12-14', fromMeal: 'lunch', toMeal: 'lunch' }
      ],
      [undefined, '/api/nutrition/v1/diary/companions?date=2026-12-14', undefined],
      [undefined, '/api/nutrition/v1/saved-meals', undefined],
      ['POST', '/api/nutrition/v1/saved-meals', { name: 'Oats', entryIds: ['e1', 'e2'] }],
      ['POST', '/api/nutrition/v1/saved-meals/m1/log', { date: '2026-12-14', mealSlot: 'breakfast' }],
      ['DELETE', '/api/nutrition/v1/saved-meals/m1', undefined]
    ])
    expect(calls[0]!.opts!.headers).toEqual({ 'Idempotency-Key': 'k' })
  })
})

describe('barcodes', () => {
  it('looks a code up with the scanner format as a hint', async () => {
    const calls = record({ status: 'found', origin: 'local', provider: null, food: { id: 'f1', name: 'Spread' } })
    const r = await lookupBarcode('3017620422003', 'ean_13')
    expect(r).toMatchObject({ status: 'found', food: { id: 'f1' } })
    await lookupBarcode('3017620422003', 'unknown')
    expect(calls.map(c => c.path)).toEqual([
      '/api/nutrition/v1/barcode/3017620422003?format=ean_13',
      '/api/nutrition/v1/barcode/3017620422003'
    ])
  })
  it('answers a miss and a bad code instead of failing', async () => {
    _setTransport(async () => {
      throw httpError(404, { status: 'not_found', barcode: '3017620422003', providerErrors: ['off: timeout'] })
    })
    expect(await lookupBarcode('3017620422003')).toEqual({
      status: 'not_found',
      barcode: '3017620422003',
      providerErrors: ['off: timeout']
    })
    _setTransport(async () => {
      throw httpError(400, { status: 'invalid' })
    })
    expect(await lookupBarcode('123')).toEqual({ status: 'invalid' })
    _setTransport(async () => {
      throw httpError(500, {})
    })
    await expect(lookupBarcode('3017620422003')).rejects.toThrow('Something went wrong. Try again.')
  })
  it('gives a food a provider may not store an empty id', async () => {
    record({ status: 'found_transient', provider: 'x', food: { id: null, name: 'Bar' } })
    expect(await lookupBarcode('3017620422003')).toMatchObject({
      status: 'found_transient',
      food: { id: '', name: 'Bar' }
    })
  })
})
