import { describe, expect, it } from 'vitest'
import {
  addsToTotals,
  blankRow,
  doseCount,
  dosesByTime,
  dueDoses,
  elementalPreview,
  emptySupplementForm,
  extraIntakes,
  intakeOf,
  formFromSupplement,
  formProblem,
  isMacroLine,
  lineMeaning,
  macroOf,
  nextFirst,
  nextTake,
  nextTime,
  renamed,
  scheduleFrom,
  supplementBody,
  toggleDay,
  withMacro,
  type Dose
} from './supplements.ts'
import type { Intake, StackItem, SupplementIngredient } from '@forklift/contract/food/types'

function item(name: string, doses: { time: string; taken: boolean }[], servings = 1): StackItem {
  return {
    id: 's-' + name,
    supplementId: 'p-' + name,
    schedule: { times: doses.map(d => d.time), days: [], servings },
    snooze: null,
    favourite: false,
    countsTowardTotals: true,
    active: true,
    supplement: {
      id: 'p-' + name,
      ownerId: null,
      source: 'dsld',
      brand: null,
      name,
      category: 'other',
      form: 'capsule',
      servingQuantity: 1,
      servingUnit: 'capsule',
      servingWeightG: null,
      barcode: null,
      license: 'pd',
      attribution: '',
      sourceUrl: null,
      ingredients: []
    },
    today: { doses: doses.map(d => ({ ...d, servings })), intakeCount: doses.filter(d => d.taken).length }
  }
}
const ing = (p: Partial<SupplementIngredient>): SupplementIngredient => ({
  name: 'x',
  amount: 100,
  unit: 'mg',
  form: null,
  amountBasis: 'nutrient',
  nutrientCode: null,
  elementalAmount: null,
  elementalSource: null,
  ...p
})

describe('doses of the day', () => {
  const stack = [
    item('Zinc', [{ time: '20:00', taken: false }]),
    item(
      'Creatine',
      [
        { time: '08:00', taken: true },
        { time: '20:00', taken: false }
      ],
      2
    ),
    item('D3', [])
  ]
  it('lists every due dose by time, then name', () => {
    expect(dueDoses(stack).map(d => `${d.time} ${d.item.supplement.name}`)).toEqual([
      '08:00 Creatine',
      '20:00 Creatine',
      '20:00 Zinc'
    ])
  })
  it('groups them by time', () => {
    const g = dosesByTime(dueDoses(stack))
    expect(g.map(x => [x.time, x.doses.length])).toEqual([
      ['08:00', 1],
      ['20:00', 2]
    ])
  })
  it('puts what is still to take first and what was taken after it, each by time (#546)', () => {
    const day = (taken: string[], intakes: Intake[] = []) => {
      const at = (name: string, ...times: string[]) =>
        item(
          name,
          times.map(time => ({ time, taken: taken.includes(`${time} ${name}`) }))
        )
      const { open, taken: done } = nextFirst(
        [at('Zinc', '08:00', '20:00'), at('Iron', '08:00'), at('D3', '12:00')],
        intakes
      )
      return [open, done].map(l => l.map(d => `${d.time} ${d.item.supplement.name}`))
    }
    const all = ['08:00 Iron', '08:00 Zinc', '12:00 D3', '20:00 Zinc']
    expect(day([])).toEqual([all, []])
    expect(day(['12:00 D3', '08:00 Iron'])).toEqual([
      ['08:00 Zinc', '20:00 Zinc'],
      ['08:00 Iron', '12:00 D3']
    ])
    expect(day(all)).toEqual([[], all])
    // the intakes can be read before the stack says so
    const intake = { id: 'i', supplementId: 'p-D3', scheduledTime: '12:00' } as Intake
    expect(day([], [intake])[1]).toEqual(['12:00 D3'])
  })
  it('counts taken of due', () => {
    expect(doseCount(stack)).toEqual({ due: 3, taken: 1 })
  })
  it('counts a tap on Take as the next open dose, with the usual servings', () => {
    expect(nextTake(stack[1]!)).toEqual({ scheduledTime: '20:00', servings: 2 })
    expect(nextTake(item('Fish oil', [{ time: '08:00', taken: true }]))).toEqual({ scheduledTime: null, servings: 1 })
    expect(nextTake({ ...stack[2]!, schedule: null })).toEqual({ scheduledTime: null, servings: 1 })
  })
})

