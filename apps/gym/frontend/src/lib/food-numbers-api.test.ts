import { afterEach, describe, expect, it } from 'vitest'
import { _setTransport } from './food-api.ts'
import { nutrientReport, nutrientSources } from './food-numbers-api.ts'

afterEach(() => _setTransport(null))

describe('what the numbers say: the calls', () => {
  it('asks nutrition’s analytics handlers in the one API', async () => {
    const paths: string[] = []
    _setTransport(async path => { paths.push(path); return { items: [] } })
    await nutrientReport('2026-12-07', '2026-12-13')
    await nutrientSources('vitamin_d', '100kcal', '2026-12-14')
    expect(paths).toEqual([
      '/api/nutrition/v1/analytics/nutrients?from=2026-12-07&to=2026-12-13',
      '/api/nutrition/v1/analytics/sources?nutrient=vitamin_d&per=100kcal&date=2026-12-14',
    ])
  })
})
