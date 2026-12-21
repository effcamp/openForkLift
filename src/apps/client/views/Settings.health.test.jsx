// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

// #200: the Health Connect card. Only on the Android app, only where Health Connect is there or
// can be installed, off until switched on, and turning it off asks what happens to what was
// already written. lib/health-sync.ts is mocked; its own tests cover the writing.
const mocks = vi.hoisted(() => {
  const state = { S: null, MOBILE: true, android: true, status: { status: 'available', granted: false }, health: { on: false, written: {}, error: null } }
  state.snapshot = () => ({
    S: state.S, user: null, update: vi.fn(),
    replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(),
    signOut: vi.fn(), signOutAll: vi.fn(), resetDemo: vi.fn(), disconnectServer: vi.fn(),
  })
  state.enableHealth = vi.fn(async () => { state.health = { ...state.health, on: true }; return { ok: true, health: state.health } })
  state.disableHealth = vi.fn(async ({ removeWritten }) => { state.health = { ...state.health, on: false, written: removeWritten ? {} : state.health.written }; return state.health })
  state.openHealthConnect = vi.fn(async () => {})
  state.readGrant = true
  state.enableRead = vi.fn(async kind => {
    if (!state.readGrant) return { ok: false, reason: 'denied' }
    state.health = { ...state.health, [kind === 'hr' ? 'readHr' : 'readWeight']: true }
    return { ok: true, health: state.health }
  })
  state.disableRead = vi.fn(async kind => { state.health = { ...state.health, [kind === 'hr' ? 'readHr' : 'readWeight']: false }; return state.health })
  state.menuSheet = vi.fn()
  state.toast = vi.fn()
  return state
})
vi.mock('../store/gym-records.ts', () => import('../test/utils/gym-records.ts'))
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ toast: mocks.toast, openSheet: vi.fn() })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(), webauthnOK: () => false, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false }))
vi.mock('../lib/push.ts', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.ts', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/mobile.ts', () => ({
  get MOBILE() { return mocks.MOBILE },
  isAndroid: () => Promise.resolve(mocks.android),
  shareExport: vi.fn(), syncReminder: vi.fn(),
}))
vi.mock('../lib/health-sync.ts', () => ({
  healthStatus: () => Promise.resolve(mocks.status),
  loadHealth: () => Promise.resolve(mocks.health),
  enableHealth: (...a) => mocks.enableHealth(...a),
  disableHealth: (...a) => mocks.disableHealth(...a),
  openHealthConnect: (...a) => mocks.openHealthConnect(...a),
  onHealthChange: () => () => {},
  enableRead: (...a) => mocks.enableRead(...a),
  disableRead: (...a) => mocks.disableRead(...a),
}))
// Its own file, components/HealthUpload.test.tsx.
vi.mock('../components/HealthUpload.tsx', () => ({ HealthUpload: () => null }))
vi.mock('./MobileOnboarding.tsx', () => ({ ConnectSheet: () => null }))
vi.mock('../sheets.tsx', () => ({
  confirmSheet: vi.fn(),
  equipmentProfileSheet: vi.fn(), menuSheet: (...a) => mocks.menuSheet(...a),
}))

globalThis.__APP_VERSION__ ??= 'test'

