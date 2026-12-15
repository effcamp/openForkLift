// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DEF, useStore } from './useStore.ts'
import { editGymRecords, gymCollections, useWorkouts } from './gym-records.db.ts'
import type { State, Workout } from '../types/model.ts'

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
afterEach(() => act(() => root.unmount()))
const settle = () => act(() => new Promise<void>(r => setTimeout(r, 0)))

it('the first render has the records, and every change follows', async () => {
  const seen: string[] = []
  const Screen = () => {
    const list = useWorkouts()
    seen.push(list.map(w => w.id).join())
    return <p>{list.length}</p>
  }
  act(() => root.render(<Screen />))
  expect(seen[0]).toBe('a')
  act(() => useStore.setState({ S: withWorkouts('a', 'b', 'c') }))
  await settle()
  expect(host.textContent).toBe('3')
})

it('a screen that reads the store too never sees one without the other', async () => {
  const torn: boolean[] = []
  const Screen = () => {
    const S = useStore(s => s.S)
    torn.push(JSON.stringify(useWorkouts()) !== JSON.stringify(S.workouts))
    return null
  }
  act(() => root.render(<Screen />))
  act(() => useStore.getState().update(s => void s.workouts.push(workout('b'))))
  await settle()
  expect(torn.length).toBeGreaterThan(1)
  expect(torn).not.toContain(true)
})

it('an edit writes only the record it changed, and the rows carry nothing of DB’s own', () => {
  useStore.setState({ S: withWorkouts('a', 'b') })
  const changed: string[] = []
  const sub = gymCollections.workouts.subscribeChanges(cs => changed.push(...cs.map(c => String(c.key))))
  editGymRecords(s => void (s.workouts[1]!.note = 'x'))
  sub.unsubscribe()
  expect(changed).toEqual(['b'])
  expect(Object.keys(gymCollections.workouts.get('b')!.item)).toEqual(Object.keys(useStore.getState().S.workouts[1]!))
})
