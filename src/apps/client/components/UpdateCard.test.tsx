// @vitest-environment happy-dom
// An update of the sideloaded app: Home asks for a tap only when Android needs one, and Settings
// says where it stands.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUpdateState } from '../lib/app-update.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const m = vi.hoisted(() => ({
  state: {} as AppUpdateState,
  updateNow: vi.fn<() => Promise<void>>(),
  downloadUpdate: vi.fn<() => Promise<boolean>>(),
  installUpdate: vi.fn<() => Promise<void>>()
}))
vi.mock('../lib/app-update.ts', () => ({
  useAppUpdate: () => m.state,
  updateNow: m.updateNow,
  downloadUpdate: m.downloadUpdate,
  installUpdate: m.installUpdate
}))
const { default: UpdateCard, UpdateRow } = await import('./UpdateCard.tsx')

const ready = (version: string): AppUpdateState => ({
  on: true,
  release: { version, versionCode: 9000, url: '', sha256: '' },
  step: 'idle',
  progress: 0,
  ready: true,
  needsTap: true,
  server: version
})
let host: HTMLElement
let root: Root
beforeEach(() => {
  for (const fn of [m.updateNow, m.downloadUpdate, m.installUpdate]) fn.mockReset()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})
const draw = (el: React.ReactNode) => act(() => root.render(el))
const text = () => host.textContent

describe('UpdateCard', () => {
  it('offers the update when Android wants a tap for it', () => {
    m.state = ready('0.9.0')
    draw(<UpdateCard />)
    expect(text()).toBe('Version 0.9.0 is readyUpdate')
    act(() => host.querySelector('button')?.click())
    expect(m.updateNow).toHaveBeenCalledTimes(1)
  })

  it('is not there when the update goes in by itself, or there is none', () => {
    for (const s of [{ needsTap: false }, { release: null }, { on: false }]) {
      m.state = { ...ready('0.9.0'), ...s }
      draw(<UpdateCard />)
      expect(text()).toBe('')
    }
  })

  it('stays closed for that version only', () => {
    m.state = ready('0.9.0')
    draw(<UpdateCard />)
    act(() => host.querySelector<HTMLElement>('[aria-label="Close"]')?.click())
    expect(text()).toBe('')
    m.state = ready('0.10.0')
    draw(<UpdateCard key="later" />)
    expect(text()).toContain('0.10.0')
  })
})

describe('UpdateRow', () => {
  it('says what is going on, and takes no second tap meanwhile', () => {
    m.state = { ...ready('0.9.0'), ready: false, step: 'downloading', progress: 0.42 }
    draw(<UpdateRow />)
    expect(text()).toContain('Downloading… 42%')
    expect(host.querySelector('button')).toBeNull()
  })

  it('checks on a tap when nothing is known to be newer', () => {
    m.state = { ...ready('0.9.0'), release: null, ready: false }
    draw(<UpdateRow />)
    expect(text()).toContain('Check for updatesUp to date')
    act(() => host.querySelector('button')?.click())
    expect(m.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('downloads on one tap and installs on another', () => {
    m.state = { ...ready('0.9.0'), ready: false }
    draw(<UpdateRow />)
    expect(text()).toContain('Download updateVersion 0.9.0 is out')
    act(() => host.querySelector('button')?.click())
    expect(m.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(m.installUpdate).not.toHaveBeenCalled()
    m.state = ready('0.9.0')
    draw(<UpdateRow />)
    expect(text()).toContain('Install updateVersion 0.9.0 is ready')
    act(() => host.querySelector('button')?.click())
    expect(m.installUpdate).toHaveBeenCalledTimes(1)
    expect(m.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(m.updateNow).not.toHaveBeenCalled()
  })
})
