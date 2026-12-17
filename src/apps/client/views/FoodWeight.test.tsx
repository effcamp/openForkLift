// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it } from 'vitest'
import type { FoodWeight as Data, FoodWeightDay, PairWeek } from '@forklift/contract/food/types'
import { addDays } from '@forklift/core/time'
import FoodWeight from './FoodWeight.tsx'
import { queryClient } from '../lib/query.ts'
import { fakeServer } from '../test/utils/food-server.ts'

const FROM = '2026-08-17' // a Monday
const DAYS = 119
const days: FoodWeightDay[] = Array.from({ length: DAYS }, (_, i) => ({
  date: addDays(FROM, i),
  weightKg: i % 2 ? null : 80,
  fatPct: null,
  trendKg: 80,
  fatTrendPct: 22,
  kcal: i === 115 ? null : 2200,
  full: i < 114,
  open: i === 114 ? ['Lunch'] : [],
  burn: 2400
}))
const weeks: PairWeek[] = Array.from({ length: DAYS / 7 }, (_, i) => ({
  from: addDays(FROM, i * 7),
  to: addDays(FROM, i * 7 + 6),
  done: true,
  fullDays: 7,
  weighIns: 4,
  eaten: 2200,
  estimated: i === 16 ? 0.4 : 0,
  burn: 2400,
  expectedKg: -0.18,
  changeKg: -0.2,
  trendKg: 80,
  fatPct: 22,
  counts: true,
  settling: false
}))
let data: Data
fakeServer({ 'food.checkIn.foodWeight': () => data })

async function show() {
  const host = document.createElement('div')
  act(() =>
    createRoot(host).render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FoodWeight />
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
  await act(() => new Promise(r => setTimeout(r, 30)))
  return host
}
const tap = (host: HTMLElement, label: string) =>
  act(() => [...host.querySelectorAll('button')].find(b => b.textContent === label)?.click())

beforeEach(() => {
  queryClient.clear()
  data = {
    today: addDays(FROM, DAYS),
    ready: true,
    burn: 2400,
    trendKg: 80,
    missing: null,
    first: FROM,
    days,
    weeks,
    verdict: {
      kind: 'agree',
      from: FROM,
      to: addDays(FROM, 27),
      weeks: 4,
      eaten: 2200,
      burn: 2400,
      expectedKg: -0.18,
      changeKg: -0.2,
      gapKcal: -20
    },
    wait: null,
    fat: null
  }
})

it('answers first, then shows what it rests on and the days left out', async () => {
  const host = await show()
  expect(host.textContent).toContain('Your food matches your scale')
  expect(host.textContent).toContain('expected −0.2 kg')
  expect(host.textContent).toContain('40 % guessed')
  expect(host.textContent).toContain('Nothing in Lunch')
  expect(host.textContent).toContain('1 more day has nothing logged.')
  expect(host.querySelectorAll('svg[role=img] rect')).toHaveLength(13)
})

it('shows a longer stretch and every week when asked', async () => {
  const host = await show()
  tap(host, 'All')
  expect(host.querySelectorAll('svg[role=img] rect')).toHaveLength(17)
  expect(host.querySelectorAll('.fw-week')).toHaveLength(6)
  tap(host, 'Show all 17')
  expect(host.querySelectorAll('.fw-week')).toHaveLength(17)
})

it('says what is missing before there is anything', async () => {
  data = {
    ...data,
    ready: false,
    verdict: null,
    first: null,
    days: [],
    weeks: [],
    missing: { completeDays: 7, weighIns: 3 }
  }
  const host = await show()
  expect(host.textContent).toContain('Not enough data yet')
  expect(host.querySelector('svg[role=img]')).toBeNull()
})
