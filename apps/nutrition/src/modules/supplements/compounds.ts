// Chemical forms and their elemental content.
//
// "500 mg magnesium citrate" is NOT 500 mg of magnesium. Labels in the US declare minerals as
// the element ("Magnesium 200 mg, as citrate"); many EU products declare the compound weight.
// openNutrition only turns a compound weight into an elemental amount when the user picks an
// exactly defined compound below; the fraction is computed from the formula, never guessed,
// and the result is marked "calculated". Hydration state matters (calcium citrate
// tetrahydrate holds less calcium than the anhydrous salt), so each entry names one.

import type { NutrientCode } from '@/lib/nutrients/registry'

const ATOMIC_MASS: Record<string, number> = {
  H: 1.008,
  C: 12.011,
  N: 14.007,
  O: 15.999,
  Mg: 24.305,
  Zn: 65.38,
  Ca: 40.078,
  Fe: 55.845,
  K: 39.098,
  Na: 22.99,
  Cl: 35.45,
  S: 32.06
}

export interface Compound {
  id: string
  name: string
  formula: string
  /** element counts of one formula unit, water of hydration included */
  composition: Record<string, number>
  element: string
  nutrient: NutrientCode
}

const CIT = { C: 6, H: 5, O: 7 }
const GLY = { C: 2, H: 4, N: 1, O: 2 }
const W = { H: 2, O: 1 }
function sum(...parts: [number, Record<string, number>][]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, f] of parts) for (const [e, n] of Object.entries(f)) out[e] = (out[e] ?? 0) + n * k
  return out
}

