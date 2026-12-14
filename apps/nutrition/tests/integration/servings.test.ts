import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as list, POST as addServing } from '@/app/api/v1/me/servings/route'
import { DELETE as removeServing } from '@/app/api/v1/me/servings/[id]/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { PATCH as patch } from '@/app/api/v1/diary/entries/[id]/route'
import { GET as exportMe } from '@/app/api/v1/me/export/route'
import { upsertFoods } from '@/modules/foods/service'
import { resetRateLimits } from '@/server/ratelimit'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let whey: string
let milk: string
const D = '2026-10-16'

const base = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda',
  sourceId: '1',
  name: 'X',
  brand: null,
  category: null,
  barcode: null,
  barcodeAliases: [],
  basisUnit: 'g',
  nutrients: {},
  nutrientFlags: {},
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ingredientsText: null,
  imageUrl: null,
  imageLicense: null,
  license: 'CC0-1.0',
  attribution: 'USDA',
  sourceUrl: null,
  language: 'en',
  qualityFlags: [],
  sourceUpdatedAt: null,
  ...o
})

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  resetRateLimits()
  const ids = await upsertFoods(h.db, [
    base({
      sourceId: 'w',
      name: 'Whey protein',
      nutrients: { energy: 400, protein: 80 },
      servings: [{ id: 'label', label: '1 scoop', quantity: 30, unit: 'g' }],
      defaultServingId: 'label'
    }),
    base({ sourceId: 'm', name: 'Milk', basisUnit: 'ml', nutrients: { energy: 64, protein: 3.4 } })
  ])
  whey = ids.find(i => i.sourceId === 'w')!.id
  milk = ids.find(i => i.sourceId === 'm')!.id
})
afterAll(() => h.close())

describe('my own portions', () => {
  it('saves "my scoop = 32 g" for me only, without touching the food', async () => {
    const r = await call(addServing, 'POST', '/x', {
      cookie: alice.cookie,
      body: { foodId: whey, label: 'my scoop', quantity: 32, unit: 'g' }
    })
    expect(r.status).toBe(201)
    expect(r.json.serving).toMatchObject({
      id: expect.stringMatching(/^u-/),
      label: 'my scoop',
      quantity: 32,
      unit: 'g'
    })
    expect((await call(list, 'GET', '/x', { cookie: alice.cookie })).json.items).toHaveLength(1)
    expect((await call(list, 'GET', '/x', { cookie: bob.cookie })).json.items).toHaveLength(0)
    // the same name again changes the size instead of adding a second one
    await call(addServing, 'POST', '/x', {
      cookie: alice.cookie,
      body: { foodId: whey, label: 'my scoop', quantity: 33, unit: 'g' }
    })
    expect((await call(list, 'GET', '/x', { cookie: alice.cookie })).json.items).toEqual([
      expect.objectContaining({ quantity: 33 })
    ])
  })

  it('logs in my portion with exact numbers, and old entries survive forgetting it', async () => {
    const id = (await call(list, 'GET', '/x', { cookie: alice.cookie })).json.items[0].id
    const e = await call(add, 'POST', '/x', {
      cookie: alice.cookie,
      body: { date: D, mealSlot: 'breakfast', foodId: whey, amount: 2, unit: `serving:${id}` }
    })
    expect(e.status).toBe(201)
    expect(e.json.entry.nutrients.energy).toBeCloseTo(264) // 2 x 33 g x 4 kcal/g
    expect(e.json.entry.equivalentQuantity).toBe(66)
    // bob cannot use alice's portion
    const b = await call(add, 'POST', '/x', {
      cookie: bob.cookie,
      body: { date: D, mealSlot: 'breakfast', foodId: whey, amount: 1, unit: `serving:${id}` }
    })
    expect(b.status).toBe(422)
    expect((await call(removeServing, 'DELETE', '/x', { cookie: bob.cookie, params: { id } })).status).toBe(404)
    expect((await call(removeServing, 'DELETE', '/x', { cookie: alice.cookie, params: { id } })).status).toBe(200)
    // the entry carries the portion in its snapshot, so it can still be edited
    const p = await call(patch, 'PATCH', '/x', {
      cookie: alice.cookie,
      params: { id: e.json.entry.id },
      body: { amount: 1 }
    })
    expect(p.status).toBe(200)
    expect(p.json.entry.nutrients.energy).toBeCloseTo(132)
  })

  it('checks the unit against the food and lands in the export', async () => {
    expect(
      (
        await call(addServing, 'POST', '/x', {
          cookie: alice.cookie,
          body: { foodId: whey, label: 'a glass', quantity: 250, unit: 'ml' }
        })
      ).status
    ).toBe(400)
    expect(
      (
        await call(addServing, 'POST', '/x', {
          cookie: alice.cookie,
          body: { foodId: milk, label: 'my glass', quantity: 250, unit: 'ml' }
        })
      ).status
    ).toBe(201)
    expect(
      (
        await call(addServing, 'POST', '/x', {
          cookie: alice.cookie,
          body: { foodId: crypto.randomUUID(), label: 'x', quantity: 1, unit: 'g' }
        })
      ).status
    ).toBe(404)
    const ex = await call(exportMe, 'GET', '/x', { cookie: alice.cookie })
    expect(ex.json.servings).toEqual([expect.objectContaining({ label: 'my glass', quantity: 250 })])
  })
})
