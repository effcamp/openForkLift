// @vitest-environment happy-dom
// #412: the one switch that sends Health Connect to the user's server. What it asks before it does
// anything, and what it shows afterwards; the sending itself is lib/health-upload.test.ts.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

interface Ask {
  title: string
  message: string
  onConfirm: () => void
}
const m = vi.hoisted(() => ({
  user: { id: 'u1' } as { id: string } | null,
  status: 'available',
  file: {} as Record<string, unknown>,
  ask: null as unknown,
  enabled: 0,
  disabled: 0,
  opened: 0,
  result: { ok: true, reason: null } as { ok: boolean; reason: string | null }
}))
vi.mock('../store/useStore.ts', () => ({ useStore: (f: (s: unknown) => unknown) => f({ user: m.user }) }))
vi.mock('../sheets.tsx', () => ({
  confirmSheet: (o: unknown) => {
    m.ask = o
  }
}))
vi.mock('../lib/api.ts', () => ({ remoteAuth: () => ({ base: 'https://gym.example.com/' }) }))
vi.mock('../lib/health-sync.ts', () => ({
  healthStatus: async () => ({ status: m.status }),
  openHealthConnect: async () => {
    m.opened++
  }
}))
vi.mock('../lib/health-upload.ts', () => ({
  loadUpload: async () => m.file,
  onUploadChange: () => () => true,
  uploadOn: (f: { on?: boolean; user?: string }, u: { id: string } | null) => !!f.on && f.user === u?.id,
  enableUpload: async () => {
    m.enabled++
    return m.result
  },
  disableUpload: async () => {
    m.disabled++
  }
}))
import { HealthUpload } from './HealthUpload.tsx'

let host: HTMLElement
let root: Root
const toast = vi.fn<(text: string) => void>()
const mount = () => act(async () => root.render(<HealthUpload toast={toast} />))
const box = () => host.querySelector<HTMLElement>('[role="switch"], input[type="checkbox"]')
const row = (text: string) =>
  [...host.querySelectorAll<HTMLElement>('button, .row')].find(e => e.textContent.includes(text))
beforeEach(() => {
  Object.assign(m, { user: { id: 'u1' }, status: 'available', ask: null, enabled: 0, disabled: 0, opened: 0 })
  m.result = { ok: true, reason: null }
  m.file = { on: false, user: null, sent: 0, refused: 0, at: 0, history: null, error: null, sending: null }
  toast.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('is off, and asks before anything: what is sent, where, and what stays there', async () => {
  await mount()
  expect(host.textContent).toContain('Off: nothing is read for this or sent.')
  act(() => box()?.click())
  expect(m.enabled).toBe(0)
  const ask = m.ask as Ask
  for (const s of [
    'heart rate, sleep, steps',
    'cycle tracking',
    'gym.example.com',
    'its backups',
    'stays on the server'
  ])
    expect(ask.message).toContain(s)
  await act(async () => ask.onConfirm())
  expect(m.enabled).toBe(1)
  expect(toast).not.toHaveBeenCalled()
})

it('says so when nothing was allowed, and asks nobody who is signed out', async () => {
  m.result = { ok: false, reason: 'denied' }
  await mount()
  act(() => box()?.click())
  await act(async () => (m.ask as Ask).onConfirm())
  expect(toast).toHaveBeenLastCalledWith('Health Connect permission not granted')
  act(() => root.unmount())
  root = createRoot(host)
  m.user = null
  m.ask = null
  await mount()
  act(() => box()?.click())
  expect(m.ask).toBeNull()
  expect(toast).toHaveBeenLastCalledWith('Connect to your server first')
})

it('on: the counts, the missing history with a way to allow it, and off without a question', async () => {
  m.file = { ...m.file, on: true, user: 'u1', sent: 1234, refused: 2, at: Date.now(), history: false }
  await mount()
  expect(host.textContent).toContain('1,234 records sent. 2 were refused by the server.')
  await act(async () => row('Only the last 30 days')?.click())
  expect(m.enabled).toBe(1)
  expect(m.opened).toBe(1)
  await act(async () => box()?.click())
  expect(m.ask).toBeNull()
  expect(m.disabled).toBe(1)
})

it('says what it is sending, and what went wrong', async () => {
  m.file = { ...m.file, on: true, user: 'u1', sending: 'RestingHeartRate', error: 'server-old', history: true }
  await mount()
  expect(host.textContent).toContain('Sending now: resting heart rate.')
  expect(host.textContent).toContain('Your server is older than this app.')
  expect(host.textContent).not.toContain('Only the last 30 days')
})

it('is not there where Health Connect is not', async () => {
  m.status = 'unsupported'
  await mount()
  expect(host.textContent).toBe('')
})
