// @vitest-environment happy-dom
// A profile created from nothing gets the new defaults; one that already exists keeps what it had
// through DEF.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { freshState, DEF, restoredStateFor, restartedState, useStore } from './useStore.js'

describe('layout pick', () => {
  it('a fresh profile asks for a workout layout once, an existing one never (LayoutPick)', () => {
    expect(freshState().layoutAsk).toBe(true)
    expect(DEF.layoutAsk).toBeUndefined()
  })
})

describe('exercise animations default', () => {
  it('a fresh profile starts with Small animations, the thumbnail on the workout screen', () => {
    expect(freshState().gifSize).toBe('mini')
  })

  it('DEF keeps Full, so an existing profile without the key is not changed under it', () => {
    expect(DEF.gifSize).toBe('full')
    const S = restoredStateFor({ workouts: [], routines: [], bodyweight: [], customEx: [] }, { workouts: [{ id: 'w1' }], routines: [] })
    expect(S.gifSize).toBe('full')
  })
})

// A reset, or another account signing in on this device, starts a new profile: the same new
// defaults as a first run, in the language already on screen, and the reset keeps its stamps.
describe('starting over', () => {
  const old = () => ({ ...JSON.parse(JSON.stringify(DEF)), lang: 'de', gifSize: 'full', resetAt: 5, resetIds: { workouts: ['w-old'] }, workouts: [{ id: 'w1', d: '2026-09-01', entries: [] }] })
  afterEach(() => { localStorage.clear(); useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: null, ready: false }) })

  it('Reset everything gives small animations, in the same language', async () => {
    useStore.setState({ S: old(), user: null })
    await useStore.getState().resetEverything()
    const S = useStore.getState().S
    expect(S.gifSize).toBe('mini')
    expect(S.lang).toBe('de')
    expect(S.langAuto).toBe(false)
    expect(S.workouts).toEqual([])
    expect(S.resetAt).toBeGreaterThan(5)
    expect(S.resetIds.workouts).toEqual(expect.arrayContaining(['w-old', 'w1']))
  })

  it('restartedState keeps a language nobody picked yet marked as such', () => {
    expect(restartedState({ lang: 'ar', langAuto: true })).toMatchObject({ lang: 'ar', langAuto: true, gifSize: 'mini' })
  })

  it('another account signing in on this device starts from the same new profile', () => {
    localStorage.setItem('gym_owner', 'user-1')
    useStore.setState({ S: old(), user: { id: 'user-1' } })
    useStore.getState().setUser({ id: 'user-2', name: 'Two' })
    const S = useStore.getState().S
    expect(S.workouts).toEqual([])
    expect(S.gifSize).toBe('mini')
    expect(S.lang).toBe('de')
  })
})
