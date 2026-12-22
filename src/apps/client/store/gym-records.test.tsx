// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { onlineManager } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEF, useStore } from './useStore.ts'
import { editGymRecords, gymKeys, useMeasurements, useWorkouts } from './gym-records.ts'
import { queryClient } from '../lib/query.ts'
import type { State, Workout } from '@forklift/core/model'
import { savedCopy } from '../test/utils/saved.ts'

const workout = (id: string) => ({ id, d: '2026-12-01', start: 1, entries: [] }) as unknown as Workout
const withWorkouts = (...ids: string[]) => ({ ...structuredClone(DEF), workouts: ids.map(workout) }) as unknown as State

let root: Root
let host: HTMLElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  useStore.setState({ S: withWorkouts('a'), user: null })
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  onlineManager.setOnline(true)
})
const settle = () => act(() => new Promise<void>(r => setTimeout(r, 0)))

describe('gym records through Query', () => {
  it('the cache holds the store’s own list, at once', () => {
    queryClient.setQueryData(gymKeys.list('workouts'), useStore.getState().S.workouts)
    useStore.getState().update(s => void s.workouts.push(workout('b')))
    expect(queryClient.getQueryData(gymKeys.list('workouts'))).toBe(useStore.getState().S.workouts)
  })

  it('a change elsewhere in the profile leaves the records alone', () => {
    queryClient.setQueryData(gymKeys.list('workouts'), useStore.getState().S.workouts)
    const before = queryClient.getQueryState(gymKeys.list('workouts'))
    useStore.getState().update(s => void (s.restSec = 45))
    expect(queryClient.getQueryState(gymKeys.list('workouts'))).toBe(before)
  })

  it('a screen shows the records on its first render and follows every change', async () => {
    const seen: string[] = []
    const Screen = () => {
      const list = useWorkouts()
      seen.push(list.map(w => w.id).join())
      return <p>{list.length}</p>
    }
    act(() => root.render(<Screen />))
    expect(seen[0]).toBe('a')
    useStore.setState({ S: withWorkouts('a', 'b', 'c') })
    await settle()
    expect(host.textContent).toBe('3')
  })

  it('a screen that reads the store too never sees one without the other', async () => {
    const torn: boolean[] = []
    const Screen = () => {
      const S = useStore(s => s.S)
      torn.push(useWorkouts() !== S.workouts)
      return null
    }
    act(() => root.render(<Screen />))
    act(() => useStore.getState().update(s => void s.workouts.push(workout('b'))))
    await settle()
    expect(torn.length).toBeGreaterThan(1)
    expect(torn).not.toContain(true)
  })

  it('an emptied cache is filled from the store in the same render', () => {
    queryClient.clear()
    const Screen = () => <p>{useWorkouts().length + ':' + useMeasurements().length}</p>
    act(() => root.render(<Screen />))
    expect(host.textContent).toBe('1:0')
  })

  it('an edit is saved on the device, with or without a connection', async () => {
    onlineManager.setOnline(false)
    editGymRecords(s => void s.workouts.push(workout('b')))
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['a', 'b'])
    await Promise.resolve() // saved once what runs is through
    const saved = savedCopy() as State
    expect(saved.workouts).toHaveLength(2)
    expect(queryClient.getQueryData<Workout[]>(gymKeys.list('workouts'))).toHaveLength(2)
  })

  it('an edit that throws changes nothing', () => {
    const before = useStore.getState().S
    expect(() =>
      editGymRecords(s => {
        s.workouts = []
        throw new Error('no')
      })
    ).toThrow('no')
    expect(useStore.getState().S).toBe(before)
  })
})
