// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initBackButton } from './back.ts'
import { setNav } from './nav.ts'

const { App, ui, remove, leave } = vi.hoisted(() => ({
  leave: vi.fn(),
  App: { addListener: vi.fn(), exitApp: vi.fn() },
  ui: { sheets: [], closeSheet: vi.fn(), toast: vi.fn() },
  remove: vi.fn(),
}))
vi.mock('./unsaved.ts', () => ({ leave }))
vi.mock('@capacitor/app', () => ({ App }))
vi.mock('./mobile.ts', () => ({ MOBILE: true }))
vi.mock('../store/useUI.ts', () => ({ useUI: { getState: () => ui } }))

let back
beforeEach(() => {
  vi.clearAllMocks()
  App.addListener.mockResolvedValue({ remove })
  leave.mockImplementation(go => go())
  back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
})
afterEach(() => {
  back.mockRestore()
  history.replaceState(null, '', '/')
})

describe('the native back listener', () => {
  it('reads the current hash route without its query and checks the current navigation key', async () => {
    history.replaceState({ key: 'home-1' }, '', '#/home?range=month')
    const stop = await initBackButton()
    expect(App.addListener.mock.calls[0][0]).toBe('backButton')
    const handler = App.addListener.mock.calls[0][1]
    expect(handler({ canGoBack: true })).toBe('arm-exit')
    // Router replacements change the key even if navigation returned to the same URL.
    history.replaceState({ key: 'home-2' }, '', '#/home?range=month')
    expect(handler({ canGoBack: true })).toBe('arm-exit')
    expect(App.exitApp).not.toHaveBeenCalled()
    expect(handler({ canGoBack: true })).toBe('exit')
    expect(App.exitApp).toHaveBeenCalledOnce()
    expect(back).not.toHaveBeenCalled()
    await stop()
    expect(remove).toHaveBeenCalledOnce()
  })

  it('lets a form with unsaved changes ask before a page is left, by going back or to Home', async () => {
    const navigate = vi.fn()
    setNav(navigate)
    leave.mockImplementation(() => {})
    const stop = await initBackButton()
    const handler = App.addListener.mock.calls[0][1]
    history.replaceState({ key: 'form', idx: 2 }, '', '#/food/foods/new')
    expect(handler({ canGoBack: true })).toBe('history')
    history.replaceState({ key: 'targets', idx: 2 }, '', '#/food/targets')
    expect(handler({ canGoBack: true })).toBe('home')
    expect(leave).toHaveBeenCalledTimes(2)
    expect(back).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    leave.mock.calls[0][0]()
    expect(back).toHaveBeenCalledOnce()
    stop()
  })

  it('goes to Home from another tab, in place of that tab', async () => {
    const navigate = vi.fn()
    setNav(navigate)
    history.replaceState({ key: 'stats', idx: 4 }, '', '#/stats?section=body')
    const stop = await initBackButton()
    expect(App.addListener.mock.calls[0][1]({ canGoBack: true })).toBe('home')
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/home', { replace: true })
    expect(back).not.toHaveBeenCalled()
    expect(App.exitApp).not.toHaveBeenCalled()
    stop()
    setNav(() => {})
  })

  it('keeps native Back navigating history on a detail page', async () => {
    history.replaceState({ key: 'detail' }, '', '#/plan/r/one')
    const stop = await initBackButton()
    const handler = App.addListener.mock.calls[0][1]
    expect(handler({ canGoBack: true })).toBe('history')
    expect(back).toHaveBeenCalledOnce()
    expect(ui.toast).not.toHaveBeenCalled()
    expect(App.exitApp).not.toHaveBeenCalled()
    await stop()
  })
})
