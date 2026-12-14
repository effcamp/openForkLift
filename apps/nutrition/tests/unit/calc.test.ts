import { describe, expect, it } from 'vitest'
import {
  computeRecipe,
  energyLooksInconsistent,
  equivalentAmount,
  nutrientsFor,
  resolveToBasis,
  scaleNutrients,
  sumNutrients,
  type NutritionBasis
} from '@/lib/nutrients/calc'
import { ConversionError, kcalToKj, kjToKcal, convertNutrientMass, parseNutrientUnit } from '@/lib/nutrients/units'
import { cleanNutrients, completeness } from '@/lib/nutrients/registry'

const oats: NutritionBasis = {
  basisUnit: 'g',
  nutrients: { energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5, fibre: 10.1, sugars: 1 },
  servings: [{ id: 'cup', label: '1 cup', quantity: 81, unit: 'g' }],
  defaultServingId: 'cup',
  packageQuantity: { quantity: 500, unit: 'g' }
}
const milk: NutritionBasis = {
  basisUnit: 'ml',
  nutrients: { energy: 64, protein: 3.3, fat: 3.5, carbohydrate: 4.8 },
  density: 1.03
}
const capsule: NutritionBasis = {
  basisUnit: 'serving',
  nutrients: { magnesium: 200 },
  servings: [{ id: 'cap', label: '2 capsules', quantity: 1, unit: 'serving' }]
}

describe('quantity resolution', () => {
  it('resolves mass units against a gram basis', () => {
    expect(resolveToBasis(oats, { amount: 50, unit: 'g' })).toBe(50)
    expect(resolveToBasis(oats, { amount: 0.1, unit: 'kg' })).toBeCloseTo(100)
    expect(resolveToBasis(oats, { amount: 1, unit: 'oz' })).toBeCloseTo(28.3495, 3)
  })
  it('resolves servings and packages', () => {
    expect(resolveToBasis(oats, { amount: 2, unit: 'serving' })).toBe(162)
    expect(resolveToBasis(oats, { amount: 1, unit: 'serving:cup' })).toBe(81)
    expect(resolveToBasis(oats, { amount: 0.5, unit: 'package' })).toBe(250)
  })
  it('converts g <-> ml only with a density', () => {
    expect(resolveToBasis(milk, { amount: 103, unit: 'g' })).toBeCloseTo(100)
    expect(resolveToBasis(milk, { amount: 1, unit: 'cup' })).toBeCloseTo(236.588, 2)
    expect(() => resolveToBasis(oats, { amount: 100, unit: 'ml' })).toThrow(ConversionError)
    try {
      resolveToBasis(oats, { amount: 100, unit: 'ml' })
    } catch (e) {
      expect((e as ConversionError).code).toBe('needs_density')
    }
  })
  it('refuses grams for a per-serving label without a serving weight', () => {
    expect(() => resolveToBasis(capsule, { amount: 5, unit: 'g' })).toThrow(/per serving/)
    expect(resolveToBasis(capsule, { amount: 2, unit: 'serving' })).toBe(2)
  })
  it('rejects zero, negative and non-finite amounts and unknown units', () => {
    for (const amount of [0, -1, Number.NaN, Infinity])
      expect(() => resolveToBasis(oats, { amount, unit: 'g' })).toThrow(ConversionError)
    expect(() => resolveToBasis(oats, { amount: 1, unit: 'bucket' })).toThrow(/Unknown unit/)
  })
  it('reports gram equivalents', () => {
    expect(equivalentAmount(oats, { amount: 1, unit: 'serving' })).toEqual({ quantity: 81, unit: 'g' })
    expect(equivalentAmount(capsule, { amount: 1, unit: 'serving' })).toBeNull()
  })
})

describe('scaling', () => {
  it('scales linearly and keeps measured zeros', () => {
    const r = scaleNutrients({ energy: 200, fat: 0 }, 0.5)
    expect(r).toEqual({ energy: 100, fat: 0 })
  })
  it('never invents unknown nutrients', () => {
    const r = nutrientsFor(milk, { amount: 250, unit: 'ml' })
    expect(r.nutrients.energy).toBeCloseTo(160)
    expect(r.nutrients.protein).toBeCloseTo(8.25)
    expect('fibre' in r.nutrients).toBe(false)
    expect('sugars' in r.nutrients).toBe(false)
  })
  it('scales a serving correctly when the serving quantity changes', () => {
    const one = nutrientsFor(oats, { amount: 1, unit: 'serving' }).nutrients.protein!
    const half = nutrientsFor(oats, { amount: 0.5, unit: 'serving' }).nutrients.protein!
    expect(one).toBeCloseTo(13.2 * 0.81)
    expect(half).toBeCloseTo(one / 2)
  })
})