describe('a schedule from the form', () => {
  it('sorts the times, keeps each once and drops what is not a time', () => {
    expect(scheduleFrom(['20:00', '08:00', '08:00', '25:00'], [3, 1, 1], 2)).toEqual({
      times: ['08:00', '20:00'],
      days: [1, 3],
      servings: 2
    })
  })
  it('has none without a time, and every day as no days', () => {
    expect(scheduleFrom([], [1], 1)).toBeNull()
    expect(scheduleFrom(['08:00'], [0, 1, 2, 3, 4, 5, 6], null)).toEqual({ times: ['08:00'], days: [], servings: 1 })
  })
  it('toggles a day, and the seventh means every day', () => {
    expect(toggleDay([1, 2], 2)).toEqual([1])
    expect(toggleDay([0, 1, 2, 3, 4, 5], 6)).toEqual([])
  })
  it('offers the next usual time that is not in the list', () => {
    expect(nextTime([])).toBe('08:00')
    expect(nextTime(['08:00', '18:00'])).toBe('12:00')
    expect(nextTime(['08:00', '12:00', '18:00', '21:00'])).toBe('')
  })
})

describe('what was taken outside the schedule', () => {
  const doses = [{ item: { supplementId: 'a' }, time: '08:00', servings: 1, taken: true }] as Dose[]
  const took = (id: string, supplementId: string, scheduledTime: string | null, at: string) =>
    ({ id, supplementId, scheduledTime, takenAt: `2026-12-16T${at}:00Z` }) as Intake
  it('is every intake no dose of the day shows, oldest first', () => {
    const list = [
      took('late', 'b', null, '20:00'),
      took('dose', 'a', '08:00', '08:05'),
      // its time has left the schedule since
      took('moved', 'a', '07:00', '07:00')
    ]
    expect(extraIntakes(list, doses).map(i => i.id)).toEqual(['moved', 'late'])
  })
})

describe('a dose moved to another time after it was taken', () => {
  it('shows what was taken for it, and that is nothing extra', () => {
    const dose = { item: { supplementId: 'a' }, time: '09:00', servings: 1, taken: true, intakeId: 'early' } as Dose
    const early = { id: 'early', supplementId: 'a', scheduledTime: '08:00', takenAt: '2026-12-16T08:02:00Z' } as Intake
    expect(intakeOf(dose, [early])).toBe(early)
    expect(extraIntakes([early], [dose])).toEqual([])
  })
})

describe('what a label line means', () => {
  it('adds to the totals only with a nutrient whose amount is known', () => {
    expect(addsToTotals({ ingredients: [ing({ nutrientCode: null, elementalAmount: null })] })).toBe(false)
    expect(addsToTotals({ ingredients: [ing({ nutrientCode: 'protein', elementalAmount: 7 })] })).toBe(true)
  })
  it('counts a declared or exactly calculated nutrient', () => {
    expect(lineMeaning(ing({ nutrientCode: 'magnesium', elementalAmount: 200, elementalSource: 'declared' }))).toBe(
      'declared'
    )
    expect(lineMeaning(ing({ nutrientCode: 'magnesium', elementalAmount: 200, elementalSource: 'calculated' }))).toBe(
      'calculated'
    )
  })
  it('tells a compound weight with and without its elemental amount apart', () => {
    expect(lineMeaning(ing({ amountBasis: 'compound', nutrientCode: 'magnesium', elementalAmount: 160 }))).toBe(
      'compound-known'
    )
    expect(lineMeaning(ing({ amountBasis: 'compound' }))).toBe('compound-unknown')
  })
  it('does not count other ingredients', () => {
    expect(lineMeaning(ing({ amountBasis: 'ingredient', name: 'Creatine' }))).toBe('not-counted')
    expect(lineMeaning(ing({ nutrientCode: 'zinc', amount: null }))).toBe('not-counted')
  })
  it('previews an elemental amount only for a mass and a known form', () => {
    const c = { id: 'mgo', name: 'Magnesium oxide', formula: 'MgO', nutrient: 'magnesium', fraction: 0.603 }
    expect(elementalPreview(500, 'mg', c)).toBeCloseTo(301.5)
    expect(elementalPreview(500, 'IU', c)).toBeNull()
    expect(elementalPreview(null, 'mg', c)).toBeNull()
    expect(elementalPreview(500, 'mg', undefined)).toBeNull()
  })
})

