import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, signUp } from '../helpers'
import { splitMeal } from '@/modules/foods/match'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

const base = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await upsertFoods(h.db, [
    base({ sourceId: 'e', name: 'Egg, whole, raw', nutrients: { energy: 143 }, servings: [{ id: 'p1', label: '1 large', quantity: 50, unit: 'g' }] }),
    base({ sourceId: 'b', name: 'Bananas, ripe and slightly ripe, raw', nutrients: { energy: 89 }, servings: [{ id: 'p2', label: '1 medium', quantity: 118, unit: 'g' }] }),
    base({ sourceId: 's', name: 'Yogurt, Greek, plain, nonfat', nutrients: { energy: 59 } }),
    base({ sourceId: 'r1', name: 'Rice, white, long-grain, raw', nutrients: { energy: 365 } }),
    base({ sourceId: 'r2', name: 'Rice, white, long-grain, cooked', nutrients: { energy: 130 } }),
  ])
})
afterAll(() => h.close())

describe('describe your meal', () => {
  it('splits a sentence into foods, in English and German', () => {
    expect(splitMeal('2 eggs, a banana and 200 g greek yogurt')).toEqual(['2 eggs', 'a banana', '200 g greek yogurt'])
    expect(splitMeal('zwei Eier mit Toast\n1,5 dl Milch')).toEqual(['zwei Eier', 'Toast', '1,5 dl Milch'])
    expect(splitMeal('2 œufs et une banane')).toEqual(['2 œufs', 'une banane'])
    expect(splitMeal('200 g de arroz con pollo y una manzana')).toEqual(['200 g de arroz', 'pollo', 'una manzana'])
    expect(splitMeal('2 quả trứng và 1 quả chuối')).toEqual(['2 quả trứng', '1 quả chuối'])
    expect(splitMeal('frango com arroz')).toEqual(['frango', 'arroz'])
  })
  it('matches each part to a food with an amount it understands', async () => {
    const r = await run(alice, 'foods.describe', { text: '2 eggs, a banana and 200 g greek yogurt and a moon rock' })
    expect(r.status).toBe(200)
    const [eggs, banana, yogurt, rock] = r.json.items
    expect(eggs).toMatchObject({ food: { name: 'Egg, whole, raw' }, amount: 2, unit: 'serving:p1' })
    expect(banana).toMatchObject({ food: { name: 'Bananas, ripe and slightly ripe, raw' }, amount: 1, unit: 'serving:p2' })
    expect(yogurt).toMatchObject({ food: { name: 'Yogurt, Greek, plain, nonfat' }, amount: 200, unit: 'g' })
    expect(rock.food).toBeNull()
  })
  it('a described plate means cooked rice, unless it says raw', async () => {
    const r = await run(alice, 'foods.describe', { text: '150 g rice, 80 g raw rice' })
    expect(r.json.items[0].food.name).toBe('Rice, white, long-grain, cooked')
    expect(r.json.items[1].food.name).toBe('Rice, white, long-grain, raw')
  })
})
