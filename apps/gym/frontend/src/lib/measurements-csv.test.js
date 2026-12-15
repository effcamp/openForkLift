import { describe, expect, it } from 'vitest'
import { bodyCSV } from './export-csv.ts'
import { parseCSV } from '../test-utils/csv.js'
import {
  CUSTOM_MEASUREMENT_UNITS, fromMeasurementDisplay, measurementSeries, measurementUnitLabel,
  normalizeMeasurementsState, parseCustomCsvColumn,
} from './measurements.ts'

// #718 follow-ups: a unitless custom field (a score, a count), and the units travelling through
// the body CSV both ways, so an export read back into a fresh profile means the same thing.
const custom = [
  { id: 'ratio', name: 'Muscle ratio', unit: '%', enabled: true },
  { id: 'lean', name: 'Lean mass', unit: 'lb', enabled: true },
  { id: 'knee', name: 'Knee', enabled: true },
  { id: 'visc', name: 'Visceral fat', unit: 'none', enabled: true },
]
const state = () => normalizeMeasurementsState({
  unit: 'kg', bodyweight: [{ d: '2026-10-01', w: 80, t: 1 }], customMeasurements: structuredClone(custom),
  measurements: [{ d: '2026-10-01', waist: 84.5, other: [
    { id: 'ratio', value: 40.5, unit: '%' }, { id: 'lean', value: 60, unit: 'lb' },
    { id: 'knee', value: 38.1 }, { id: 'visc', value: 0, unit: 'none' },
  ] }],
})

describe('a custom measurement without a unit', () => {
  it('is one of the units, shows no label and keeps a zero', () => {
    expect(CUSTOM_MEASUREMENT_UNITS).toContain('none')
    expect(measurementUnitLabel('none')).toBe('')
    expect(fromMeasurementDisplay(0, 'kg', { unit: 'none' })).toBe(0)
    expect(fromMeasurementDisplay(12, 'lb', { unit: 'none' })).toBe(12)
    const S = state()
    expect(S.measurements[0].other.find(o => o.id === 'visc')).toMatchObject({ value: 0, unit: 'none' })
    expect(measurementSeries({ ...S, unit: 'lb' }, 'other:visc').map(p => p.y)).toEqual([0])
  })
})

describe('the body CSV with custom units (#718)', () => {
  const text = bodyCSV(state())
  const rows = parseCSV(text)

  it('says each custom field\'s unit in its column and writes the values in it', () => {
    expect(rows[0]).toEqual(['date', 'weight_kg', 'waist_cm', 'Muscle ratio (%)', 'Lean mass (lb)', 'Knee (cm)', 'Visceral fat'])
    expect(rows[1]).toEqual(['2026-10-01', '80', '84.5', '40.5', '132.3', '38.1', '0'])
  })

  it('reads the columns back apart', () => {
    expect(parseCustomCsvColumn('Lean mass (lb)')).toEqual({ name: 'Lean mass', unit: 'lb' })
    expect(parseCustomCsvColumn('Visceral fat')).toEqual({ name: 'Visceral fat', unit: 'none' })
  })




})


