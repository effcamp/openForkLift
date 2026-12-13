// @vitest-environment happy-dom
// Home's one look per start (components/WhatsNew.jsx): What's new once after an update, never
// during a workout. The app no longer checks for updates itself.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ toast: null, openSheet: null }))
vi.mock('../lib/demo.js', () => ({ DEMO: false }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: mocks.toast, openSheet: mocks.openSheet }) } }))
globalThis.__APP_VERSION__ = '1.4.6'

const { lookOnStart, _resetLookForTests } = await import('./WhatsNew.jsx')
const seen = { workouts: [] }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('gym_seen_version', '1.4.6')
  _resetLookForTests()
  mocks.toast = vi.fn()
  mocks.openSheet = vi.fn()
})

describe('the look on start', () => {
  it('same version as last time: nothing, and no update check', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    await lookOnStart(seen)
    expect(mocks.openSheet).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockRestore()
  })

  it('after an update the sheet opens once', async () => {
    localStorage.setItem('gym_seen_version', '1.4.5')
    await lookOnStart(seen)
    expect(mocks.openSheet).toHaveBeenCalledTimes(1)
    _resetLookForTests()
    await lookOnStart(seen)
    expect(mocks.openSheet).toHaveBeenCalledTimes(1)
  })

  it('during a workout: nothing at all', async () => {
    localStorage.setItem('gym_seen_version', '1.4.5')
    await lookOnStart({ workouts: [], active: { id: 'a' } })
    expect(mocks.openSheet).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
  })
})