let host, root
beforeEach(() => {
  mocks.S = { unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none', workouts: [], routines: [], exWeights: {} }
  mocks.MOBILE = true
  mocks.android = true
  mocks.status = { status: 'available', granted: false }
  mocks.health = { on: false, written: {}, error: null }
  mocks.readGrant = true
  for (const k of ['enableHealth', 'disableHealth', 'openHealthConnect', 'menuSheet', 'toast', 'enableRead', 'disableRead']) mocks[k].mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = async () => {
  // Since 1.4.4 the card is a page of its own under Integrations.
  await act(async () => { root.render(<Settings page="health-connect" />) })
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
const row = text => [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes(text))
const writeSwitch = () => row('Write to Health Connect')?.querySelector('[role="switch"]')

describe('Settings — Health Connect', () => {
  it('is not there on the web build, or on a phone without Health Connect', async () => {
    mocks.MOBILE = false
    await mount()
    expect(row('Health Connect')).toBeUndefined()

    mocks.MOBILE = true
    mocks.status = { status: 'unsupported', granted: false }
    await mount()
    expect(row('Health Connect')).toBeUndefined()
  })

  it('starts off, and turning it on goes through enableHealth', async () => {
    await mount()
    expect(writeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(row('Open Health Connect')).toBeUndefined()
    await act(async () => { writeSwitch().click() })
    expect(mocks.enableHealth).toHaveBeenCalledTimes(1)
    expect(writeSwitch().getAttribute('aria-checked')).toBe('true')
    expect(row('Open Health Connect')).toBeTruthy()
  })

  it('turning it off asks whether to keep or remove what was written', async () => {
    mocks.health = { on: true, written: { 'opengym-w-w1': { k: 'session', h: 'x' } }, error: null }
    await mount()
    act(() => { writeSwitch().click() })
    expect(mocks.disableHealth).not.toHaveBeenCalled()
    const items = mocks.menuSheet.mock.calls[0][0].items
    await act(async () => { await items[1].onClick() })
    expect(mocks.disableHealth).toHaveBeenCalledWith({ removeWritten: true })
    expect(writeSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('offers to grant the permission again when Health Connect refused it', async () => {
    mocks.health = { on: true, written: {}, error: 'permission' }
    await mount()
    await act(async () => { row('Permission withdrawn').click() })
    expect(mocks.enableHealth).toHaveBeenCalledTimes(1)
  })

  it('points to installing Health Connect where it is an app of its own', async () => {
    mocks.status = { status: 'missing', granted: false }
    await mount()
    expect(writeSwitch()).toBeUndefined()
    await act(async () => { row('Install Health Connect').click() })
    expect(mocks.openHealthConnect).toHaveBeenCalledTimes(1)
  })
})

// v1.4.3: reading heart rate and weigh-ins back, each its own switch, independent of writing.
describe('Settings — reading back', () => {
  const sw = text => row(text)?.querySelector('[role="switch"]')

  it('offers both reads, off, next to the write switch', async () => {
    await mount()
    expect(sw('Heart rate from your watch').getAttribute('aria-checked')).toBe('false')
    expect(sw('Weigh-ins from other apps').getAttribute('aria-checked')).toBe('false')
  })

  it('turns one on without the write switch and without the other read', async () => {
    await mount()
    await act(async () => { sw('Heart rate from your watch').click() })
    expect(mocks.enableRead).toHaveBeenCalledWith('hr', expect.any(Function))
    expect(sw('Heart rate from your watch').getAttribute('aria-checked')).toBe('true')
    expect(sw('Weigh-ins from other apps').getAttribute('aria-checked')).toBe('false')
    expect(writeSwitch().getAttribute('aria-checked')).toBe('false')
    expect(mocks.enableHealth).not.toHaveBeenCalled()
    expect(host.textContent).toContain('ForkLift reads only while it is open')
    expect(row('Open Health Connect')).toBeTruthy()
  })

  it('says so when the permission was not granted', async () => {
    mocks.readGrant = false
    await mount()
    await act(async () => { sw('Weigh-ins from other apps').click() })
    expect(mocks.toast).toHaveBeenCalledWith('Health Connect permission not granted')
    expect(sw('Weigh-ins from other apps').getAttribute('aria-checked')).toBe('false')
  })

  it('turns off without asking, and offers to ask again after a withdrawn permission', async () => {
    mocks.health = { on: false, written: {}, error: null, readWeight: true, readError: 'permission' }
    await mount()
    await act(async () => { row('Permission withdrawn').click() })
    expect(mocks.enableRead).toHaveBeenCalledWith('weight', expect.any(Function))
    await act(async () => { sw('Weigh-ins from other apps').click() })
    expect(mocks.disableRead).toHaveBeenCalledWith('weight')
    expect(mocks.menuSheet).not.toHaveBeenCalled()
  })
})
