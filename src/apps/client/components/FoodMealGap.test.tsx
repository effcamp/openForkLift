// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { FoodMealGap } from './FoodMealGap.tsx'
import { queryClient } from '../lib/query.ts'
import { fakeServer } from '../test/utils/food-server.ts'

const gap = { date: '2026-12-15', mealSlot: 'lunch', name: 'Lunch' }
let open = [gap]
const server = fakeServer({
  'food.diary.gaps': () => ({ items: open }),
  'food.diary.answerGap': (i: { answer: string | null }) => {
    open = i.answer ? [] : [gap]
    return { ok: true }
  }
})
const settle = () => act(() => new Promise(r => setTimeout(r, 30)))
async function show(date: string, go = vi.fn<(d: string) => void>()) {
  const host = document.createElement('div')
  act(() =>
    createRoot(host).render(
      <QueryClientProvider client={queryClient}>
        <FoodMealGap date={date} today="2026-12-16" go={go} />
      </QueryClientProvider>
    )
  )
  await settle()
  return host
}
/** Waits for the card to read so: on a busy machine an answer takes longer than settle() does. */
const reads = (host: HTMLElement, text: string) =>
  act(() => vi.waitFor(() => expect(host.textContent.slice(0, text.length || undefined)).toBe(text), 5000))
const tap = async (host: HTMLElement, label: string) => {
  act(() => [...host.querySelectorAll('button')].find(b => b.textContent === label)?.click())
  await settle()
}

beforeEach(() => {
  open = [gap]
  queryClient.clear()
  server.asked()
  server.calls.length = 0
})

it('asks on today about the last week, and is gone once answered', async () => {
  const host = await show('2026-12-16')
  await reads(host, 'Nothing in Lunch yesterday')
  expect(server.calls[0]?.input).toEqual({ from: '2026-12-09', to: '2026-12-15' })
  await tap(host, 'Skipped it')
  await reads(host, '')
  expect(server.calls.find(c => c.path.endsWith('answerGap'))?.input).toEqual({
    date: '2026-12-15',
    mealSlot: 'lunch',
    answer: 'skipped'
  })
})

it('goes to the day to log it after all', async () => {
  const go = vi.fn<(d: string) => void>()
  const host = await show('2026-12-16', go)
  await reads(host, 'Nothing in Lunch yesterday')
  await tap(host, 'Log it')
  expect(go).toHaveBeenCalledWith('2026-12-15')
})

it('asks only about the day itself on a day gone by, and never about one ahead', async () => {
  const host = await show('2026-12-15')
  await reads(host, 'Nothing in Lunch')
  expect(server.calls[0]?.input).toEqual({ from: '2026-12-15', to: '2026-12-15' })
  expect(host.textContent).not.toContain('Log it')
  server.calls.length = 0
  expect((await show('2026-12-18')).textContent).toBe('')
  expect(server.calls).toEqual([])
})
