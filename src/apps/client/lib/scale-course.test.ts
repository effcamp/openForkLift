import { expect, it } from 'vitest'
import { scaleGlance } from './scale-course.ts'

const day = (body?: Record<string, number>) => ({
  bodyweight: [
    {
      d: '2026-10-01',
      w: 80,
      ins: [{ id: 's1', d: '2026-10-01', at: '07:00', w: 80, t: 1_790_000_000_000, ...(body ? { body } : {}) }]
    }
  ]
})

it('the row in Stats has what there is, and is not there without a scale', () => {
  expect(scaleGlance({})).toBeNull()
  expect(scaleGlance(day())).toBeNull()
  expect(scaleGlance(day({ fat: 21.34, muscle: 43.1 }))).toBe('Body fat 21.3 %, muscle 43.1 %')
  expect(scaleGlance(day({ fat: 21.34 }))).toBe('Body fat 21.3 %')
  expect(scaleGlance(day({ muscle: 43.1 }))).toBe('Muscle 43.1 %')
  expect(scaleGlance(day({ ohm: 500 }))).toBe('')
})
