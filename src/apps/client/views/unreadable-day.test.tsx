// @vitest-environment happy-dom
// A save with weigh-ins on days that are none (lib/saved-data.ts): the pages that read weigh-ins by their day draw the others.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { addDays, instantAt, today } from '@forklift/core/time'
import { queryClient } from '../lib/query.ts'
import { opened } from '../store/profile/loading.ts'
import { useStore } from '../store/useStore.ts'
import Home from './Home.tsx'
import ScaleStats from './ScaleStats.tsx'
import Stats from './Stats.tsx'

vi.mock('../components/FoodHome.tsx', () => ({ default: () => null, foodOnHome: () => false })) // asks the server

const weighed = (id: string, d: string, t: number, w: number) => ({
  d,
  w,
  t,
  ins: [{ id, d, at: '07:10', w, t, src: 'scale', seen: { t, kg: w }, body: { fat: 20 } }]
})
const morning = (ago: number, w: number) => {
  const d = addDays(today(), -ago)
  return weighed('m' + ago, d, instantAt(d, '07:10'), w)
}
const broken = ['x', '', '2026-02-30'].map((d, i) => weighed('b' + i, d, 1, 55 + i))
const S = { unit: 'kg', bodyweight: [...broken, morning(8, 81), morning(1, 80)] }

it.each([
  ['Home', Home],
  ['Stats', Stats],
  ['the page of the scale', ScaleStats]
])('%s', (_name, Page) => {
  const { save } = opened({ S })
  useStore.setState({ user: null, S: save.S })
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </QueryClientProvider>
    )
  )
  expect(host.textContent).toContain('80')
  expect(host.textContent).not.toMatch(/Invalid Date|NaN/)
  act(() => root.unmount())
})
