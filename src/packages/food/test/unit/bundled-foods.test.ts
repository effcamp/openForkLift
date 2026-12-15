import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { packFood, unpackFood, type DatasetHeader } from '@/jobs/import/bundled'
import { readMatchingLines } from '@/jobs/import/lib'
import { sameFoodKey } from '@/modules/foods/text'
import { hasUsableLabel, normalizeOffProduct, offCsvProduct } from '@/modules/sources/off'
import type { NormalizedFood } from '@/modules/sources/types'
import { normalizeFdcFood } from '@/modules/sources/usda'

const dir = mkdtempSync(path.join(os.tmpdir(), 'foods-'))
afterAll(() => rmSync(dir, { recursive: true }))

/** The food a source's record becomes; these always are one. */
function food(f: NormalizedFood | null): NormalizedFood {
  if (!f) throw new Error('not a food')
  return f
}

describe('a bundled dataset', () => {
  it('gives every food back as it was packed', () => {
    const milk = food(normalizeFdcFood({
      fdcId: 7, description: 'Milk, whole', dataType: 'SR Legacy', publicationDate: '2019-04-01', foodCategory: { description: 'Dairy and Egg Products' },
      foodNutrients: [{ nutrientId: 1008, unitName: 'KCAL', value: 61 }], foodPortions: [{ id: 3, amount: 1, modifier: 'cup', gramWeight: 244, measureUnit: { name: 'undetermined' } }],
    }))
    const header: DatasetHeader = { dataset: 'x', version: '1', source: 'usda', license: milk.license, attribution: milk.attribution, url: 'https://fdc.nal.usda.gov/food-details/{id}/nutrients', foods: 1 }
    const back = unpackFood(packFood(milk), header)
    expect({ ...back, sourceUpdatedAt: null }).toEqual({ ...milk, sourceUpdatedAt: null })
    expect(back.sourceUpdatedAt?.toISOString().slice(0, 10)).toBe('2019-04-01')
  })
})

describe('the same food from several sources', () => {
  it('has one key, whatever the word order, plurals and filler', () => {
    const key = sameFoodKey('Bananas, raw', null)
    expect(sameFoodKey('Banana, raw', null)).toBe(key)
    expect(sameFoodKey('Raw banana', null)).toBe(key)
    expect(sameFoodKey('Cheese, cheddar', null)).toBe(sameFoodKey('Cheddar cheese', null))
    expect(sameFoodKey('Potatoes', null)).toBe(sameFoodKey('Potato', null))
    expect(sameFoodKey('Blueberries, raw', null)).toBe(sameFoodKey('Blueberry, raw', null))
  })
  it('keeps different foods and brands apart', () => {
    expect(sameFoodKey('Banana, dried', null)).not.toBe(sameFoodKey('Banana, raw', null))
    expect(sameFoodKey('Milk, 2%', 'Neilson')).not.toBe(sameFoodKey('Milk, 2%', 'Sealtest'))
    expect(sameFoodKey('Hummus', null)).not.toBe(sameFoodKey('Humus soil', null))
  })
})

describe('the Open Food Facts CSV export', () => {
  const head = ['code', 'product_name', 'brands', 'categories_tags', 'countries_tags', 'quantity', 'serving_size', 'serving_quantity', 'unique_scans_n', 'last_modified_t', 'energy-kcal_100g', 'proteins_100g', 'fat_100g', 'carbohydrates_100g', 'sodium_100g']
  const row = (...cells: string[]) => Object.fromEntries(head.map((h, i) => [h, cells[i] ?? '']))
  const milk = () => row('5449000000996', '2% Milk', 'Neilson', 'en:dairies,en:milks', 'en:canada', '', '1 cup (250 ml)', '250', '12', '1700000000', '52', '3.6', '2', '4.8', '0.048')

  it('becomes the same food as from the API, per 100 ml when the serving is', () => {
    const f = food(normalizeOffProduct(offCsvProduct(milk())))
    expect(f).toMatchObject({ source: 'off', name: '2% Milk', brand: 'Neilson', category: 'milks', basisUnit: 'ml', popularity: 12, nutrients: { energy: 52, protein: 3.6, fat: 2, carbohydrate: 4.8, sodium: 48 } })
    expect(hasUsableLabel(f)).toBe(true)
  })
  it('is left out without the macros, or with values nothing has', () => {
    expect(hasUsableLabel(food(normalizeOffProduct(offCsvProduct({ ...milk(), proteins_100g: '' }))))).toBe(false)
    expect(hasUsableLabel(food(normalizeOffProduct(offCsvProduct({ ...milk(), 'energy-kcal_100g': '2100' }))))).toBe(false)
  })
  it('is read line by line across chunks, only the lines of the country', async () => {
    const other = `1\tx\t${'é'.repeat(50_000)}\ten:france`
    const lines = ['code\tcountries', other, '2\ten:canada', other, '3\tb\0ad\ten:canada,en:france', '4\ten:canada']
    const file = path.join(dir, 'p.csv.gz')
    writeFileSync(file, gzipSync(lines.join('\r\n')))
    const got: string[] = []
    for await (const l of readMatchingLines(file, 'en:canada', { userAgent: 'test', keepFirst: true })) got.push(l)
    expect(got).toEqual(['code\tcountries', '2\ten:canada', '3\tbad\ten:canada,en:france', '4\ten:canada'])
  })
})
