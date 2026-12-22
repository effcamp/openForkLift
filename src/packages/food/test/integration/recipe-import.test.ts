import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// the page fetch is replaced here; the fetcher's own address checks have unit tests (recipe-import.test.ts)
vi.mock('@/server/publicFetch', async (orig) => {
  const real = await orig<typeof import('@/server/publicFetch')>()
  return {
    ...real,
    fetchPublicText: async (url: string) => {
      if (/127\.0\.0\.1|192\.168|evil\.example|^file:/.test(url)) {
        const { HttpError } = await import('@/server/http')
        throw new HttpError(400, 'bad_url', 'Links into private networks are not fetched')
      }
      return { url, text: PAGE }
    },
  }
})

import { freshDb, run, signUp } from '../helpers'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

const PAGE = `<script type="application/ld+json">{"@type":"Recipe","name":"Protein oats","recipeYield":"2","recipeIngredient":["160 g rolled oats","2 eggs","300 ml milk","1 pinch of unicorn dust"]}</script>`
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
    base({ sourceId: 'o', name: 'Oats, rolled', nutrients: { energy: 379, protein: 13 } }),
    base({ sourceId: 'e', name: 'Egg, whole, raw', nutrients: { energy: 143, protein: 12.6 }, servings: [{ id: 'p1', label: '1 large', quantity: 50, unit: 'g' }] }),
    base({ sourceId: 'm', name: 'Milk, whole', basisUnit: 'ml', nutrients: { energy: 61, protein: 3.2 } }),
    base({ sourceId: 'c', name: 'Chicken, breast, raw', nutrients: { energy: 165, protein: 31 } }),
  ])
})
afterAll(() => h.close())

describe('recipe import from a link', () => {
  it('turns the page into a draft with matched foods and amounts they understand', async () => {
    const r = await run(alice, 'recipes.import', { url: 'https://recipes.example/oats' })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ name: 'Protein oats', servings: 2 })
    const [oats, eggs, milk, dust] = r.json.ingredients
    expect(oats).toMatchObject({ food: { name: 'Oats, rolled' }, amount: 160, unit: 'g' })
    expect(eggs).toMatchObject({ food: { name: 'Egg, whole, raw' }, amount: 2, unit: 'serving:p1' })
    expect(milk).toMatchObject({ food: { name: 'Milk, whole' }, amount: 300, unit: 'ml' })
    expect(dust).toMatchObject({ food: null, line: '1 pinch of unicorn dust' })
  })
  it('takes a pasted list too: bullets, numbers and headings fall away', async () => {
    const text = 'For the oats:\n- 160 g rolled oats\n2) 2 eggs\n• 300 ml milk\n\n'
    const r = await run(alice, 'recipes.import', { text })
    expect(r.status).toBe(200)
    expect(r.json.ingredients.map((i: { food: { name: string } | null }) => i.food?.name)).toEqual(['Oats, rolled', 'Egg, whole, raw', 'Milk, whole'])
    expect(r.json.ingredients[1]).toMatchObject({ amount: 2, unit: 'serving:p1' })
    expect((await run(alice, 'recipes.import', { text: 'Sauce:' })).status).toBe(422)
  })
  it('reads the name and the portions above a pasted list, and takes no ingredient for a name', async () => {
    const bob = await signUp('bob') // imports are counted per person
    const read = async (text: string) => {
      const r = await run(bob, 'recipes.import', { text })
      expect(r.status).toBe(200)
      return r.json as { name: string; servings: number | null; ingredients: { line: string; amount: number | null }[] }
    }
    for (const text of ['Protein oats\nServes 4\n\n160 g rolled oats\n2 eggs', 'Protein oats\n\nServings: 4\nIngredients\n160 g rolled oats\n2 eggs', 'Protein oats\nIngredients:\n160 g rolled oats\n2 eggs\n4 servings']) {
      const r = await read(text)
      expect(r).toMatchObject({ name: 'Protein oats', servings: 4 })
      expect(r.ingredients.map((i) => i.line)).toEqual(['160 g rolled oats', '2 eggs'])
    }
    const plain = await read('milk\n160 g rolled oats\n2 eggs')
    expect(plain).toMatchObject({ name: '', servings: null })
    expect(plain.ingredients.map((i) => i.amount)).toEqual([null, 160, 2])
    expect((await read('2 eggs\n\n160 g rolled oats')).ingredients).toHaveLength(2)
    // a decimal is no numbering, and a list with empty lines between its lines has no name above it
    expect((await read('1. 1.5 kg rolled oats\n0.5 kg rolled oats')).ingredients.map((i) => i.amount)).toEqual([1500, 500])
    expect((await read('Milk\n\n2 eggs\n\n160 g rolled oats')).ingredients).toHaveLength(3)
    expect((await read('Milk\nFor the base:\n2 eggs\nMakes one 9-inch cake'))).toMatchObject({ name: '', servings: null })
    expect((await read('- milk\n\n- 160 g rolled oats')).ingredients).toHaveLength(2)
  })
  it('never fetches into private networks', async () => {
    for (const url of ['http://127.0.0.1/x', 'http://192.168.1.159/', 'https://evil.example/r', 'file:///etc/passwd']) {
      const r = await run(alice, 'recipes.import', { url })
      expect(r.status).toBe(400)
    }
  })
})
