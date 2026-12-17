// Supplement labels as their text is read: US tables, Canadian running text, and what each line
// becomes in the form.
import { describe, expect, it } from 'vitest'
import { parseSupplement, type SupplementReading } from './supplement-parse.ts'
import { emptySupplementForm, formFromSupplementLabel } from './supplements.ts'
import type { TextBox } from './ocr.ts'
import type { Compound } from '@forklift/contract/food/types'

/** Lines 30 pixels apart; `|` starts a box further to the right. */
const boxes = (...lines: string[]): TextBox[] =>
  lines.flatMap((line, i) =>
    line.split('|').map((text, col): TextBox => {
      const [x, y] = [col * 600, i * 30]
      const w = text.length * 10
      return {
        text: text.trim(),
        score: 1,
        quad: [
          [x, y],
          [x + w, y],
          [x + w, y + 20],
          [x, y + 20]
        ]
      }
    })
  )
const read = (...lines: string[]) => parseSupplement(boxes(...lines))
const said = (r: SupplementReading | null) => r?.lines.map(l => `${l.name} ${l.amount} ${l.unit}`)

describe('a supplement label', () => {
  it('reads a US table: names left, amounts right, percentages and other ingredients left out', () => {
    const r = read(
      'Supplement Facts',
      'Serving Size 2 Capsules',
      'Servings Per Container 60',
      'Amount Per Serving|% Daily Value',
      'Vitamin D3 (as cholecalciferol)|25 mcg (1,000 IU)|125%',
      'Vitamin A (as retinyl palmitate)|900 mcg RAE|100%',
      'Magnesium (as magnesium',
      'glycinate chelate)|200 mg|48%',
      'Ashwagandha Extract|1,200 mg|†',
      '* Percent Daily Values are based on a 2,000 calorie diet',
      'Other Ingredients: Gelatin 100 mg'
    )
    expect(said(r)).toEqual([
      'Vitamin D3 (as cholecalciferol) 25 µg',
      'Vitamin A (as retinyl palmitate) 900 µg',
      'Magnesium (as magnesium glycinate chelate) 200 mg',
      'Ashwagandha Extract 1200 mg'
    ])
    expect(r?.serving).toEqual({ quantity: 2, unit: 'capsule', weightG: null })
  })
  it('reads the running text of a Canadian label, several in a line', () => {
    const r = read(
      'Medicinal ingredients (per softgel): Vitamin D3 1000 IU (25 mcg), Vitamin K2 120 mcg',
      'Non-medicinal ingredients: Sunflower oil 5 g'
    )
    expect(said(r)).toEqual(['Vitamin D3 25 µg', 'Vitamin K2 120 µg'])
    expect(r?.serving).toEqual({ quantity: 1, unit: 'softgel', weightG: null })
  })
  it('reads a powder: its scoop and its weight, calories, and one language of two', () => {
    const r = read(
      'Serving size 1 scoop (32 g)',
      'Calories 120',
      'Protein / Protéines 25 g',
      'Creatine Monohydrate|5 g'
    )
    expect(said(r)).toEqual(['Calories 120 kcal', 'Protein 25 g', 'Creatine Monohydrate 5 g'])
    expect(r?.serving).toEqual({ quantity: 1, unit: 'scoop', weightG: 32 })
  })
  it('takes the serving a Canadian table is headed with as the serving, not as an ingredient (#363)', () => {
    const r = read(
      'Nutrition Facts',
      'Per2 scoops (8.6 g) / pour 2 mesures (8,6 g)',
      'Calories 30',
      'Protein / Protéines 7 g',
      'L-Theanine|245 mg'
    )
    expect(said(r)).toEqual(['Calories 30 kcal', 'Protein 7 g', 'L-Theanine 245 mg'])
    expect(r?.serving).toEqual({ quantity: 2, unit: 'scoop', weightG: 8.6 })
    for (const only of ['per2 scoops (8.6 g)', 'Per serving (8.6 g)', '2 level scoops 8.6 g'])
      expect(read(only, 'Hydrolyzed collagen')).toBeNull()
  })
  it('is null without an ingredient that has an amount', () => {
    expect(read('Vitamin D3', 'Take 1 capsule daily', 'Net wt 300 g')).toBeNull()
  })
})

it('fills the form, telling the nutrient, the weight of a salt and anything else apart', () => {
  const compounds = [{ id: 'creatine_monohydrate', name: 'Creatine monohydrate' }] as Compound[]
  const line = (name: string) => ({ name, amount: 5, unit: 'mg' as const })
  const names = ['Vitamin B12 (methylcobalamin)', 'Zinc', 'Creatine Monohydrate', 'Magnesium Citrate', 'Ashwagandha']
  const form = formFromSupplementLabel(
    emptySupplementForm('Mine'),
    { lines: names.map(line), serving: { quantity: 1, unit: 'scoop', weightG: 5 } },
    compounds
  )
  expect(form).toMatchObject({
    name: 'Mine',
    servingQuantity: 1,
    servingUnit: 'scoop',
    servingWeightG: 5,
    form: 'powder'
  })
  expect(form.ingredients.map(i => [i.amountBasis, i.nutrientCode, i.compoundId])).toEqual([
    ['nutrient', 'vitamin_b12', ''],
    ['nutrient', 'zinc', ''],
    ['compound', '', 'creatine_monohydrate'],
    // which magnesium citrate is not on the label, so it is not guessed
    ['compound', '', ''],
    ['ingredient', '', '']
  ])
})
