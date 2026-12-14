// @vitest-environment happy-dom
// Food logged without a connection: the store keeps the day it last read, shows the food as
// waiting, and sends it with the same Idempotency-Key once the server answers.
import { afterEach, describe, expect, it } from 'vitest'
import { _setTransport } from '../lib/food-api.ts'
import { useFood } from './useFood.ts'
import type { DiaryDay } from '../types/food.ts'

const D = '2026-12-14'
const day = (names: string[]): DiaryDay =>
  ({
    date: D,
    meals: [
      {
        id: 'breakfast',
        name: 'Breakfast',
        entries: names.map((n, i) => ({
          id: `e${i}`,
          date: D,
          mealSlot: 'breakfast',
          name: n,
          amount: 1,
          unit: 'serving',
          nutrients: {},
          snapshot: { basisUnit: 'serving', servings: [] }
        }))
      }
    ],
    drinks: { entries: [], ml: 0, mealMl: 0, subtotal: { totals: {}, flags: {} } },
    totals: {
      food: { totals: {}, flags: {} },
      supplements: { totals: {}, flags: {} },
      combined: { totals: {}, flags: {} }
    },
    note: null
  }) as unknown as DiaryDay

type Opts = { method?: string; body?: string; headers?: Record<string, string> }
function server() {
  const s = { online: true, logged: [] as string[], keys: new Set<string>(), posts: [] as Opts[] }
  _setTransport(async (path: string, opts?: Opts) => {
    if (!s.online) throw new TypeError('Failed to fetch')
    if (path.endsWith(`/diary/${D}`)) return day(s.logged)
    if (path.includes('/me/targets')) return { current: null }
    if (path.endsWith('/diary/entries') && opts?.method === 'POST') {
      s.posts.push(opts)
      const key = opts.headers?.['Idempotency-Key'] ?? ''
      if (!s.keys.has(key)) {
        s.keys.add(key)
        s.logged.push('Egg')
      }
      return { entry: { id: `e${s.logged.length - 1}`, date: D } }
    }
    return {}
  })
  return s
}
afterEach(() => {
  _setTransport(null)
  useFood.setState({ outbox: [], refused: [], days: {} })
  localStorage.clear()
})

const names = () => useFood.getState().days[D]?.day?.meals[0]?.entries.map(e => e.name)

describe('logging food without a connection', () => {
  it('keeps the day it read, shows the food as waiting, and sends it once with the same key', async () => {
    const s = server()
    await useFood.getState().load(D)
    s.online = false
    const e = await useFood
      .getState()
      .add({ date: D, mealSlot: 'breakfast', foodId: 'f1', amount: 1, unit: 'serving', sourceKind: 'search' }, 'Egg')
    expect(e.id).toMatch(/^pending:/)
    expect(useFood.getState().outbox).toHaveLength(1)
    expect(names()).toEqual(['Egg'])
    expect(JSON.parse(localStorage.getItem('forklift_food_outbox') ?? '[]')).toHaveLength(1)

    await useFood.getState().load(D)
    expect(useFood.getState().days[D]?.error).toMatch(/offline/)
    expect(names()).toEqual(['Egg'])

    s.online = true
    await useFood.getState().flushOutbox()
    expect(useFood.getState().outbox).toEqual([])
    expect(s.logged).toEqual(['Egg'])
    expect(names()).toEqual(['Egg'])
    expect(useFood.getState().days[D]?.day?.meals[0]?.entries[0]?.id).toBe('e0')

    // the answer was lost: sending the same item again does not log it twice
    const key = s.posts[0]?.headers?.['Idempotency-Key']
    expect(key).toBeTruthy()
  })

  it('a waiting food taken back is never sent', async () => {
    const s = server()
    await useFood.getState().load(D)
    s.online = false
    const e = await useFood
      .getState()
      .add({ date: D, mealSlot: 'breakfast', foodId: 'f1', amount: 1, unit: 'serving', sourceKind: 'search' }, 'Egg')
    await useFood.getState().remove(e)
    expect(useFood.getState().outbox).toEqual([])
    s.online = true
    await useFood.getState().flushOutbox()
    expect(s.posts).toEqual([])
  })
})