export const COMPOUNDS: Compound[] = [
  {
    id: 'magnesium_oxide',
    name: 'Magnesium oxide',
    formula: 'MgO',
    composition: { Mg: 1, O: 1 },
    element: 'Mg',
    nutrient: 'magnesium'
  },
  {
    id: 'magnesium_citrate',
    name: 'Magnesium citrate (trimagnesium dicitrate, anhydrous)',
    formula: 'Mg3(C6H5O7)2',
    composition: sum([1, { Mg: 3 }], [2, CIT]),
    element: 'Mg',
    nutrient: 'magnesium'
  },
  {
    id: 'magnesium_bisglycinate',
    name: 'Magnesium bisglycinate',
    formula: 'Mg(C2H4NO2)2',
    composition: sum([1, { Mg: 1 }], [2, GLY]),
    element: 'Mg',
    nutrient: 'magnesium'
  },
  {
    id: 'magnesium_chloride_hexahydrate',
    name: 'Magnesium chloride hexahydrate',
    formula: 'MgCl2·6H2O',
    composition: sum([1, { Mg: 1, Cl: 2 }], [6, W]),
    element: 'Mg',
    nutrient: 'magnesium'
  },
  {
    id: 'magnesium_carbonate',
    name: 'Magnesium carbonate',
    formula: 'MgCO3',
    composition: { Mg: 1, C: 1, O: 3 },
    element: 'Mg',
    nutrient: 'magnesium'
  },
  {
    id: 'zinc_gluconate',
    name: 'Zinc gluconate (anhydrous)',
    formula: 'C12H22O14Zn',
    composition: { C: 12, H: 22, O: 14, Zn: 1 },
    element: 'Zn',
    nutrient: 'zinc'
  },
  {
    id: 'zinc_picolinate',
    name: 'Zinc picolinate',
    formula: 'Zn(C6H4NO2)2',
    composition: sum([1, { Zn: 1 }], [2, { C: 6, H: 4, N: 1, O: 2 }]),
    element: 'Zn',
    nutrient: 'zinc'
  },
  {
    id: 'zinc_oxide',
    name: 'Zinc oxide',
    formula: 'ZnO',
    composition: { Zn: 1, O: 1 },
    element: 'Zn',
    nutrient: 'zinc'
  },
  {
    id: 'zinc_bisglycinate',
    name: 'Zinc bisglycinate',
    formula: 'Zn(C2H4NO2)2',
    composition: sum([1, { Zn: 1 }], [2, GLY]),
    element: 'Zn',
    nutrient: 'zinc'
  },
  {
    id: 'calcium_carbonate',
    name: 'Calcium carbonate',
    formula: 'CaCO3',
    composition: { Ca: 1, C: 1, O: 3 },
    element: 'Ca',
    nutrient: 'calcium'
  },
  {
    id: 'calcium_citrate_tetrahydrate',
    name: 'Calcium citrate tetrahydrate',
    formula: 'Ca3(C6H5O7)2·4H2O',
    composition: sum([1, { Ca: 3 }], [2, CIT], [4, W]),
    element: 'Ca',
    nutrient: 'calcium'
  },
  {
    id: 'ferrous_bisglycinate',
    name: 'Ferrous bisglycinate',
    formula: 'Fe(C2H4NO2)2',
    composition: sum([1, { Fe: 1 }], [2, GLY]),
    element: 'Fe',
    nutrient: 'iron'
  },
  {
    id: 'ferrous_sulfate_heptahydrate',
    name: 'Ferrous sulfate heptahydrate',
    formula: 'FeSO4·7H2O',
    composition: sum([1, { Fe: 1, S: 1, O: 4 }], [7, W]),
    element: 'Fe',
    nutrient: 'iron'
  },
  {
    id: 'ferrous_fumarate',
    name: 'Ferrous fumarate',
    formula: 'C4H2FeO4',
    composition: { C: 4, H: 2, Fe: 1, O: 4 },
    element: 'Fe',
    nutrient: 'iron'
  },
  {
    id: 'potassium_citrate_monohydrate',
    name: 'Potassium citrate monohydrate',
    formula: 'K3C6H5O7·H2O',
    composition: sum([1, { K: 3 }], [1, CIT], [1, W]),
    element: 'K',
    nutrient: 'potassium'
  },
  {
    id: 'potassium_chloride',
    name: 'Potassium chloride',
    formula: 'KCl',
    composition: { K: 1, Cl: 1 },
    element: 'K',
    nutrient: 'potassium'
  },
  {
    id: 'sodium_chloride',
    name: 'Sodium chloride (salt)',
    formula: 'NaCl',
    composition: { Na: 1, Cl: 1 },
    element: 'Na',
    nutrient: 'sodium'
  },
  {
    id: 'creatine_monohydrate',
    name: 'Creatine monohydrate',
    formula: 'C4H9N3O2·H2O',
    composition: { C: 4, H: 11, N: 3, O: 3 },
    element: 'creatine',
    nutrient: 'creatine'
  },
  {
    id: 'creatine_hcl',
    name: 'Creatine hydrochloride',
    formula: 'C4H9N3O2·HCl',
    composition: { C: 4, H: 10, N: 3, O: 2, Cl: 1 },
    element: 'creatine',
    nutrient: 'creatine'
  }
]

export const COMPOUND_BY_ID = Object.fromEntries(COMPOUNDS.map(c => [c.id, c])) as Record<string, Compound>

export function molarMass(composition: Record<string, number>): number {
  let m = 0
  for (const [el, n] of Object.entries(composition)) {
    const a = ATOMIC_MASS[el]
    if (a === undefined) throw new Error(`Unknown element ${el}`)
    m += a * n
  }
  return m
}

/** Mass fraction of the nutrient in one formula unit, 0..1. */
export function elementalFraction(c: Compound): number {
  if (c.element === 'creatine') return molarMass({ C: 4, H: 9, N: 3, O: 2 }) / molarMass(c.composition)
  return (ATOMIC_MASS[c.element] * (c.composition[c.element] ?? 0)) / molarMass(c.composition)
}

/**
 * Elemental amount from a compound amount. Input and output in the same mass unit; callers
 * convert to the nutrient's canonical unit.
 */
export function elementalFromCompound(compoundId: string, compoundAmount: number): number | null {
  const c = COMPOUND_BY_ID[compoundId]
  if (!c || !(compoundAmount >= 0)) return null
  return compoundAmount * elementalFraction(c)
}

/** Vitamin D is the one IU conversion that does not depend on the form: 1 µg = 40 IU. */
export const VITAMIN_D_IU_PER_UG = 40
