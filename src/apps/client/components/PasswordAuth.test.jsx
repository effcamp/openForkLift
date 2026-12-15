// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { answered } from '../test/utils/trpc.ts'
import { queryClient } from '../lib/query.ts'
import { passwordError, PasswordSignInSheet, PasswordRegisterForm, PasswordRow, PasswordSheet, SessionsSheet, SignInsSheet } from './PasswordAuth.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* The owner's password on screen (docs/WAVE2_DESIGN.md, one login): the sign-in sheet, creating
   the server's one profile, changing the password, and the list of signed-in devices. The API is
   a stand-in; what each form sends, and what it says back, is the point. */
const mocks = vi.hoisted(() => {
  const state = { hasData: false, confirms: [], sheets: [], answers: {}, calls: [] }
  state.toast = vi.fn()
  state.setUser = vi.fn()
  state.adoptProfile = vi.fn(async () => ({}))
  state.pushState = vi.fn(async () => {})
  state.pullState = vi.fn(async () => {})
  state.passwordLogin = vi.fn()
  state.passwordRegister = vi.fn()
  state.api = vi.fn(async (path, init) => {
    state.calls.push({ path, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
    const a = state.answers[(init?.method || 'GET') + ' ' + path]
    if (a instanceof Error) throw a
    return a ?? {}
  })
  state.snapshot = () => ({
    S: {}, config: {}, user: { name: 'andi' },
    setUser: state.setUser, adoptProfile: state.adoptProfile, pushState: state.pushState, pullState: state.pullState,
  })
  return state
})
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, hasData: () => mocks.hasData }
})
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: (render, opts) => { mocks.sheets.push({ render, opts }); return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.ts', async () => ({
  api: (...a) => mocks.api(...a),
  // The procedures answer from mocks.answers too, by path ('account.sessions').
  trpcFetch: (await import('../test/utils/trpc.ts')).fakeTrpcFetch((path, input) => {
    mocks.calls.push({ path, input })
    const a = mocks.answers[path]
    if (a instanceof Error) throw a
    return a ?? {}
  }),
  passwordLogin: (...a) => mocks.passwordLogin(...a),
  passwordRegister: (...a) => mocks.passwordRegister(...a),
}))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: vi.fn(), confirmSheet: o => mocks.confirms.push(o) }))

const fail = (status, data) => Object.assign(new Error(data?.error || 'HTTP ' + status), { status, data })

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(<QueryClientProvider client={queryClient}>{el}</QueryClientProvider>))
  return host
}
const settle = () => act(answered)
function type(el, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const byPlaceholder = (host, p) => host.querySelector(`input[placeholder="${p}"]`)
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent === text)
const submit = async host => { act(() => { host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) }); await settle() }
const alertText = host => host.querySelector('[role="alert"]')?.textContent || null
const click = async (host, text) => { act(() => button(host, text).click()); await settle() }

beforeEach(() => {
  mocks.confirms.length = 0
  mocks.hasData = false
  mocks.sheets.length = 0
  mocks.answers = {}
  mocks.calls.length = 0
  for (const f of [mocks.toast, mocks.setUser, mocks.adoptProfile, mocks.pushState, mocks.pullState, mocks.passwordLogin,
    mocks.passwordRegister]) f.mockClear()
})
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }); queryClient.clear() })

describe('passwordError', () => {
  it('words each server code, and a pause with how long it lasts', () => {
    expect(passwordError(fail(401, { code: 'bad-credentials' }))).toBe('Wrong password.')
    expect(passwordError(fail(400, { code: 'too-short' }))).toBe('Use at least 10 characters.')
    expect(passwordError(fail(403, { code: 'closed' }))).toBe('This server already has its profile. Sign in with its password.')
    expect(passwordError(fail(403, { code: 'current-wrong' }))).toBe('Your current password is not right.')
    expect(passwordError(fail(429, { retryAfter: 300 }))).toBe('Too many attempts. Try again in 5 minutes.')
    expect(passwordError(fail(500, { error: 'boom' }))).toBe('boom')
    expect(passwordError({})).toBe('Sign-in failed')
  })
})

