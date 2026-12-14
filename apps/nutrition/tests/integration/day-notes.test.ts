import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as exportAll } from '@/app/api/v1/me/export/route'

let h: Awaited<ReturnType<typeof freshDb>>
let noa: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  noa = await signUp('noa')
})
afterAll(() => h.close())

describe('body data', () => {
  it('day notes and measurements stay out of the food export: they are the gym\'s records, in its backup', async () => {
    const ex = await call(exportAll, 'GET', '/x', { cookie: noa.cookie })
    expect(ex.json).not.toHaveProperty('dayNotes')
    expect(ex.json).not.toHaveProperty('bodyMeasurements')
  })
})
