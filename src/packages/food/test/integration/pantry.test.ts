// What is at home: a product is in the pantry once however often it is put there, a barcode nobody knows
// waits for its food, and nothing of it is eaten or anybody else's.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { exportedJson, freshDb, run, signUp } from '../helpers'
import { clearBarcodeCaches, upsertFoods } from '@/modules/foods/service'
import { resetRateLimits } from '@/server/ratelimit'

const OATS = '4006381333931'
const UNKNOWN = '2001234510103'
const LATER = '2001234510110'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  // the catalogue only: nothing is looked up online
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"status":0}', { status: 404 })))
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  resetRateLimits()
  await upsertFoods(h.db, [catalogued(OATS, 'Rolled oats', 'Mill & Co')])
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await h.close()
})

const catalogued = (code: string, name: string, brand: string) => ({
  source: 'off' as const, sourceId: code, name, brand, category: null, barcode: code, barcodeAliases: [], basisUnit: 'g' as const,
  nutrients: { energy: 370 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: 500, packageUnit: 'g' as const,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL-1.0', attribution: 'Open Food Facts', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null,
})
type Item = { barcode: string | null; usedUpAt: string | null; food: { id: string; name: string; last: { amount: number; unit: string } | null } | null }
const pantry = async (who = alice): Promise<Item[]> => ((await run(who, 'pantry.list')).json as { items: Item[] }).items
type Put = { was: string; barcode: string | null; food: { id: string; name: string } | null }
const put = async (what: object) => (await run(alice, 'pantry.put', what)).json as Put
const names = async (who = alice) => (await pantry(who)).map((i) => i.food?.name ?? i.barcode)
const own = async (name: string, barcode?: string) =>
  ((await run(alice, 'foods.create', { name, barcode, basisUnit: 'g', nutrients: { energy: 450 }, servings: [] })).json as { food: { id: string } }).food.id

describe('the pantry', () => {
  it('a scanned product is there once, whatever way it is put there again', async () => {
    const first = await put({ barcode: OATS, format: 'ean_13' })
    expect(first).toMatchObject({ was: 'new', food: { name: 'Rolled oats', brand: 'Mill & Co' } })
    expect((await put({ barcode: OATS })).was).toBe('home')
    expect((await put({ foodId: first.food?.id })).was).toBe('home')
    expect(await names()).toEqual(['Rolled oats'])
    expect(await names(bob)).toEqual([])
  })

  it('two sends of the same moment make one of it', async () => {
    const id = await own('Tomato soup')
    const both = await Promise.all([put({ foodId: id }), put({ foodId: id })])
    expect(new Set(both.map((r) => r.was))).toEqual(new Set(['home', 'new']))
    await run(alice, 'pantry.take', { foodId: id, forget: true })
  })

  it('shows what was last had of it, and is no part of the diary', async () => {
    const [oats] = await pantry()
    expect(oats.food?.last).toBeNull()
    const date = '2026-12-01'
    expect((await run(alice, 'diary.day', { date })).json).toMatchObject({ totals: { food: { count: 0 } } })
    await run(alice, 'diary.add', { date, mealSlot: 'breakfast', foodId: oats.food?.id, amount: 60, unit: 'g' })
    const [after] = await pantry()
    expect(after.food?.last).toMatchObject({ amount: 60, unit: 'g' })
  })

  it('does not keep a barcode as unknown that could not be looked up yet: the phone sends it again', async () => {
    const none = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn<() => Promise<Response>>(async () => new Response('', { status: 429 })))
    const r = await run(alice, 'pantry.put', { barcode: LATER })
    expect(r).toMatchObject({ status: 429, json: { error: { code: 'provider_rate_limited' } } })
    expect(await names()).not.toContain(LATER)
    vi.stubGlobal('fetch', none)
  })

  it('keeps a barcode nobody knows, once, and gives it the food added for it later', async () => {
    expect((await put({ barcode: UNKNOWN }))).toEqual({ was: 'new', barcode: UNKNOWN, food: null })
    expect((await put({ barcode: UNKNOWN })).was).toBe('home')
    expect(await names()).toEqual([UNKNOWN, 'Rolled oats'])
    const id = await own('Corner shop granola', UNKNOWN)
    expect(await names()).toEqual(['Corner shop granola', 'Rolled oats'])
    // put away again, by hand and by its barcode: still the same one
    expect((await put({ foodId: id })).was).toBe('home')
    expect((await put({ barcode: UNKNOWN })).was).toBe('home')
    expect(await pantry()).toHaveLength(2)
  })

  it('one that was in as a barcode and as its food becomes one', async () => {
    await run(alice, 'pantry.put', { barcode: LATER })
    const id = await own('Oat drink', LATER)
    expect((await put({ foodId: id })).was).toBe('new')
    expect((await names()).filter((n) => n === 'Oat drink' || n === LATER)).toEqual(['Oat drink'])
  })

  it('a barcode the catalogue learns is known when it is scanned again', async () => {
    const code = '2001234510127'
    await run(alice, 'pantry.put', { barcode: code })
    await upsertFoods(h.db, [catalogued(code, 'Rye bread', 'Mill & Co')])
    clearBarcodeCaches()
    expect((await put({ barcode: code }))).toMatchObject({ was: 'home', food: { name: 'Rye bread' } })
    expect((await names()).filter((n) => n === 'Rye bread')).toHaveLength(1)
    await run(alice, 'pantry.take', { barcode: code, forget: true })
  })

  it('takes something out by its food or its barcode, and twice is no error', async () => {
    const before = await pantry()
    const drink = before.find((i) => i.food?.name === 'Oat drink')?.food?.id
    expect((await run(bob, 'pantry.take', { foodId: drink, forget: true })).status).toBe(200)
    expect(await pantry()).toHaveLength(before.length) // not Bob's to take
    for (let i = 0; i < 2; i++) expect((await run(alice, 'pantry.take', { foodId: drink, forget: true })).status).toBe(200)
    expect((await run(alice, 'pantry.take', { barcode: OATS, forget: true })).status).toBe(200)
    expect(await names()).toEqual(['Corner shop granola'])
  })

  it('used up, it is kept after what is at home, with what was last had, until it is bought again', async () => {
    const cookies = await own('Oat cookies')
    await run(alice, 'pantry.put', { foodId: cookies })
    await run(alice, 'diary.add', { date: '2026-12-02', mealSlot: 'lunch', foodId: cookies, amount: 30, unit: 'g' })
    for (let i = 0; i < 2; i++) expect((await run(alice, 'pantry.take', { foodId: cookies })).status).toBe(200)
    const kept = await pantry()
    expect(kept.map((i) => [i.food?.name, !!i.usedUpAt])).toEqual([['Corner shop granola', false], ['Oat cookies', true]])
    expect(kept[1].food?.last).toMatchObject({ amount: 30 })
    expect((await put({ foodId: cookies })).was).toBe('usedUp')
    expect((await pantry()).map((i) => [i.food?.name, !!i.usedUpAt])).toEqual([['Oat cookies', false], ['Corner shop granola', false]])
    await run(alice, 'pantry.take', { foodId: cookies, forget: true })
    expect(await names()).toEqual(['Corner shop granola'])
  })

  it('refuses what is no food and no barcode, or both at once', async () => {
    const id = await own('Crackers')
    expect((await run(alice, 'pantry.put', {})).status).toBe(400)
    expect((await run(alice, 'pantry.put', { foodId: id, barcode: OATS })).status).toBe(400)
    expect((await run(alice, 'pantry.put', { barcode: '4006381333930' })).status).toBe(400)
    expect((await run(alice, 'pantry.put', { foodId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404)
  })

  it('goes with an own food that is deleted, and is in the export', async () => {
    const id = await own('Leftover pie')
    await run(alice, 'pantry.put', { foodId: id })
    expect((await exportedJson(alice)).pantry).toEqual(expect.arrayContaining([expect.objectContaining({ foodId: id })]))
    expect((await exportedJson(bob)).pantry).toEqual([])
    await run(alice, 'foods.remove', { id })
    expect(await names()).toEqual(['Corner shop granola'])
  })
})
