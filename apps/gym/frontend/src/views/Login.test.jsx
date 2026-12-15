// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Login from './Login.tsx'
import { LostAccessSheet } from '../components/LostAccess.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* The sign-in screen (docs/WAVE2_DESIGN.md, one login): the owner's password, or, while the
   server has no profile yet (`signup_open`), creating it. "Lost access?" gives the server's own
   command that sets a new password. */
const mocks = vi.hoisted(() => {
  const state = { config: null, sheets: [] }
  state.snapshot = () => ({
    config: state.config, S: {},
    setUser: vi.fn(), adoptProfile: vi.fn(), setGuest: vi.fn(), loadConfig: vi.fn(async () => state.config),
    pushState: vi.fn(), pullState: vi.fn(),
  })
  return state
})
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, hasData: () => false }
})
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: render => { mocks.sheets.push(render); return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.ts', () => ({
  api: vi.fn(), passwordLogin: vi.fn(), passwordRegister: vi.fn(),
}))
vi.mock('../lib/demo.ts', () => ({ DEMO: false, REPO: 'https://example.invalid' }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn(), confirmSheet: vi.fn() }))

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const buttons = host => [...host.querySelectorAll('button:not(.lang-chip)')].map(b => b.textContent)
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent === text)

beforeEach(() => { mocks.config = null; mocks.sheets.length = 0 })
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

describe('Login', () => {
  it('a server with its profile: Sign in with the password, and Lost access?', () => {
    mocks.config = { signup_open: false }
    const page = mount(<Login />)
    expect(buttons(page)).toEqual(['Sign in', 'Lost access?'])
    expect(page.textContent).not.toMatch(/passkey|pair|code/i)
    act(() => button(page, 'Sign in').click())
    expect(mocks.sheets.length).toBe(1)
    const sheet = mount(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('input[type="password"]')).toBeTruthy()
  })

  it('a server with no profile yet: only Create your profile, with a name and a password', () => {
    mocks.config = { signup_open: true }
    const page = mount(<Login />)
    expect(buttons(page)).toEqual(['Create your profile'])
    act(() => button(page, 'Create your profile').click())
    const sheet = mount(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('input[placeholder="Your name"]')).toBeTruthy()
    expect(sheet.querySelectorAll('input[type="password"]').length).toBe(2)
  })
})

describe('LostAccessSheet', () => {
  it('gives the server command that sets a new password, and no em dash', () => {
    const sheet = mount(<LostAccessSheet close={() => {}} />)
    expect(sheet.textContent).toContain('docker compose exec api node recover.js')
    expect(sheet.textContent).not.toContain('—')
    expect(sheet.textContent).not.toMatch(/passkey|code from/i)
  })
})
