import { describe, expect, it } from 'vitest'
import {
  amountLabel,
  basisOf,
  convertAmount,
  defaultAmount,
  isPiece,
  needsWeight,
  niceAmount,
  nutrientsFor,
  toBasis,
  unitOptions
} from './food-amount.ts'
import { AMOUNT_CASES } from '@forklift/contract/food/amount-cases'
import type { Food, NutritionBasis } from '@forklift/contract/food/types'

// USDA's banana: per 100 g, one peeled banana is 115 g.
const banana: NutritionBasis = {
  basisUnit: 'g',
  nutrients: { energy: 97, protein: 0.74, carbohydrate: 23, fat: 0.29 },
  density: null,
  servings: [
    { id: 'p267795', unit: 'g', label: '1 Banana Peeled', quantity: 115 },
    { id: 'p312674', unit: 'g', label: '1 reference serving', quantity: 140 }
  ],
  defaultServingId: 'p267795',
  packageQuantity: null
}
// A drink per 100 ml with a density, sold as a 330 ml can.
const cola: NutritionBasis = {
  basisUnit: 'ml',
  nutrients: { energy: 42, carbohydrate: 10.6 },
  density: 1.04,
  servings: [],
  packageQuantity: { quantity: 330, unit: 'ml' }
}
// A label that states nutrients per bar only, plus the bar's weight.
const bar: NutritionBasis = {
  basisUnit: 'serving',
  nutrients: { energy: 200, protein: 20 },
  servings: [{ id: 's1', unit: 'g', label: '1 bar', quantity: 60 }],
  defaultServingId: 's1'
}
// Per capsule, no weight at all.
const capsule: NutritionBasis = {
  basisUnit: 'serving',
  nutrients: { energy: 5 },
  servings: [{ id: 'c', unit: 'serving', label: '1 capsule', quantity: 1 }]
}

describe('toBasis', () => {
  it('reads grams, kilograms and servings into the basis unit', () => {
    expect(toBasis(banana, 150, 'g')).toBe(150)
    expect(toBasis(banana, 0.2, 'kg')).toBe(200)
    expect(toBasis(banana, 2, 'serving:p267795')).toBe(230)
    expect(toBasis(banana, 1, 'serving')).toBe(115) // the default serving
  })
  it('converts between weight and volume only with a density', () => {
    expect(toBasis(cola, 104, 'g')).toBeCloseTo(100)
    expect(toBasis(banana, 100, 'ml')).toBeNull()
  })
  it('takes the package and servings that state no weight', () => {
    expect(toBasis(cola, 1, 'package')).toBe(330)
    expect(toBasis(bar, 2, 'serving:s1')).toBe(2)
    expect(toBasis(bar, 30, 'g')).toBe(0.5)
    expect(toBasis(capsule, 3, 'serving:c')).toBe(3)
    expect(toBasis(capsule, 10, 'g')).toBeNull()
  })
  it('refuses what is not an amount', () => {
    expect(toBasis(banana, 0, 'g')).toBeNull()
    expect(toBasis(banana, -1, 'g')).toBeNull()
    expect(toBasis(banana, Number.NaN, 'g')).toBeNull()
    expect(toBasis(banana, 1, 'cup')).toBeNull()
    expect(toBasis(banana, 1, 'serving:nope')).toBeNull()
  })
})

// the server's own sum runs the same ones (src/packages/food/test/unit/amount-cases.test.ts)
it.each(AMOUNT_CASES)('works out $says', ({ food, amount, unit, kcal }) => {
  const got = nutrientsFor(food, amount, unit)?.energy ?? null
  expect(got && Number(got.toFixed(5))).toBe(kcal && Number(kcal.toFixed(5)))
})

