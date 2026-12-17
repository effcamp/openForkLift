// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useStore } from '../store/useStore.ts'
import { ProgressionRules, ruleOptions } from './ProgressionRules.tsx'
import type { State } from '@forklift/core/model'

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  useStore.getState().update((s: State) => {
    s.rulesOff = null
    s.routines = [
      { id: 'a', name: 'Bench A', prog: 'undulating', ex: [{ id: '0025', mode: 'reps', sets: 3, reps: 5 }] }
    ]
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<ProgressionRules />))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const toggle = (name: string) => host.querySelector<HTMLElement>(`[role="switch"][aria-label="${name}"]`)
const labels = (current?: string) => ruleOptions(useStore.getState().S, current).map(o => o.label)

it('switches a rule off and on, and the pickers follow', () => {
  expect(labels()).toContain('Skill ladder')
  act(() => toggle('Skill ladder')?.click())
  expect(useStore.getState().S.rulesOff).toEqual(['ladder'])
  expect(labels()).not.toContain('Skill ladder')
  expect(labels('ladder')).toContain('Skill ladder')
  act(() => toggle('Skill ladder')?.click())
  expect(labels()).toContain('Skill ladder')
})

it('says which routines use a rule, and has no switch for no progression', () => {
  expect(host.textContent).toContain('Used in Bench A.')
  expect(toggle('No automatic progression')).toBeNull()
})
