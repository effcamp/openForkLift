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
  server = fakeServer({})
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
