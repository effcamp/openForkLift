// @vitest-environment happy-dom
// The phone app's first-start permission step (owner request, TestFlight): after "Use on this
// device" or a finished pairing, one screen explains notifications, and its one button, Continue, always goes on to the OS
// dialog (App Review 5.1.1(iv): our screen must never let the real ask be skipped). Shown
// once per device, never for a permission already granted or one the OS will not ask for again,
// never off the phone app. Continue goes through the same request the first rest makes
// (rest-alert.ts), so the first rest does not ask a second time.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const h = vi.hoisted(() => ({ MOBILE: true, display: 'prompt', after: 'granted', finish: vi.fn(), requests: 0 }))
vi.mock('../lib/mobile.ts', () => ({ get MOBILE() { return h.MOBILE }, isAndroid: async () => h.MOBILE }))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: h.display }),
    requestPermissions: async () => { h.requests++; h.display = h.after; return { display: h.after } },
  },
}))
vi.mock('../store/useStore.ts', () => {
  const snap = () => ({ finishPermSteps: h.finish, S: { unit: 'kg', workouts: [] } })
  const useStore = sel => (sel ? sel(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})

const { default: PermissionSteps } = await import('./PermissionSteps.tsx')
const { pendingSteps, SEEN_KEY } = await import('../lib/onboarding-perms.ts')
const { NOTIF_ASKED_KEY, _resetNotifAsk } = await import('../lib/rest-alert.ts')

let host, root
beforeEach(() => {
  Object.assign(h, { MOBILE: true, display: 'prompt', after: 'granted', requests: 0 })
  h.finish.mockReset()
  localStorage.clear()
  _resetNotifAsk()
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() })
const mount = async () => { act(() => root.render(<PermissionSteps />)); await settle() }
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = async el => { await act(async () => { el.click() }); await settle() }

describe('which steps are due', () => {
  it('notifications, while the OS would still ask', async () => {
    expect((await pendingSteps()).map(s => s.id)).toEqual(['notifications'])
  })
  it('none once granted, none once denied for good, none off the phone app', async () => {
    h.display = 'granted'; expect(await pendingSteps()).toEqual([])
    h.display = 'denied'; expect(await pendingSteps()).toEqual([])
    h.display = 'prompt'; h.MOBILE = false; expect(await pendingSteps()).toEqual([])
  })
})

describe('the screen', () => {
  it('explains notifications; Continue asks the OS once and goes on to the app', async () => {
    await mount()
    expect(host.textContent).toContain('Never miss the end of a rest')
    expect(host.textContent).toContain('Training reminders, only if you switch them on')
    expect(host.textContent).not.toMatch(/—/)
    await click(button('Continue'))
    expect(h.requests).toBe(1)
    expect(h.finish).toHaveBeenCalledTimes(1)
    // The first rest does not ask again: the answer is on record where rest-alert.ts looks.
    expect(localStorage.getItem(NOTIF_ASKED_KEY)).toBe('granted')
    expect(JSON.parse(localStorage.getItem(SEEN_KEY))).toEqual(['notifications'])
  })

  it('has no way past the OS dialog: one button, and a no there still goes on', async () => {
    h.after = 'denied'
    await mount()
    expect([...host.querySelectorAll('button')].map(b => b.textContent.trim())).toEqual(['Continue'])
    await click(button('Continue'))
    expect(h.requests).toBe(1)
    expect(h.finish).toHaveBeenCalledTimes(1)
  })

  it('is shown once per device', async () => {
    await mount()
    await click(button('Continue'))
    act(() => root.unmount()); root = createRoot(host); h.finish.mockReset()
    await mount()
    expect(host.textContent).toBe('')
    expect(h.finish).toHaveBeenCalledTimes(1)
  })

  it('with nothing to ask, renders nothing and goes straight on', async () => {
    h.display = 'granted'
    await mount()
    expect(host.textContent).toBe('')
    expect(h.finish).toHaveBeenCalledTimes(1)
  })
})
