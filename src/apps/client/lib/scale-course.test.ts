import { expect, it } from 'vitest'
import { hubName, scaleGlance, twoSources } from './scale-course.ts'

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