describe('a food in grams with a serving in ml', () => {
  const beans = AMOUNT_CASES.find(c => c.unit === 'cup')?.food ?? bar
  it('asks what a volume weighs, and only then', () => {
    expect(['cup', 'ml', 'serving:serving'].every(u => needsWeight(beans, u))).toBe(true)
    expect(['g', 'kg', 'package', 'serving:gone'].some(u => needsWeight(beans, u))).toBe(false)
    expect(needsWeight({ ...beans, density: 0.7 }, 'cup')).toBe(false)
    expect(needsWeight({ ...beans, basisUnit: 'ml' }, 'g')).toBe(true)
    expect(needsWeight(bar, 'ml')).toBe(false)
  })
  it('offers cups and spoons once it is known, and starts at what can be worked out', () => {
    expect(unitOptions(beans).map(o => o.value)).toEqual(['g', 'kg', 'serving:serving', 'package'])
    const known = { ...beans, density: 0.7 }
    const units = ['g', 'kg', 'ml', 'cup', 'tbsp', 'tsp', 'serving:serving', 'package']
    expect(unitOptions(known).map(o => o.value)).toEqual(units)
    const first = { ...beans, defaultServingId: 'serving' }
    expect(defaultAmount(first)).toEqual({ amount: 100, unit: 'g' })
    expect(defaultAmount({ ...first, density: 0.7 })).toEqual({ amount: 1, unit: 'serving:serving' })
    expect(convertAmount(known, 1, 'cup', 'g')).toBe(166)
  })
})

describe('nutrientsFor', () => {
  it('scales what is known and leaves the unknown unknown', () => {
    const n = nutrientsFor(banana, 1, 'serving:p267795')!
    expect(n.energy).toBeCloseTo(111.55)
    expect(n.protein).toBeCloseTo(0.851)
    expect('fibre' in n).toBe(false)
  })
  it('keeps zero as zero', () => {
    expect(nutrientsFor({ basisUnit: 'g', nutrients: { energy: 0 } }, 250, 'g')).toEqual({ energy: 0 })
  })
  it('counts per serving for a per-serving label', () => {
    expect(nutrientsFor(bar, 90, 'g')).toEqual({ energy: 300, protein: 30 })
  })
  it('is null when the amount cannot be worked out', () => {
    expect(nutrientsFor(banana, 1, 'l')).toBeNull()
  })
})

describe('unitOptions', () => {
  it("offers weight first, then the food's own portions", () => {
    expect(unitOptions(banana).map(o => o.value)).toEqual(['g', 'kg', 'serving:p267795', 'serving:p312674'])
    expect(unitOptions(banana)[2]!.label).toBe('1 Banana Peeled (115 g)')
  })
  it('says a portion’s size once when its name already has it (#290)', () => {
    const named = (label: string, quantity: number, unit: 'g' | 'ml') =>
      unitOptions({ ...bar, servings: [{ id: 's', unit, label, quantity }] })[0]?.label
    expect(named('1 portion (250 ml)', 250, 'ml')).toBe('1 portion (250 ml)')
    expect(named('2 biscuits (31g)', 31, 'g')).toBe('2 biscuits (31g)')
    expect(named('0,5 L', 500, 'ml')).toBe('0,5 L (500 ml)')
    expect(named('1 cup (1250 ml)', 250, 'ml')).toBe('1 cup (1250 ml) (250 ml)')
  })
  it('offers volume first for a drink, weight too with a density, and the package', () => {
    expect(unitOptions(cola).map(o => o.value)).toEqual(['ml', 'l', 'cup', 'tbsp', 'tsp', 'g', 'kg', 'package'])
  })
  it('puts the label serving first for a per-serving food', () => {
    expect(unitOptions(bar).map(o => o.value)).toEqual(['serving:s1', 'g', 'kg'])
    expect(unitOptions(capsule)).toEqual([{ value: 'serving:c', label: '1 capsule' }])
  })
  it('offers ounces, cups and spoons first with imperial amounts', () => {
    expect(unitOptions(banana, true).map(o => o.value)).toEqual(['oz', 'lb', 'g', 'serving:p267795', 'serving:p312674'])
    expect(unitOptions(cola, true).map(o => o.value)).toEqual([
      'fl_oz',
      'cup',
      'tbsp',
      'tsp',
      'ml',
      'oz',
      'lb',
      'g',
      'package'
    ])
    expect(unitOptions(cola, true)[0]!.label).toBe('fl oz')
  })
})

