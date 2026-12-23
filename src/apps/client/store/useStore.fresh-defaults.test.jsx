// @vitest-environment happy-dom
// A profile created from nothing gets the new defaults; one that already exists keeps what it had
// through DEF.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', () => ({ api: vi.fn() }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { DEF } from './profile/defaults.ts'
import { reopen, useStore } from '../test/utils/saved.ts'

// A reset, or another account signing in on this device, starts a new profile: the same new
// defaults as a first run.
describe('starting over', () => {
  const old = () => ({ ...JSON.parse(JSON.stringify(DEF)), resetAt: 5, resetIds: { workouts: ['w-old'] }, workouts: [{ id: 'w1', d: '2026-09-01', entries: [] }] })
  beforeEach(async () => { localStorage.clear(); await reopen() })
  afterEach(() => { localStorage.clear(); useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: null, ready: false }) })

  it('Reset everything starts over with an empty profile', async () => {
    useStore.setState({ S: old(), user: null })
    useStore.getState().resetEverything()
    const S = useStore.getState().S
    expect(S.workouts).toEqual([])
    // For Health Connect: what the app wrote there of it goes too.
    expect(S.deleted.workouts.w1).toBeGreaterThan(5)
    expect([S.resetAt, S.resetIds]).toEqual([undefined, undefined])
  })

  it('another account signing in on this device starts from the same new profile', async () => {
    await reopen({ owner: 'user-1' })
    useStore.setState({ S: old(), user: { id: 'user-1' } })
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    const S = useStore.getState().S
    expect(S.workouts).toEqual([])
  })
})
