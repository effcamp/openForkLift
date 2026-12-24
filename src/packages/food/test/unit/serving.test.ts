// What a label's serving counts, on products like the ones Open Food Facts has.
import { describe, expect, it } from 'vitest'
import { densityFromLabel, fitServing, measuresIn, saysVolume } from '@/modules/sources/serving'
import { normalizeOffProduct } from '@/modules/sources/off'
import type { NormalizedFood } from '@/modules/sources/types'
import { refit } from '@/jobs/import/fix-servings'

describe('sizes in a label', () => {
  it('reads weights and volumes, however they are written', () => {
    expect(measuresIn('1/2 cup (125 ml)')).toEqual([{ quantity: 125, unit: 'ml' }])
    expect(measuresIn('0,5 L')).toEqual([{ quantity: 500, unit: 'ml' }])
    expect(measuresIn('2 biscuits (31g)')).toEqual([{ quantity: 31, unit: 'g' }])
    expect(measuresIn('3 grapes, 1 lemon')).toEqual([])
    expect(['1 litre', '2 Litres', '32 fl oz', '19 FL. OZ'].every(saysVolume)).toBe(true)
    expect(['540 g', '12 oz', 'large'].some(saysVolume)).toBe(false)
  })

  it('knows what a cup weighs when the label says both', () => {
    expect(densityFromLabel('1/2 cup (125 ml) (87 g)')).toBe(0.696)
    expect(densityFromLabel('1 cuil. à soupe (21 g / 15 ml)')).toBe(1.4)
    expect(densityFromLabel('1/2 cup (125 ml)')).toBeNull()
    // what is added to it is not what it weighs
    expect(densityFromLabel('54 g plus 125 ml skim milk')).toBeNull()
    expect(densityFromLabel('500 ml as prepared (16 g)')).toBeNull()
    // nor what becomes of it
    for (const label of ['60 g (250 ml préparé)', '57 g makes 250 ml', '1/4 cup dry (45 g), 175 ml cooked', '45 g (175 ml, cuit)']) expect(densityFromLabel(label), label).toBeNull()
    // two sizes, or a mistake
    expect(densityFromLabel('85 g (125 ml), 125 g (185 ml)')).toBeNull()
    expect(densityFromLabel('1 cup (250 ml) (3 g)')).toBeNull()
  })
})

describe('the serving in its own unit', () => {
  const label = '1/2 cup (125 ml)'
  it('a pack in g typed per 100 g: 100 g was right, the portion was not', () => {
    const f = fitServing({ label, quantity: 125, pack: 'g', nutrients: { energy: 90, protein: 5, fat: 1, carbohydrate: 16 } })
    expect(f).toMatchObject({ basisUnit: 'g', servings: [{ quantity: 125, unit: 'ml' }], defaultServingId: null, density: null })
  })
  it('a pack in g typed per serving: the portion was right, the values are per 100 ml', () => {
    // 80 kcal, 2 g, 6 g and 5 g in 30 ml, as Open Food Facts keeps them
    const nutrients = { energy: 266.666666666667, protein: 6.66666666666667, fat: 20, carbohydrate: 16.6666666666667 }
    const f = fitServing({ label: '2 tbsp (30 ml)', quantity: 30, pack: 'g', nutrients })
    expect(f).toMatchObject({ basisUnit: 'ml', servings: [{ quantity: 30, unit: 'ml' }], defaultServingId: 'serving' })
  })
  it('a label with both sizes needs no answer from anybody', () => {
    const f = fitServing({ label: '125 ml (90 g)', quantity: 125, pack: 'g', nutrients: { energy: 356, protein: 8 } })
    expect(f).toMatchObject({ basisUnit: 'g', servings: [{ quantity: 125, unit: 'ml' }], defaultServingId: 'serving', density: 0.72 })
  })
  it('a serving in g on a bottle in ml goes by weight', () => {
    const f = fitServing({ label: '1 tbsp (14 g)', quantity: 14, pack: 'ml', nutrients: { energy: 642.857142857143 } })
    expect(f).toMatchObject({ basisUnit: 'g', servings: [{ quantity: 14, unit: 'g' }], defaultServingId: 'serving' })
  })
  it('a glass of a drink said in g is one in ml', () => {
    const f = fitServing({ label: '1 cup (250 g)', quantity: 250, pack: 'ml', nutrients: { energy: 45 } })
    expect(f).toMatchObject({ basisUnit: 'ml', servings: [{ quantity: 250, unit: 'ml' }] })
  })
  it('without a unit it is the pack’s, as before', () => {
    expect(fitServing({ label: '1 bar', quantity: 40, pack: 'g', nutrients: { energy: 400 } })).toMatchObject({ basisUnit: 'g', servings: [{ quantity: 40, unit: 'g' }] })
    expect(fitServing({ label: '', quantity: null, pack: 'ml', nutrients: {} })).toEqual({ basisUnit: 'ml', servings: [], defaultServingId: null, density: null })
  })
})

describe('Open Food Facts', () => {
  const tub = {
    code: '4006381333931', product_name: 'Hummus', quantity: '227 g', product_quantity: '227', product_quantity_unit: 'g', serving_size: '2 tbsp (30 ml)', serving_quantity: '30',
    nutriments: { 'energy-kcal_100g': 266.666666666667, proteins_100g: 6.66666666666667, fat_100g: 20, carbohydrates_100g: 16.6666666666667 },
  }
  it('says "per 100g" of values worked out from a serving in ml, and is not believed', () => {
    expect(normalizeOffProduct({ ...tub, nutrition_data_per: '100g' })).toMatchObject({ basisUnit: 'ml', packageQuantity: 227, packageUnit: 'g' })
  })
  it('is believed when it says "per 100ml"', () => {
    const typed = { 'energy-kcal_100g': 160, proteins_100g: 2 }
    expect(normalizeOffProduct({ ...tub, nutriments: typed, nutrition_data_per: '100ml' })?.basisUnit).toBe('ml')
    expect(normalizeOffProduct({ ...tub, nutriments: typed })?.basisUnit).toBe('g')
  })
  it('kcal worked out from kJ say nothing about how it was typed', () => {
    const nutriments = { 'energy-kj_100g': 418, proteins_100g: 5, fat_100g: 2.4, carbohydrates_100g: 11 }
    expect(normalizeOffProduct({ ...tub, serving_size: '200 ml', serving_quantity: 200, nutriments })).toMatchObject({ basisUnit: 'g', nutrientFlags: { energy: 'derived' } })
  })
  it('a stored product is read the same again', () => {
    const now = normalizeOffProduct(tub) as NormalizedFood
    const stored = { ...now, id: 'x', basisUnit: 'g' as const, servings: [{ id: 'serving', label: '2 tbsp (30 ml)', quantity: 30, unit: 'g' as const }] }
    expect(refit(stored)).toEqual({ basisUnit: 'ml', servings: now.servings, defaultServingId: 'serving', density: null })
    expect(refit({ ...now, id: 'x' })).toBeNull()
  })
})