describe('totals and missing values', () => {
  it('sums known values and marks partial totals with a missing count', () => {
    const t = sumNutrients([
      { nutrients: { energy: 100, protein: 10, fibre: 2 } },
      { nutrients: { energy: 50, protein: 0 } },
      { nutrients: { energy: 25 } }
    ])
    expect(t.totals.energy).toBe(175)
    expect(t.flags.energy).toBeUndefined()
    expect(t.totals.protein).toBe(10)
    expect(t.flags.protein).toBe('partial')
    expect(t.missing.protein).toBe(1)
    expect(t.missing.fibre).toBe(2)
    expect('sugars' in t.totals).toBe(false)
    expect(t.count).toBe(3)
  })
  it('a total of measured zeros is a real zero, not unknown', () => {
    const t = sumNutrients([{ nutrients: { fat: 0 } }, { nutrients: { fat: 0 } }])
    expect(t.totals.fat).toBe(0)
    expect(t.flags.fat).toBeUndefined()
  })
  it('carries estimates through', () => {
    const t = sumNutrients([
      { nutrients: { energy: 100 }, flags: { energy: 'estimated' } },
      { nutrients: { energy: 1 } }
    ])
    expect(t.flags.energy).toBe('estimated')
  })
  it('an empty day has no totals', () => {
    expect(sumNutrients([]).totals).toEqual({})
  })
})

describe('recipes', () => {
  it('computes totals, per-serving and a per-100 g basis from ingredients', () => {
    const r = computeRecipe(
      [
        { food: oats, quantity: { amount: 80, unit: 'g' } },
        { food: milk, quantity: { amount: 200, unit: 'ml' } }
      ],
      { servings: 2 }
    )
    expect(r.total.energy).toBeCloseTo(379 * 0.8 + 64 * 2)
    expect(r.perServing.energy).toBeCloseTo(r.total.energy! / 2)
    expect(r.rawWeightG).toBeCloseTo(80 + 206)
    expect(r.basis.basisUnit).toBe('g')
    expect(r.basis.nutrients.energy! * (r.weightG! / 100)).toBeCloseTo(r.total.energy!)
    // fibre is unknown for milk: the recipe's fibre is a lower bound
    expect(r.flags.fibre).toBe('partial')
    expect(r.flags.energy).toBe('calculated')
  })
  it('uses the cooked weight for the basis when given', () => {
    const r = computeRecipe([{ food: oats, quantity: { amount: 100, unit: 'g' } }], { servings: 1, cookedWeightG: 250 })
    expect(r.basis.nutrients.energy).toBeCloseTo(379 * (100 / 250))
    // logging 250 g of the cooked dish gives back the whole recipe
    expect(nutrientsFor(r.basis, { amount: 250, unit: 'g' }).nutrients.energy).toBeCloseTo(379)
  })
  it('falls back to a per-portion basis when an ingredient has no weight', () => {
    const r = computeRecipe([{ food: capsule, quantity: { amount: 1, unit: 'serving' } }], { servings: 1 })
    expect(r.rawWeightG).toBeNull()
    expect(r.basis.basisUnit).toBe('serving')
    expect(nutrientsFor(r.basis, { amount: 1, unit: 'serving' }).nutrients.magnesium).toBe(200)
  })
})

describe('units and registry helpers', () => {
  it('converts energy and nutrient mass', () => {
    expect(kcalToKj(100)).toBeCloseTo(418.4)
    expect(kjToKcal(418.4)).toBeCloseTo(100)
    expect(convertNutrientMass(1, 'g', 'mg')).toBe(1000)
    expect(convertNutrientMass(2500, 'µg', 'mg')).toBeCloseTo(2.5)
  })
  it('parses provider unit spellings', () => {
    expect(parseNutrientUnit('mcg')).toBe('µg')
    expect(parseNutrientUnit('Gram(s)')).toBe('g')
    expect(parseNutrientUnit('IU')).toBeNull()
  })
  it('cleans input maps and keeps zeros', () => {
    expect(cleanNutrients({ energy: '120', fat: 0, bogus: 5, protein: -1, sugars: Number.NaN })).toEqual({
      energy: 120,
      fat: 0
    })
  })
  it('scores completeness on core nutrients', () => {
    expect(completeness({})).toBe(0)
    expect(
      completeness({ energy: 1, protein: 1, carbohydrate: 1, fat: 1, fibre: 1, sugars: 1, saturated_fat: 1, sodium: 1 })
    ).toBe(1)
  })
  it('flags labels whose energy disagrees with the macros', () => {
    expect(energyLooksInconsistent({ energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5 })).toBe(false)
    expect(energyLooksInconsistent({ energy: 50, protein: 20, carbohydrate: 50, fat: 10 })).toBe(true)
  })
})