describe('defaultAmount', () => {
  it('starts a catalogue food at one piece when it counts in pieces', () => {
    expect(defaultAmount(banana)).toEqual({ amount: 1, unit: 'serving:p267795' })
  })
  it('never starts at a reference serving', () => {
    const b = { ...banana, servings: [banana.servings![1]!], defaultServingId: 'p312674' }
    expect(defaultAmount(b)).toEqual({ amount: 100, unit: 'g' })
  })
  it('starts a product at its own label serving, a drink at 100 ml', () => {
    expect(defaultAmount(bar)).toEqual({ amount: 1, unit: 'serving:s1' })
    expect(defaultAmount(cola)).toEqual({ amount: 100, unit: 'ml' })
  })
  it('starts at 3.5 oz or 8 fl oz with imperial amounts', () => {
    const b = { ...banana, servings: [banana.servings![1]!], defaultServingId: 'p312674' }
    expect(defaultAmount(b, true)).toEqual({ amount: 3.5, unit: 'oz' })
    expect(defaultAmount(cola, true)).toEqual({ amount: 8, unit: 'fl_oz' })
    expect(defaultAmount(bar, true)).toEqual({ amount: 1, unit: 'serving:s1' })
  })
  it('knows a piece from a measure', () => {
    expect(isPiece('1 egg')).toBe(true)
    expect(isPiece('1 medium banana')).toBe(true)
    expect(isPiece('1 cup')).toBe(false)
    expect(isPiece('2 slices')).toBe(false)
  })
})

describe('convertAmount', () => {
  it('keeps the quantity across units', () => {
    expect(convertAmount(banana, 1, 'serving:p267795', 'g')).toBe(115)
    expect(convertAmount(banana, 230, 'g', 'serving:p267795')).toBe(2)
    expect(convertAmount(cola, 330, 'ml', 'g')).toBe(343)
    expect(convertAmount(banana, 1500, 'g', 'kg')).toBe(1.5)
    expect(convertAmount(banana, 100, 'g', 'oz')).toBe(3.5)
    expect(convertAmount(cola, 1, 'cup', 'ml')).toBe(237)
    expect(amountLabel(cola, 8, 'fl_oz')).toBe('8 fl oz')
  })
  it("falls back to the new unit's start when the two do not relate", () => {
    expect(convertAmount(capsule, 2, 'serving:c', 'g')).toBe(100)
    expect(convertAmount(banana, null, 'g', 'serving:p267795')).toBe(1)
  })
  it('rounds the way a person types', () => {
    expect(niceAmount(114.6, 'g')).toBe(115)
    expect(niceAmount(1.3, 'serving:x')).toBe(1.25)
    expect(niceAmount(0.04, 'kg')).toBe(0.1)
  })
})

describe('basisOf and amountLabel', () => {
  it("reads a catalogue food's package", () => {
    const f = {
      id: 'x',
      name: 'Cola',
      brand: null,
      source: 'off',
      basisUnit: 'ml',
      nutrients: {},
      density: null,
      servings: [],
      defaultServingId: null,
      packageQuantity: 330,
      packageUnit: 'ml'
    } as Food
    expect(basisOf(f).packageQuantity).toEqual({ quantity: 330, unit: 'ml' })
    expect(basisOf({ ...f, packageUnit: null }).packageQuantity).toBeNull()
  })
  it('reads an amount back', () => {
    expect(amountLabel(banana, 115, 'g')).toBe('115 g')
    expect(amountLabel(banana, 1.5, 'serving:p267795')).toBe('1.5 × 1 Banana Peeled')
    expect(amountLabel(cola, 2, 'package')).toBe('2 × package')
  })
})
