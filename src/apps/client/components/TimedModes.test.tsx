// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useStore } from '../store/useStore.ts'
import { offeredTimers, switchTimer, TIMED_MODES } from '../lib/circuit.ts'
import { RoutineTypeRow, TimedModes } from './TimedModes.tsx'
import type { State } from '@forklift/core/model'

const IDS = TIMED_MODES.map(m => m.id)
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  useStore.getState().update((s: State) => {
    s.timersOff = null
    s.routines = [
      {
        id: 'a',
        name: 'Couch to 5K',
        ex: [{ id: '0685', sg: 'g', sgCircuit: { mode: 'intervals', program: 'runwalk', level: 2 } }]
      }
    ]
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const render = (el: React.ReactNode) => act(() => root.render(el))
const toggle = (name: string) => host.querySelector<HTMLElement>(`[role="switch"][aria-label="${name}"]`)
const offered = (current?: string) => offeredTimers(useStore.getState().S, current).map(m => m.id)

it('switches a type off and on, and the pickers follow', () => {
  render(<TimedModes />)
  expect(offered()).toEqual(IDS)
  act(() => toggle('EMOM')?.click())
  expect(useStore.getState().S.timersOff).toEqual(['emom'])
  expect(offered()).toEqual(IDS.filter(id => id !== 'emom'))
  expect(offered('emom')).toEqual(IDS)
  act(() => toggle('EMOM')?.click())
  expect(offered()).toEqual(IDS)
})

it('says which routines use a type, telling the run/walk program from plain intervals', () => {
  render(<TimedModes />)
  expect(host.textContent?.match(/Used in Couch to 5K\./g)).toHaveLength(1)
  expect(toggle('Run/walk program')?.closest('.lrow')?.textContent).toContain('Used in Couch to 5K.')
})

it('leaves a type it does not know alone', () => {
  const S: Pick<State, 'timersOff'> = { timersOff: ['from-a-newer-app'] }
  switchTimer(S, 'amrap', false)
  switchTimer(S, 'amrap', false)
  expect(S.timersOff).toEqual(['from-a-newer-app', 'amrap'])
  switchTimer(S, 'amrap', true)
  expect(S.timersOff).toEqual(['from-a-newer-app'])
})

it('hides Routine type when there is nothing to choose, unless the routine is on the clock', () => {
  act(() =>
    useStore.getState().update((s: State) => {
      s.timersOff = [...IDS]
    })
  )
  render(<RoutineTypeRow value="regular" onChange={() => {}} />)
  expect(host.textContent).toBe('')
  render(<RoutineTypeRow value="amrap" onChange={() => {}} />)
  expect(host.textContent).toContain('AMRAP')
})
