// @vitest-environment happy-dom
// P4 (1.4.5): controls that repeat down a list say what they act on. A routine used to have a
// "Move up" per exercise and a workout a "Decrease" per set, all with one name for a screen
// reader. The pieces every screen shares are checked here; the screens check their own lists
// (Workout.test.jsx, RoutineEdit.move.test.jsx, Plan.rotation.test.jsx, the weigh-in tests).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nameIn } from '../lib/a11y-name.ts'
import { Stepper, Segmented } from '../components/ui.tsx'
import SwipeRow from '../components/SwipeRow.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })
const names = sel => [...host.querySelectorAll(sel)].map(el => el.getAttribute('aria-label'))

describe('nameIn: the thing first, then the control', () => {
  it('joins the two, and hands back the one it has when the other is missing', () => {
    expect(nameIn('Set 2', 'Reps')).toBe('Set 2: Reps')
    expect(nameIn('Set 2', nameIn('Reps', 'Increase'))).toBe('Set 2: Reps: Increase')
    expect(nameIn('', 'Reps')).toBe('Reps')
    expect(nameIn(null, 'Reps')).toBe('Reps')
    expect(nameIn('Set 2', '')).toBe('Set 2')
    expect(nameIn(undefined, undefined)).toBe('')
  })
})

describe('Stepper', () => {
  it('names its − and + after its label, so three steppers in a sheet are three pairs of names', () => {
    act(() => root.render(<>
      <Stepper label="Sets" value={3} onChange={() => {}} />
      <Stepper label="Reps" value={8} onChange={() => {}} />
      <Stepper label="Weight (kg)" value={60} onChange={() => {}} />
    </>))
    const all = names('button')
    expect(all).toEqual(['Sets: Decrease', 'Sets: Increase', 'Reps: Decrease', 'Reps: Increase', 'Weight (kg): Decrease', 'Weight (kg): Increase'])
    expect(names('input')).toEqual(['Sets', 'Reps', 'Weight (kg)'])
    // the label on screen is the same as ever
    expect([...host.querySelectorAll('.stp-l')].map(l => l.textContent)).toEqual(['Sets', 'Reps', 'Weight (kg)'])
  })
  it('says the row it is in when a list repeats it (`of`)', () => {
    act(() => root.render(<>
      {[1, 2].map(n => <Stepper key={n} label="Rest (s)" of={`Set ${n}`} value={60} onChange={() => {}} />)}
    </>))
    expect(names('button')).toEqual(['Set 1: Rest (s): Decrease', 'Set 1: Rest (s): Increase', 'Set 2: Rest (s): Decrease', 'Set 2: Rest (s): Increase'])
    expect(names('input')).toEqual(['Set 1: Rest (s)', 'Set 2: Rest (s)'])
    expect([...host.querySelectorAll('.stp-l')].map(l => l.textContent)).toEqual(['Rest (s)', 'Rest (s)'])
  })
  it('keeps a plain Decrease and Increase when it has no label at all', () => {
    act(() => root.render(<Stepper value={3} onChange={() => {}} />))
    expect(names('button')).toEqual(['Decrease', 'Increase'])
  })
})

describe('Segmented', () => {
  it('says whose it is when a page has the same choice on several cards (`of`)', () => {
    const options = [{ value: 30, label: '1M' }, { value: 0, label: 'All' }]
    act(() => root.render(<>
      <Segmented of="Body weight" options={options} value={30} onChange={() => {}} />
      <Segmented of="Effort" options={options} value={0} onChange={() => {}} />
      <Segmented options={options} value={0} onChange={() => {}} />
    </>))
    expect(names('button')).toEqual(['Body weight: 1M', 'Body weight: All', 'Effort: 1M', 'Effort: All', null, null])
    expect([...host.querySelectorAll('button')].map(b => b.textContent)).toEqual(['1M', 'All', '1M', 'All', '1M', 'All'])
  })
})

describe('SwipeRow', () => {
  it('gives the two actions the name the list hands it and keeps the words on the pane', () => {
    act(() => root.render(<>
      <SwipeRow onDelete={() => {}} onCopy={() => {}} deleteLabel="Remove" copyLabel="Duplicate" deleteName="Remove Squat" copyName="Squat: Duplicate"><span>Squat</span></SwipeRow>
      <SwipeRow onDelete={() => {}} deleteLabel="Remove" deleteName="Remove Curl"><span>Curl</span></SwipeRow>
      <SwipeRow onDelete={() => {}}><span>Plain</span></SwipeRow>
    </>))
    expect(names('.swpane button')).toEqual(['Squat: Duplicate', 'Remove Squat', 'Remove Curl', null])
    expect([...host.querySelectorAll('.swpane button')].map(b => b.textContent.trim())).toEqual(['Duplicate', 'Remove', 'Remove', 'Delete'])
  })
})
