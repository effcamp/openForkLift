// @vitest-environment happy-dom
// Sheets left open over midnight (issue #92): what is logged from them is on the new day unless a day
// was picked, and foods picked from a day stay picked.
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activitiesOf } from '../lib/activities.ts'
import { instantAt } from '@forklift/core/time'
import { readingsOf } from '@forklift/core/weigh-ins'
import type { DiaryEntry } from '@forklift/contract/food/types'
import { bwSheet } from '../sheets.tsx'
import DiaryPick from '../sheets/DiaryPick.tsx'
import { activitySheet, type Activity } from '../components/ActivitySheet.tsx'
import { queryClient } from '../lib/query.ts'
import { useToday } from '../lib/today.ts'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { fakeServer } from './utils/food-server.ts'

let root: Root
let host: HTMLElement
const S = () => useStore.getState().S
const sessions = () => (activitiesOf(S()) as Activity[]).map(a => a.d).toSorted()
const EGGS = {
  id: 'e1',
  foodId: 'f1',
  amount: 1,
  unit: 'serving',
  nutrients: {},
  flags: {},
  snapshot: { name: 'Eggs', servings: [], basisUnit: 'serving' }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.setSystemTime(instantAt('2026-12-18', '23:59'))
  fakeServer({
    'food.diary.day': ({ date }: { date: string }) => ({
      date,
      meals: [{ id: 'lunch', name: 'Lunch', entries: date === '2026-12-18' ? [EGGS] : [] }]
    })
  })
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...structuredClone(DEF), bodyweight: [] }, user: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  queryClient.clear()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
/** Draws again when the day changes, as the app's shell does for its sheets. */
function Shell({ render }: { render: () => ReactNode }) {
  useToday()
  return render()
}
let drawn = 0
const draw = async (render: () => ReactNode) => {
  drawn++ // another sheet, not the last one drawn again
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <Shell key={drawn} render={render} />
      </QueryClientProvider>
    )
  )
  await pass(100)
}
const topSheet = () =>
  draw(() =>
    useUI
      .getState()
      .sheets.at(-1)
      ?.render(() => {})
  )
const tap = (text: string) =>
  act(async () =>
    [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text || b.ariaLabel === text)?.click()
  )

it('a weigh-in is logged on the new day, at its time', async () => {
  bwSheet()
  await topSheet()
  await pass(9 * 60_000)
  await tap('Save')
  expect(S().bodyweight?.map(b => b.d)).toEqual(['2026-12-19'])
  expect(host.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('00:00')
})

it('a weigh-in with its time typed stays on the day it was typed on', async () => {
  bwSheet()
  await topSheet()
  const time = host.querySelector('input[type="time"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(time, '22:30')
    time?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await pass(120_000)
  await tap('Save')
  expect(S().bodyweight?.map(b => [b.d, readingsOf(b)[0]?.at])).toEqual([['2026-12-18', '22:30']])
})

it('an activity is logged on the new day, and one opened for a day stays on it', async () => {
  activitySheet()
  await topSheet()
  await pass(60_000)
  await tap('Save')
  expect(sessions()).toEqual(['2026-12-19'])
  activitySheet({ day: '2026-12-18' })
  await topSheet()
  await tap('Save')
  expect(sessions()).toEqual(['2026-12-18', '2026-12-19'])
})

it('foods picked from today stay picked when it becomes yesterday', async () => {
  const onAdd = vi.fn<(entries: DiaryEntry[]) => void>()
  await draw(() => <DiaryPick onAdd={onAdd} />)
  await tap('All')
  await pass(60_000)
  expect(host.querySelector('.food-pick-date')?.textContent).toBe('Yesterday')
  await tap('Add 1 food')
  expect(onAdd.mock.calls[0]?.[0].map(e => e.id)).toEqual(['e1'])
})

it('with nothing picked it moves to the new day', async () => {
  await draw(() => <DiaryPick onAdd={() => {}} />)
  await pass(61_000)
  expect(host.querySelector('.food-pick-date')?.textContent).toBe('Today')
  expect(host.textContent).toContain('Nothing logged on this day.')
})