describe('PasswordSignInSheet', () => {
  it('asks for the password only, then signs in and merges what this device kept', async () => {
    mocks.passwordLogin.mockResolvedValue({ id: 'u1', name: 'andi' })
    const close = vi.fn()
    const host = mount(<PasswordSignInSheet close={close} />)
    expect(host.querySelectorAll('input:not([hidden])').length).toBe(1)
    await submit(host)
    expect(alertText(host)).toBe('Enter your password.')
    expect(mocks.passwordLogin).not.toHaveBeenCalled()
    type(byPlaceholder(host, 'Password'), 'correct horse battery')
    await submit(host)
    expect(mocks.passwordLogin).toHaveBeenCalledWith('correct horse battery')
    expect(mocks.setUser).toHaveBeenCalledWith({ id: 'u1', name: 'andi' }, { adopt: true })
    expect(close).toHaveBeenCalled()
    expect(mocks.adoptProfile).toHaveBeenCalled()
  })

  it('a wrong password stays on the sheet and says so, without signing anyone in', async () => {
    mocks.passwordLogin.mockRejectedValue(fail(401, { code: 'bad-credentials' }))
    const close = vi.fn()
    const host = mount(<PasswordSignInSheet close={close} />)
    type(byPlaceholder(host, 'Password'), 'nope nope nope')
    await submit(host)
    expect(alertText(host)).toBe('Wrong password.')
    expect(mocks.setUser).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })
})

describe('PasswordRegisterForm', () => {
  function Form({ close }) {
    const [name, setName] = React.useState('')
    return <PasswordRegisterForm close={close} name={name} setName={setName} />
  }
  it('checks the name, the length and the repeat here, then creates the profile', async () => {
    mocks.passwordRegister.mockResolvedValue({ id: 'u1', name: 'andi' })
    const close = vi.fn()
    const host = mount(<Form close={close} />)
    await submit(host)
    expect(alertText(host)).toBe('Enter a name')
    type(byPlaceholder(host, 'Your name'), 'andi')
    type(byPlaceholder(host, 'Password'), 'short')
    await submit(host)
    expect(alertText(host)).toBe('Use at least 10 characters.')
    type(byPlaceholder(host, 'Password'), 'correct horse battery')
    type(byPlaceholder(host, 'Repeat the password'), 'correct horse batter')
    await submit(host)
    expect(alertText(host)).toBe('The two passwords are not the same.')
    expect(mocks.passwordRegister).not.toHaveBeenCalled()
    type(byPlaceholder(host, 'Repeat the password'), 'correct horse battery')
    await submit(host)
    expect(mocks.passwordRegister).toHaveBeenCalledWith('andi', 'correct horse battery')
    expect(mocks.setUser).toHaveBeenCalledWith({ id: 'u1', name: 'andi' })
    expect(mocks.pullState).toHaveBeenCalled()
    expect(close).toHaveBeenCalled()
  })

  it('a server that already has its profile says so', async () => {
    mocks.passwordRegister.mockRejectedValue(fail(403, { code: 'closed' }))
    const host = mount(<Form close={vi.fn()} />)
    type(byPlaceholder(host, 'Your name'), 'andi')
    type(byPlaceholder(host, 'Password'), 'correct horse battery')
    type(byPlaceholder(host, 'Repeat the password'), 'correct horse battery')
    await submit(host)
    expect(alertText(host)).toBe('This server already has its profile. Sign in with its password.')
  })
})

describe('Settings → Change password', () => {
  it('the row reads the server and opens the sheet', async () => {
    mocks.answers['account.password'] = { set: true, setAt: new Date().toISOString(), name: 'andi' }
    const host = mount(<PasswordRow />)
    await settle()
    expect(host.textContent).toContain('Change password')
    act(() => host.querySelector('.lrow').click())
    expect(mocks.sheets.length).toBe(1)
  })

  it('needs the current password, checks the new one here, and sends both', async () => {
    const close = vi.fn()
    const reread = vi.spyOn(queryClient, 'invalidateQueries')
    const host = mount(<PasswordSheet status={{ set: true, name: 'andi' }} close={close} />)
    await submit(host)
    expect(alertText(host)).toBe('Enter your password.')
    type(byPlaceholder(host, 'Current password'), 'old password here')
    type(byPlaceholder(host, 'New password'), 'new password here')
    type(byPlaceholder(host, 'Repeat the password'), 'new password here')
    await submit(host)
    expect(mocks.calls).toEqual([{ path: '/api/account/password', method: 'POST', body: { current: 'old password here', next: 'new password here' } }])
    expect(close).toHaveBeenCalled()
    expect(reread).toHaveBeenCalledWith({ queryKey: [['account']] })
    reread.mockRestore()
    expect(mocks.toast).toHaveBeenCalledWith('Password saved. You’re now signed out everywhere else.')
  })

  it('a wrong current password stays on the sheet', async () => {
    mocks.answers['POST /api/account/password'] = fail(403, { code: 'current-wrong' })
    const close = vi.fn()
    const host = mount(<PasswordSheet status={{ set: true, name: 'andi' }} close={close} />)
    type(byPlaceholder(host, 'Current password'), 'wrong one here')
    type(byPlaceholder(host, 'New password'), 'new password here')
    type(byPlaceholder(host, 'Repeat the password'), 'new password here')
    await submit(host)
    expect(alertText(host)).toBe('Your current password is not right.')
    expect(close).not.toHaveBeenCalled()
  })
})

