import { afterEach, describe, expect, it } from 'vitest'
import { _setTransport } from './food-api.ts'
import { historyDays, nutrientReport, nutrientSources, shoppingList } from './food-numbers-api.ts'

afterEach(() => _setTransport(null))

describe('what the numbers say: the calls', () => {
  it('asks nutrition’s analytics handlers in the one API', async () => {
    const paths: string[] = []
    _setTransport(async path => {
      paths.push(path)
      return { items: [] }
    })
    await nutrientReport('2026-12-07', '2026-12-13')
    await nutrientSources('vitamin_d', '100kcal', '2026-12-14')
    expect(paths).toEqual([
      '/api/nutrition/v1/analytics/nutrients?from=2026-12-07&to=2026-12-13',
      '/api/nutrition/v1/analytics/sources?nutrient=vitamin_d&per=100kcal&date=2026-12-14'
    ])
  })
  it('reads the week’s days and the shopping list, empty when the server sends none', async () => {
    const paths: string[] = []
    _setTransport(async path => {
      paths.push(path)
      return {}
    })
    expect(await historyDays('2026-12-14', '2026-12-16')).toEqual([])
    expect(await shoppingList('2026-12-15', '2026-12-21')).toEqual([])
    expect(paths).toEqual([
      '/api/nutrition/v1/analytics/history?from=2026-12-14&to=2026-12-16',
      '/api/nutrition/v1/diary/shopping?from=2026-12-15&to=2026-12-21'
    ])
  })
})
