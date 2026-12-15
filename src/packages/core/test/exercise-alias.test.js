import { describe, expect, it } from 'vitest'
import { EXDB, EXALIAS } from '../exercises-data.js'
import { EXIDX, exOr } from '../exercises.ts'

// The catalogue draws some exercises twice, and the second drawing has an id of its own. The app
// never stores one, but a plan file or an import may carry it.
describe("a second drawing's id", () => {
  const [drawing, exercise] = Object.entries(EXALIAS)[0]

  it('resolves to the exercise it draws, never to "Unknown exercise"', () => {
    expect(EXIDX[drawing]).toBe(EXIDX[exercise])
    expect(exOr(drawing).missing).toBeUndefined()
    expect(exOr(drawing).id).toBe(exercise)
  })

  it('is never listed as an exercise of its own', () => {
    expect(Object.keys(EXIDX)).not.toContain(drawing)
    expect(Object.values(EXIDX).filter(e => e.id === exercise)).toHaveLength(1)
    for (const id of Object.keys(EXALIAS)) expect(EXDB.some(e => e.id === id), id).toBe(false)
  })
})
