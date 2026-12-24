// @vitest-environment happy-dom
// The resting heart rate (#603) on the phone: opened again without a connection it is still there, with its date, for this
// account alone. The rest of the card is tested with its page (views/HeartRate.test.tsx). All values are made up.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { instantAt } from '@forklift/core/time'
import type * as Api from '../lib/api.ts'
import { answered } from '../test/utils/trpc.ts'

const phone = vi.hoisted(() => ({ files: new Map<string, unknown>() }))
const server = vi.hoisted(() => ({ answer: (): unknown => null }))
vi.mock('../lib/api.ts', async original => ({
  ...(await original<typeof Api>()),
  trpcFetch: (await import('../test/utils/trpc.ts')).fakeTrpcFetch(() => server.answer())
}))
vi.mock('../lib/mobile.ts', async original => ({
  ...(await original<object>()),
  MOBILE: true,
  readJsonFile: async (n: string) => phone.files.get(n) ?? null,
  saveJsonFile: async (n: string, v: unknown) => !!phone.files.set(n, v)
}))
vi.mock('../lib/save-file.ts', async original => ({
  ...(await original<object>()),
  dropFile: async (n: string) => void phone.files.delete(n)
}))
import { _rereadHeart, forgetHeart } from '../lib/heart-kept.ts'
import { queryClient } from '../lib/query.ts'
import { useStore } from '../store/useStore.ts'
import RestingCard from './RestingCard.tsx'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const FILE = 'forklift-heart.json'
const DATA = {
  apps: ['com.example.watch'],
  day: ['2026-06-07', '2026-06-08', '2026-06-09'],
  bpm: [57, 58, 59],
  app: [0, 0, 0]
}
const down = () => {
  throw Object.assign(new Error('no'), { status: 502 })
}

let root: Root | undefined
let host: HTMLElement
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: instantAt('2026-06-10', '12:00') })
  phone.files.clear()
  server.answer = () => DATA
  _rereadHeart()
  queryClient.clear()
  useStore.setState({ user: { id: 'u1', name: 'Lifter' } })
})
const close = () => {
  act(() => root?.unmount())
  root = undefined
}
afterEach(() => {
  close()
  vi.useRealTimers()
})
const settled = async () => {
  for (let i = 0; i < 4; i++) await act(answered)
}
async function show() {
  host = document.createElement('div')
  await act(async () => {
    root = createRoot(host)
    root.render(
      <QueryClientProvider client={queryClient}>
        <RestingCard />
      </QueryClientProvider>
    )
  })
  await settled()
}
/** The app is opened again two hours later. */
const restart = () => {
  close()
  queryClient.clear()
  _rereadHeart()
  vi.setSystemTime(instantAt('2026-06-10', '14:00'))
}

it('is there after a restart without a connection, with when it was read, and not for somebody else', async () => {
  await show()
  expect(host.textContent).toContain('58 bpm')
  expect(host.textContent).not.toContain('did not answer')
  restart()
  server.answer = down
  await show()
  expect(host.textContent).toContain('58 bpm')
  expect(host.textContent).toContain('Your server did not answer. This was read 2 hours ago.')
  restart()
  useStore.setState({ user: { id: 'u2', name: 'Other' } })
  await show()
  expect(host.textContent).not.toContain('bpm')
})

it('an answer that arrives after a sign-out is not kept', async () => {
  let arrive = (_: unknown) => {}
  server.answer = () => new Promise(r => (arrive = r))
  await show()
  await act(async () => {
    useStore.setState({ user: null })
    forgetHeart()
  })
  arrive(DATA)
  await settled()
  expect(phone.files.has(FILE)).toBe(false)
})