describe("the macros' own fields", () => {
  const row = (p: object) => ({ ...blankRow(), ...p })
  const scanned = [row({ name: 'per2 scoops', amount: 8.6, unit: 'g', amountBasis: 'ingredient' })]
  it('adds protein to a product whose label was read wrong, and takes it away again (#363)', () => {
    expect(macroOf(scanned, 'protein')).toBeNull()
    const some = withMacro(withMacro(scanned, 'protein', 7), 'energy', 30)
    expect(some.map(r => r.name)).toEqual(['Calories', 'Protein', 'per2 scoops'])
    expect(supplementBody({ ...emptySupplementForm('C'), ingredients: some }).ingredients[1]).toEqual({
      name: 'Protein',
      amount: 7,
      unit: 'g',
      amountBasis: 'nutrient',
      nutrientCode: 'protein',
      compoundId: null
    })
    expect(withMacro(some, 'protein', null).map(r => r.name)).toEqual(['Calories', 'per2 scoops'])
  })
  it('shows a line in mg in grams, and the larger of two', () => {
    const rows = [
      row({ name: 'Protein', amount: 500, unit: 'mg', nutrientCode: 'protein' }),
      row({ name: 'Total protein', amount: 2, unit: 'g', nutrientCode: 'protein' })
    ]
    expect(macroOf(rows, 'protein')).toBe(2)
    expect(macroOf(rows.slice(0, 1), 'protein')).toBe(0.5)
    expect(withMacro(rows, 'protein', 3)).toHaveLength(1)
    // without an amount it stays a line, so it can be seen and deleted
    expect(isMacroLine(row({ name: 'Fat', nutrientCode: 'fat' }))).toBe(false)
  })
  it('finds the nutrient from the name while it is typed, and leaves one that was picked', () => {
    expect(renamed(row({}), 'Vitamin B1').nutrientCode).toBe('vitamin_b1')
    expect(renamed(row({ name: 'Vitamin B1', nutrientCode: 'vitamin_b1' }), 'Vitamin B12').nutrientCode).toBe(
      'vitamin_b12'
    )
    expect(renamed(row({ name: 'Mag', nutrientCode: 'magnesium' }), 'Zinc')).toEqual({ name: 'Zinc' })
    expect(renamed(row({}), 'Protein').nutrientCode).toBe('')
  })
})

describe('a product of your own', () => {
  it('needs a name and a serving size', () => {
    expect(formProblem(emptySupplementForm())).toBe('name')
    expect(formProblem({ ...emptySupplementForm('Mag'), servingQuantity: null })).toBe('serving')
    expect(formProblem(emptySupplementForm('Mag'))).toBeNull()
  })
  it('sends only the lines with a name, a unit only with an amount', () => {
    const f = emptySupplementForm(' Magnesium ')
    f.barcode = '40 12345'
    f.ingredients = [
      {
        key: 'a',
        name: 'Magnesium',
        amount: 200,
        unit: 'mg',
        amountBasis: 'nutrient',
        nutrientCode: 'magnesium',
        compoundId: 'x'
      },
      {
        key: 'b',
        name: 'Magnesium citrate',
        amount: 1000,
        unit: 'mg',
        amountBasis: 'compound',
        nutrientCode: 'magnesium',
        compoundId: 'magnesium_citrate'
      },
      {
        key: 'c',
        name: 'Rice flour',
        amount: null,
        unit: 'mg',
        amountBasis: 'ingredient',
        nutrientCode: '',
        compoundId: ''
      },
      { key: 'd', name: ' ', amount: 5, unit: 'g', amountBasis: 'nutrient', nutrientCode: '', compoundId: '' }
    ]
    const b = supplementBody(f)
    expect(b).toMatchObject({
      name: 'Magnesium',
      brand: null,
      barcode: '4012345',
      servingQuantity: 1,
      servingUnit: 'capsule',
      servingWeightG: null
    })
    expect(b.ingredients).toEqual([
      {
        name: 'Magnesium',
        amount: 200,
        unit: 'mg',
        amountBasis: 'nutrient',
        nutrientCode: 'magnesium',
        compoundId: null
      },
      {
        name: 'Magnesium citrate',
        amount: 1000,
        unit: 'mg',
        amountBasis: 'compound',
        nutrientCode: null,
        compoundId: 'magnesium_citrate'
      },
      { name: 'Rice flour', amount: null, unit: null, amountBasis: 'ingredient', nutrientCode: null, compoundId: null }
    ])
  })
  it('fills the form from a saved product, its chemical form found by name', () => {
    const f = formFromSupplement(
      {
        brand: null,
        name: 'Mag',
        category: 'mineral',
        form: 'tablet',
        servingQuantity: 2,
        servingUnit: 'tablet',
        servingWeightG: null,
        barcode: null,
        ingredients: [ing({ amountBasis: 'compound', form: 'Magnesium oxide', nutrientCode: 'magnesium' })]
      },
      [{ id: 'mgo', name: 'Magnesium oxide', formula: 'MgO', nutrient: 'magnesium', fraction: 0.6 }]
    )
    expect(f.ingredients[0]).toMatchObject({ amountBasis: 'compound', compoundId: 'mgo', nutrientCode: '' })
    expect(supplementBody(f).ingredients[0]!.compoundId).toBe('mgo')
  })
})