describe('Settings → Signed-in devices', () => {
  const now = Date.now()
  beforeEach(() => {
    mocks.answers['account.sessions'] = { sessions: [
      { id: 's1', kind: 'browser', label: 'Firefox on Linux', created: now, lastUsed: now, current: true },
      { id: 's2', kind: 'device', label: 'Pixel', created: now - 86400000 * 3, lastUsed: now - 86400000 * 2 },
    ] }
  })
  it('lists every browser and phone, this one marked, and signs another one out after asking', async () => {
    const host = mount(<SessionsSheet close={vi.fn()} />)
    await settle()
    expect(host.textContent).toContain('Firefox on Linux')
    expect(host.textContent).toContain('This device')
    expect(host.textContent).toContain('Pixel')
    act(() => [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Pixel')).click())
    expect(mocks.confirms.length).toBe(1)
    expect(mocks.confirms[0].title).toBe('Sign out “Pixel”?')
    mocks.calls.length = 0
    await act(async () => { await mocks.confirms[0].onConfirm() }); await settle()
    expect(mocks.calls[0]).toEqual({ path: 'account.revokeSession', input: { id: 's2' } })
    expect(mocks.calls[1].path).toBe('account.sessions') // and the list is read again
    expect(mocks.toast).toHaveBeenCalledWith('Signed out')
  })
  it('one that was gone already is said so, and leaves the list', async () => {
    const host = mount(<SessionsSheet close={vi.fn()} />)
    await settle()
    void act(() => [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Pixel')).click())
    mocks.answers['account.revokeSession'] = fail(404, { error: 'no such session' })
    mocks.answers['account.sessions'] = { sessions: mocks.answers['account.sessions'].sessions.slice(0, 1) }
    await act(async () => { await mocks.confirms[0].onConfirm() }); await settle()
    expect(mocks.toast).toHaveBeenCalledWith('no such session')
    expect(host.textContent).not.toContain('Pixel')
  })
  it('this device cannot be signed out from the list (Sign out does that)', async () => {
    const host = mount(<SessionsSheet close={vi.fn()} />)
    await settle()
    const me = [...host.querySelectorAll('.lrow')].find(el => el.textContent.includes('Firefox'))
    expect(me.tagName).toBe('DIV')
    act(() => me.click())
    expect(mocks.confirms.length).toBe(0)
  })
})

describe('recent sign-ins', () => {
  it('words each event, with the device, the time and the address when there is one', async () => {
    mocks.answers['account.signins'] = { signins: [
      { ts: Date.UTC(2026, 11, 14, 15, 30), ev: 'auth.password.fail', ok: false, kind: 'browser', label: 'Chrome · Windows', ip: '203.0.113.0/24', n: 6, locked: true },
      { ts: Date.UTC(2026, 11, 13, 9, 0), ev: 'auth.password.ok', ok: true, kind: 'device', label: 'Pixel 9' },
      { ts: Date.UTC(2026, 11, 12, 9, 0), ev: 'server.password.reset', ok: true, kind: 'server' },
    ] }
    const host = mount(<SignInsSheet close={vi.fn()} />)
    await settle()
    const rows = [...host.querySelectorAll('.lrow')].map(el => el.textContent)
    expect(rows.length).toBe(3)
    expect(rows[0]).toContain('Wrong password 6 times, then sign-in paused')
    expect(rows[0]).toContain('Chrome · Windows')
    expect(rows[0]).toContain('203.0.113.0/24')
    expect(rows[1]).toContain('Signed in')
    expect(rows[1]).toContain('Pixel 9')
    expect(rows[2]).toContain('Password reset on the server')
    expect(rows[2]).not.toContain('Browser')
  })
  it('says so when there is nothing yet', async () => {
    mocks.answers['account.signins'] = { signins: [] }
    const host = mount(<SignInsSheet close={vi.fn()} />)
    await settle()
    expect(host.textContent).toContain('No sign-ins yet.')
  })
})
