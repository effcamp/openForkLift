// @vitest-environment happy-dom
// The heart rate over a finished workout (#603) on the phone: from its own health store first, else from the server, whose
// answer is kept for this account alone. All readings are made up.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Workout } from '@forklift/core/model'
import { instantAt } from '@forklift/core/time'
import type * as Api from '../lib/api.ts'
import type * as Sync from '../lib/health-sync.ts'
import { answered } from '../test/utils/trpc.ts'

const phone = vi.hoisted(() => ({
  files: new Map<string, unknown>(),
  readHr: true,
  uploads: true,
  uploadsOf: 'u1',
  /** By app, or what the phone refuses with. */
  readings: {} as Record<string, [number, number][]> | Error,
  read: [] as { from: number; to: number; origin?: string }[]
}))
const server = vi.hoisted(() => ({ asked: [] as string[], answer: (_: string): unknown => null }))
vi.mock('../lib/api.ts', async original => ({
  ...(await original<typeof Api>()),
  trpcFetch: (await import('../test/utils/trpc.ts')).fakeTrpcFetch(path => {
    server.asked.push(path)
    return server.answer(path)
  })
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
vi.mock('../lib/health-upload.ts', async original => ({
  ...(await original<object>()),
  loadUpload: async () => ({ on: phone.uploads, user: phone.uploadsOf }),
  uploadOn: (f: { on: boolean; user: string }, u: { id: string } | null) => f.on && f.user === u?.id
}))
vi.mock('../lib/health-sync.ts', async original => ({
  ...(await original<typeof Sync>()),
  loadHealth: async () => ({ readHr: phone.readHr }),
  plugin: async () => ({
    HC: {
      readHeartRate: async (o: { from: number; to: number; origin?: string }) => {
        phone.read.push(o)
        if (phone.readings instanceof Error) throw phone.readings
        const apps = Object.entries(phone.readings).filter(([a]) => o.origin === undefined || a === o.origin)
        return { samples: apps.flatMap(([, s]) => s), origins: apps.map(([a]) => a) }
      }
    }
  })
}))
import { _rereadHeart, forgetHeart } from '../lib/heart-kept.ts'
import { queryClient } from '../lib/query.ts'
import { useStore } from '../store/useStore.ts'
import WorkoutHeart from './WorkoutHeart.tsx'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const FILE = 'forklift-heart.json'
const at = (hhmm: string) => instantAt('2026-06-10', hhmm)
const [START, END] = [at('10:00'), at('10:30')]
const set = (hhmm: string, over = {}) => ({ w: 60, r: 10, done: true, at: at(hhmm), ...over })
const W = {
  id: 'w1',
  d: '2026-06-10',
  start: START,
  end: END,
  name: 'Push day',
  hr: { avg: 120, max: 150 },
  entries: [
    {
      id: 'mine',
      n: 'my press',
      target: { mode: 'reps' },
      sets: [set('10:05', { warmup: true }), set('10:10'), set('10:15')]
    }
  ]
} as unknown as Workout
const every = (bpm: number): [number, number][] => Array.from({ length: 180 }, (_, i) => [START + i * 10_000, bpm])
const line = {
  app: 'com.example.watch',
  step: 10_000,
  at: every(1).map(([t]) => t),
  bpm: every(125).map(([, b]) => b),
  average: 125,
  highest: 140
}
const about = { first: '2026-05-01', last: '2026-06-10', resting: 58, lastUpload: at('11:00') }
const answers = (path: string): unknown => (path === 'health.heart' ? about : line)

let root: Root | undefined
let host: HTMLElement
const close = vi.fn<() => void>()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: at('12:00') })
  phone.files.clear()
  phone.read.length = 0
  Object.assign(phone, { readHr: true, uploads: true, uploadsOf: 'u1', readings: {} })
  server.asked.length = 0
  server.answer = answers
  _rereadHeart()
  queryClient.clear()
  useStore.setState(s => ({
    user: { id: 'u1', name: 'Lifter' },
    S: { ...s.S, birthYear: 1986, heartZones: { limits: [110, 130, 160] } }
  }))
})
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  vi.useRealTimers()
})
const settled = async () => {
  for (let i = 0; i < 4; i++) await act(answered)
}
async function show(w: Workout = W) {
  host = document.createElement('div')
  await act(async () => {
    root = createRoot(host)
    root.render(
      <QueryClientProvider client={queryClient}>
        <WorkoutHeart w={w} close={close} />
      </QueryClientProvider>
    )
  })
  await settled()
}
const text = () => host.textContent ?? ''
const lines = () => server.asked.filter(p => p === 'health.heartLine').length

