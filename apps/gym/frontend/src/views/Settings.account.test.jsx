// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '../lib/query.ts'
import Settings from './Settings.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Settings → Account with one login (docs/WAVE2_DESIGN.md): a signed-in browser changes the
   password and sees its signed-in devices; a guest signs in with the password, or creates the
   profile while the server has none; and "Sign in" after the server ended a session opens the
   password sheet. */
const mocks = vi.hoisted(() => {
  // `kept` is one array for good: KeptChangesRows re-asks whenever the function changes, and a
  // fresh [] per answer would re-render it forever.
  const state = { S: null, user: null, sync: null, config: null, sheets: [], kept: [] }
  state.api = vi.fn(async () => ({}))
  state.snapshot = () => ({
    S: state.S, user: state.user, sync: state.sync, config: state.config, coachLocal: null,
    update: vi.fn(), replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(), resetDemo: vi.fn(),
    syncNow: vi.fn(), unsyncedChanges: () => ({ owed: false, count: 0 }), keptChanges: async () => state.kept,
    disconnectServer: vi.fn(), signOut: vi.fn(), signOutAll: vi.fn(), adoptProfile: vi.fn(),
  })
  return state
})
vi.mock('../store/gym-records.ts', () => import('../test-utils/gym-records.ts'))
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: (render, opts) => { mocks.sheets.push({ render, opts }); return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.ts', async () => ({
  trpcFetch: (await import('../test-utils/trpc.ts')).fakeTrpcFetch(path => (path === 'account.password' ? { set: true, setAt: null, name: 'andi' } : {})),
  api: (...a) => mocks.api(...a), IS_ANDROID: false, passwordLogin: vi.fn(), passwordRegister: vi.fn(),
}))
vi.mock('../lib/push.ts', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.ts', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/mobile.ts', () => ({ MOBILE: false, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn() }))
vi.mock('./MobileOnboarding.tsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.tsx', () => ({
  confirmSheet: vi.fn(),
  equipmentProfileSheet: vi.fn(), menuSheet: vi.fn(), askAddDeviceData: vi.fn(),
}))

globalThis.__APP_VERSION__ ??= 'test'

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(<QueryClientProvider client={queryClient}>{el}</QueryClientProvider>))
  return host
}
const settle = () => act(() => new Promise(r => setTimeout(r, 10)))
const section = (page, title) => [...page.querySelectorAll('.sect')].find(s => s.querySelector('.sect-t')?.textContent === title)
const titles = el => [...el.querySelectorAll('.lrow-t')].map(t => t.textContent)
const rowByTitle = (el, title) => [...el.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)

beforeEach(() => {
  mocks.S = { unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none', gifSize: 'full', workouts: [], routines: [], exWeights: {} }
  mocks.user = { id: 'u1', name: 'andi' }
  mocks.sync = { status: 'ok', offline: false, pending: false, auth: false, lastError: null, lastSynced: Date.now(), server: null }
  mocks.config = { signup_open: false }
  mocks.sheets.length = 0
})
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }); queryClient.clear() })

describe('Settings → Account with one login', () => {
  it('a signed-in browser: Change password, Signed-in devices, Recent sign-ins, Sign out, Sign out everywhere', async () => {
    const page = mount(<Settings page="account" />)
    await settle()
    const account = section(page, 'Account')
    expect(titles(account)).toEqual(['Change password', 'Signed-in devices', 'Recent sign-ins', 'Sign out', 'Sign out everywhere', 'Account ID'])
    expect(page.textContent).not.toMatch(/passkey|Pair the mobile app|Delete my account/i)
  })

  it('a guest: Sign in, and Create new profile only while the server has none', () => {
    mocks.user = null
    mocks.sync = null
    const page = mount(<Settings page="account" />)
    expect(titles(section(page, 'Account'))).toEqual(['Sign in'])
    act(() => rowByTitle(section(page, 'Account'), 'Sign in').click())
    const sheet = mount(mocks.sheets.at(-1).render(() => {}))
    expect(sheet.querySelector('h3').textContent).toBe('Sign in')

    mocks.config = { signup_open: true }
    const open = mount(<Settings page="account" />)
    const account = section(open, 'Account')
    expect(titles(account)).toEqual(['Sign in', 'Create new profile'])
    act(() => rowByTitle(account, 'Create new profile').click())
    const create = mount(mocks.sheets.at(-1).render(() => {}))
    expect(create.querySelector('h3').textContent).toBe('Create your profile')
    expect(create.querySelector('input[name="new-password"]')).toBeTruthy()
  })

  it('"Sign in" after the server ended the session opens the password sheet', () => {
    mocks.sync = { status: 'auth', offline: false, pending: true, auth: true, lastError: { status: 401 }, lastSynced: 0, server: null }
    const page = mount(<Settings page="account" />)
    const row = rowByTitle(section(page, 'Server & sync'), 'Sign in')
    expect(row).toBeTruthy()
    act(() => row.click())
    const sheet = mount(mocks.sheets.at(-1).render(() => {}))
    expect(sheet.querySelector('input[type="password"]')).toBeTruthy()
  })
})
