// @vitest-environment happy-dom
// The app left open on a screen over midnight: the screen moves to the new day without a tap
// (issue #92). Food used to go on calling yesterday "Today" until something else drew it again.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DAYN } from '@forklift/core/format'
import { instantAt, weekdayOf } from '@forklift/core/time'
import App from '../App.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { queryClient } from '../lib/query.ts'
import { fakeServer } from './utils/food-server.ts'

let root: Root
let host: HTMLElement
let server: ReturnType<typeof fakeServer>
const original = useStore.getState()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  vi.setSystemTime(instantAt('2026-12-18', '23:59'))
  window.scrollTo = () => {}
  server = fakeServer({
    'food.me.get': () => ({ user: { id: 'f1', settings: { mealSlots: [{ id: 'lunch', name: 'Lunch' }] } } }),
    'food.targets.get': () => ({ base: { energy: 2000 }, current: { energy: 2000 }, day: null, history: [] })
  })
  useStore.setState({
    S: structuredClone(DEF),
    user: { id: 'u1', name: 'Tester' },
    ready: true,
    boot: vi.fn<() => Promise<void>>()
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  queryClient.clear()
  useStore.setState(original)
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
async function open(hash: string) {
  window.location.hash = hash
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    )
  })
  await vi.dynamicImportSettled()
  await pass(5000)
}
const days = () => server.calls.filter(c => c.path === 'food.diary.day').map(c => c.input.date)

it('Food shows the new day', async () => {
  await open('#/food')
  expect(days()).toContain('2026-12-18')
  expect(days()).not.toContain('2026-12-19')
  await pass(60_000)
  expect(days()).toContain('2026-12-19')
})

it('Home shows the new day', async () => {
  await open('#/home')
  const marked = () => host.querySelector('.wday.today')?.textContent ?? ''
  const before = marked()
  expect(before).toContain('18')
  await pass(60_000)
  expect(marked()).toContain('19')
  expect(DAYN[weekdayOf('2026-12-19')]).toBe('Saturday')
})

it('the diary opened on today by its date goes on being today', async () => {
  await open('#/food?date=2026-12-18')
  expect(window.location.hash).toBe('#/food')
  await pass(60_000)
  expect(host.querySelector('.food-daybar-d')?.textContent).toBe('Today')
  expect(days()).toContain('2026-12-19')
})

it('a day tapped in a calendar open since yesterday is that day', async () => {
  await open('#/food')
  await act(async () => host.querySelector<HTMLElement>('.food-daybar-c')?.click())
  await pass(60_000)
  const day = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(b => b.textContent === '18')
  await act(async () => day?.click())
  await pass(1000)
  expect(host.querySelector('.food-daybar-d')?.textContent).toBe('Yesterday')
})

it('targets being typed are kept', async () => {
  await open('#/food/targets')
  const kcal = () => host.querySelector<HTMLInputElement>('.food-targets input, .food input')
  const input = kcal()
  expect(input?.value).toMatch(/2.?000/)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '2345')
    input?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  server.online = false // the new day's targets cannot even be read
  await pass(65_000)
  expect(kcal()).toBe(input)
  expect(input?.value).toMatch(/2.?345/)
})