it('draws the phone’s own readings with each set, and asks the server for none', async () => {
  phone.readings = { 'com.example.watch': every(120) }
  await show()
  expect(text()).toContain('Average 120, highest 120')
  expect(host.querySelector('svg')?.getAttribute('aria-label')).toContain('with 3 sets marked')
  expect(phone.read).toEqual([{ from: START, to: END }])
  expect(lines()).toBe(0)
  // What the phone can read itself is not written down a second time.
  expect(JSON.stringify(phone.files.get(FILE) ?? {})).not.toContain('lines')
  // A finger on the second set, 10 of the 30 minutes in and a bit before.
  const svg = host.querySelector('svg')
  if (!svg) throw new Error('no graph')
  svg.getBoundingClientRect = () => ({ left: 0, width: 340 }) as DOMRect
  const x = 26 + (9.8 / 30) * (340 - 26 - 6)
  act(() => void svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x })))
  expect(text()).toContain('120 bpm 9 min 40 sSet 1, My Press')
  const later = 26 + (12 / 30) * (340 - 26 - 6)
  act(() => void svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: later })))
  expect(text()).toContain('After Set 1, My Press')
})

it('of two apps on the phone it draws the one with more, not both', async () => {
  phone.readings = { 'com.example.band': every(90).slice(0, 20), 'com.example.watch': every(130) }
  await show()
  expect(text()).toContain('Average 130, highest 130')
})

it('does not read the phone for an account that sending was not turned on for', async () => {
  phone.readings = { 'com.example.watch': every(120) }
  Object.assign(phone, { readHr: false, uploadsOf: 'somebody else' })
  await show()
  expect(phone.read).toEqual([])
  expect(text()).toContain('Average 125, highest 140')
})

it('asks the server when the phone has a single late reading, and draws nothing through a long gap', async () => {
  phone.readings = { 'com.example.watch': every(120).slice(0, 1) }
  await show()
  expect(text()).toContain('Average 125, highest 140')
  act(() => root?.unmount())
  queryClient.clear()
  forgetHeart()
  // Two readings 25 minutes apart are two dots.
  phone.readings = { 'com.example.watch': every(120).filter((_, i) => i % 150 === 0) }
  await show()
  expect(host.querySelector('svg > path')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
})

it('takes the server’s when the phone has none, keeps it, and shows it with its date when nothing answers', async () => {
  phone.readings = new Error('permission')
  await show()
  expect(text()).toContain('Average 125, highest 140')
  expect(JSON.stringify(phone.files.get(FILE))).toContain('lines')
  act(() => root?.unmount())
  // The app is opened again two hours later, without a connection.
  queryClient.clear()
  _rereadHeart()
  vi.setSystemTime(at('14:00'))
  server.answer = () => {
    throw Object.assign(new Error('no'), { status: 502 })
  }
  await show()
  expect(text()).toContain('Average 125, highest 140')
  expect(text()).toContain('Your server did not answer. This was read')
})

it('an answer that arrives after a sign-out is not kept', async () => {
  let arrive = (_: unknown) => {}
  server.answer = path => (path === 'health.heartLine' ? new Promise(r => (arrive = r)) : about)
  await show()
  expect(lines()).toBe(1)
  expect(phone.files.has(FILE)).toBe(true)
  await act(async () => {
    useStore.setState({ user: null })
    forgetHeart()
  })
  expect(phone.files.has(FILE)).toBe(false)
  arrive(line)
  await settled()
  expect(phone.files.has(FILE)).toBe(false)
})

it('neither is one about the zones, and what another account keeps next is its own', async () => {
  let arrive = (_: unknown) => {}
  server.answer = path => (path === 'health.heart' ? new Promise(r => (arrive = r)) : line)
  await show()
  await act(async () => {
    useStore.setState({ user: { id: 'u2', name: 'Bea' } })
    forgetHeart()
  })
  arrive(about)
  await settled()
  expect(JSON.stringify(phone.files.get(FILE) ?? {})).not.toContain('u1')
})

it('says what to switch on only where a watch measured, and nothing where none did', async () => {
  const none = { app: null, step: 10_000, at: [], bpm: [], average: null, highest: null }
  server.answer = path => (path === 'health.heart' ? { ...about, first: null, lastUpload: null } : none)
  phone.uploads = false
  await show()
  expect(text()).toContain('Send your health data to your server')
  expect(host.querySelector('button')?.textContent).toContain('Open Health Connect settings')
  act(() => root?.unmount())
  await show({ ...W, hr: undefined, id: 'w2', end: END + 1 })
  expect(text()).toBe('')
  act(() => root?.unmount())
  // Sent, but not yet up to this workout.
  phone.uploads = true
  server.answer = path => (path === 'health.heart' ? { ...about, lastUpload: START } : none)
  queryClient.clear()
  _rereadHeart()
  phone.files.clear()
  await show()
  expect(text()).toContain('Nothing here yet. Last sent from your phone')
})

it('without an answer it does not say the readings are gone', async () => {
  phone.uploads = false
  server.answer = path => {
    if (path === 'health.heart') return about
    throw Object.assign(new Error('no'), { status: 502 })
  }
  await show()
  expect(text()).toContain('Your server did not answer')
  expect(text()).not.toContain('Send your health data')
})

it('a workout without its times, or longer than a day, asks for nothing', async () => {
  await show({ ...W, start: START - 25 * 3_600_000 })
  expect(host.childElementCount).toBe(0)
  act(() => root?.unmount())
  await show({ ...W, start: undefined })
  expect(host.childElementCount).toBe(0)
  expect([lines(), phone.read]).toEqual([0, []])
})
