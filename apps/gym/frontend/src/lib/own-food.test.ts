import { describe, expect, it } from 'vitest'
import { bodyFromForm, emptyForm, formFromFood, formProblem, isOwn } from './own-food.ts'
import { categoryLabel } from './food-categories.ts'
import type { Food } from '../types/food.ts'

const food = (p: Partial<Food> = {}): Food => ({
  id: 'f1',
  name: 'Oat bar',
  brand: 'Acme',
  source: 'user',
  basisUnit: 'g',
  nutrients: { energy: 400, protein: 10, sodium: 400 },
  density: null,
  servings: [{ id: 's1', label: 'bar', quantity: 40, unit: 'g' }],
  defaultServingId: 's1',
  packageQuantity: 200,
  packageUnit: 'g',
  category: 'Snacks',
  barcode: '4006381333931',
  ...p
})

describe('a food of your own', () => {
  it('needs a name, the energy, and the serving size when typed per serving', () => {
    const f = emptyForm()
    expect(formProblem(f)).toBe('name')
    expect(formProblem({ ...f, name: 'Bar' })).toBe('energy')
    expect(formProblem({ ...f, name: 'Bar', values: { energy: 0 } })).toBeNull()
    expect(formProblem({ ...f, name: 'Bar', values: { energy: 120 }, per: 'serving' })).toBe('serving')
    expect(formProblem({ ...f, name: 'Bar', values: { energy: 120 }, per: 'serving', servingSize: 30 })).toBeNull()
  })

  it('saves per 100 g with empty lines left out, not zero', () => {
    const b = bodyFromForm(
      { ...emptyForm(' Skyr '), brand: ' ', values: { energy: 63, protein: 11, fat: null } },
      'serving'
    )
    expect(b).toEqual({
      name: 'Skyr',
      brand: null,
      category: null,
      barcode: null,
      basisUnit: 'g',
      nutrients: { energy: 63, protein: 11 },
      servings: [],
      packageQuantity: null
    })
  })

  it('turns values per serving into per 100, sodium in mg as the label has it', () => {
    const b = bodyFromForm(
      { ...emptyForm('Crisps'), per: 'serving', servingSize: 25, values: { energy: 130, sodium: 200, iron: 0.5 } },
      'serving'
    )
    expect(b.nutrients.energy).toBeCloseTo(520)
    expect(b.nutrients.sodium).toBeCloseTo(800)
    expect(b.nutrients.iron).toBeCloseTo(2)
    expect(b.servings).toEqual([{ label: 'serving', quantity: 25, unit: 'g' }])
  })

  it('names the serving and the package in the basis unit', () => {
    const b = bodyFromForm(
      {
        ...emptyForm('Milk'),
        basisUnit: 'ml',
        values: { energy: 64 },
        servingLabel: 'glass',
        servingSize: 250,
        packageSize: 1000
      },
      'serving'
    )
    expect(b.servings).toEqual([{ label: 'glass', quantity: 250, unit: 'ml' }])
    expect(b.packageQuantity).toBe(1000)
  })

  it('fills the form from a food as stored, and keeps its barcode on save', () => {
    const f = formFromFood(food())
    expect(f).toMatchObject({
      name: 'Oat bar',
      brand: 'Acme',
      category: 'Snacks',
      basisUnit: 'g',
      per: '100',
      servingLabel: 'bar',
      servingSize: 40,
      packageSize: 200
    })
    expect(f.values).toMatchObject({ energy: 400, protein: 10, sodium: 400, fat: null })
    const b = bodyFromForm(f, 'serving')
    expect(b.barcode).toBe('4006381333931')
    expect(b.nutrients).toEqual({ energy: 400, protein: 10, sodium: 400 })
  })

  it('tells your own foods from the catalogue', () => {
    expect(isOwn(food())).toBe(true)
    expect(isOwn(food({ source: 'usda' }))).toBe(false)
  })
})

describe('categories', () => {
  it('names USDA groups in plain words and keeps other names', () => {
    expect(categoryLabel('Dairy and Egg Products')).toBe('Dairy and eggs')
    expect(categoryLabel('Snacks')).toBe('Snacks')
  })
})
