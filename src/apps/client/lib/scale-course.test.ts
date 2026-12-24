import { expect, it } from 'vitest'
import { hasScaleValues } from '@forklift/core/scale-course'
import { hubName, saidBy, saidLines, scaleGlance, twoSources } from './scale-course.ts'

const day = (body?: Record<string, number>) => ({
  bodyweight: [
    {
      d: '2026-10-01',
      w: 80,
      ins: [{ id: 's1', d: '2026-10-01', at: '07:00', w: 80, t: 1_790_000_000_000, ...(body ? { body } : {}) }]
    }
  ]
})

it('the row in Body measurements has what there is, and is not there without a scale', () => {
  expect(scaleGlance({})).toBeNull()
  expect(scaleGlance(day())).toBeNull()
  expect(scaleGlance(day({ fat: 21.34, muscle: 43.1 }))).toBe('Body fat 21.3 %, muscle 43.1 %')
  expect(scaleGlance(day({ fat: 21.34 }))).toBe('Body fat 21.3 %')
  expect(scaleGlance(day({ muscle: 43.1 }))).toBe('Muscle 43.1 %')
  expect(scaleGlance(day({ ohm: 500 }))).toBe('')
  // The row of the body weight card is there by the same rule.
  expect([{}, day(), day({ ohm: 500 })].map(hasScaleValues)).toEqual([false, false, true])
})

it('two sources: which one the latest is from, and from when on', () => {
  const course = (ours: string) =>
    ours.split('').map((c, i) => ({ d: `2026-10-0${i + 1}`, v: 20, trend: 20, ours: c === 's' }))
  expect(twoSources([])).toBeNull()
  expect(twoSources(course('sss'))).toBeNull()
  expect(twoSources(course('hhss'))).toEqual({ ours: true, since: '2026-10-03' })
  expect(twoSources(course('shh'))).toEqual({ ours: false, since: '2026-10-02' })
  expect(twoSources(course('shsh'))).toEqual({ ours: false, since: null })
  expect(hubName({ a: { k: 'fat', v: 20, t: 1, src: 'ah' } })).toBe('Apple Health')
  expect(hubName(undefined)).toBe('Health Connect')
})

it('all a scale said with a weigh-in, by the weight it saw', () => {
  const said = { values: { fat: 25, water: 44, muscle: 40, ohm: 500 }, hub: [] }
  expect(saidLines({ w: 79, seen: { t: 1, kg: 80 } }, said, 'kg', 200)).toEqual([
    { kind: 'fat', value: '25 %', beside: '20 kg' },
    { kind: 'muscle', value: '40 %', beside: '32 kg' },
    { kind: 'water', value: '44 kg', beside: '55 %' },
    { kind: 'bmi', value: '19.8' },
    { kind: 'ohm', value: '500 Ω' }
  ])
  expect(saidLines({ w: 176.4 }, { values: { fat: 25 }, hub: ['fat'] }, 'lb', undefined)).toEqual([
    { kind: 'fat', value: '25 %', beside: '44.1 lb' }
  ])
})

it('says what of a weigh-in came through the health hub', () => {
  expect(saidBy({ values: { fat: 25 }, hub: [] }, 'Health Connect')).toBeNull()
  expect(saidBy({ values: { fat: 25 }, hub: ['fat'] }, 'Apple Health')).toBe('Values from Apple Health.')
  expect(saidBy({ values: { fat: 25, lean: 60 }, hub: ['lean'] }, 'Health Connect')).toBe(
    'From Health Connect: Lean mass.'
  )
})
