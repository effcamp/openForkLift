import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { exportedJson, freshDb, signUp } from '../helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let noa: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  noa = await signUp('noa')
})
afterAll(() => h.close())

describe('body data', () => {
  it('day notes and measurements stay out of the food export: they are the gym\'s records, in its backup', async () => {
    const ex = await exportedJson(noa)
    expect(ex).not.toHaveProperty('dayNotes')
    expect(ex).not.toHaveProperty('bodyMeasurements')
  })
})
