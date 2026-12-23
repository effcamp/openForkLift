// @vitest-environment happy-dom
// The daily check-in on Home (components/DailyCheckinCard.tsx): there once a day while it is switched on, saved as it is
// tapped, folded into one line once answered, and put away with its ×.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'

const health = vi.hoisted(() => ({ file: null }))
vi.mock('../lib/use-health-file.ts', () => ({ useHealthFile: () => health.file }))
import DailyCheckinCard from './DailyCheckinCard.tsx'

const TODAY = '2026-11-06'
const S = () => useStore.getState().S
const today = () => S().dayForm[TODAY]
let host, root
const App = () => <DailyCheckinCard S={useStore(s => s.S)} />
function mount(extra = {}) {
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), dailyForm: true, ...extra }, user: null })
  act(() => { root.render(<App />) })
}
/** Home left and opened again. */
function comeBack() {
  act(() => { root.render(null) })
  act(() => { root.render(<App />) })
}
const button = text => [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === text)
const tap = text => act(() => { button(text).click() })
// Row 0 to 3, and the choice: 0 bad, 1 middle, 2 good.
const pip = (row, i) => host.querySelectorAll('.dfc-scale')[row].querySelectorAll('button')[i]
const answer = (row, i) => act(() => { pip(row, i).click() })
const line = () => host.querySelector('.dfc-line')
const spots = () => [...host.querySelectorAll('.dfc-spot')].map(b => b.textContent)

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(TODAY + 'T09:00:00'))
  health.file = null
  useUI.setState({ sheets: [], toasts: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  vi.useRealTimers()
})

describe('the check-in on Home', () => {
  it('is there only while it is switched on', () => {
    for (const off of [{ dailyForm: false }, { dailyForm: undefined }]) {
      mount(off)
      expect(host.textContent).toBe('')
    }
    mount()
    expect(host.querySelectorAll('.dfc-scale')).toHaveLength(4)
    expect(S().dayForm).toEqual({})
  })

  it('saves each answer as it is tapped, and folds once all four are there', () => {
    mount()
    answer(1, 1)
    expect(today()).toEqual({ energy: 3, _ts: expect.any(Number) })
    answer(0, 2)
    answer(2, 2)
    expect(line()).toBeNull()
    answer(3, 0)
    expect(today()).toMatchObject({ sleep: 5, energy: 3, fresh: 5, calm: 1 })
    expect(line().getAttribute('aria-label')).toBe('Daily check-in. Sleep: Great. Energy: OK. Muscles: Fresh. Mind: Stressed')
    expect(document.activeElement).toBe(line())
  })

  it('a day answered in part folds when Home is opened again; opened, an answer can be changed and it stays open', () => {
    mount()
    answer(1, 1)
    comeBack()
    expect(line().textContent).toBe('OK')
    act(() => { line().click() })
    answer(1, 2)
    expect(today()).toMatchObject({ energy: 5 })
    expect(line()).toBeNull()
    tap('Fold the daily check-in')
    expect(line().textContent).toBe('High')
  })

  it('all answered and opened again, a change does not fold it', () => {
    mount({ dayForm: { [TODAY]: { sleep: 3, energy: 3, fresh: 3, calm: 3, _ts: 1 } } })
    act(() => { line().click() })
    answer(3, 2)
    expect(line()).toBeNull()
    expect(today()).toMatchObject({ calm: 5 })
  })

  it('is put away for the day with its ×, with a way back, and is there again tomorrow', () => {
    mount()
    tap('Hide for today')
    expect(host.textContent).toBe('')
    expect(S().dayForm).toEqual({})
    act(() => { useUI.getState().toastAction.run() })
    expect(host.querySelectorAll('.dfc-scale')).toHaveLength(4)
    tap('Hide for today')
    comeBack()
    expect(host.textContent).toBe('')
    vi.setSystemTime(new Date('2026-11-07T09:00:00'))
    comeBack()
    expect(host.querySelectorAll('.dfc-scale')).toHaveLength(4)
  })

  it('is not answered any more once the only answer is taken back, also with the sleep filled in', () => {
    health.file = { readVitals: true, vitals: { days: { [TODAY]: { sleepMin: 444 } } } }
    mount()
    answer(1, 1)
    answer(1, 1)
    expect(today()).toEqual({ _ts: expect.any(Number) })
    expect(button('Hide for today')).toBeTruthy()
  })

  it('opened from its line, a keyboard goes on at the button that folds it, and an answer keeps its place', () => {
    mount({ dayForm: { [TODAY]: { energy: 3, _ts: 1 } } })
    act(() => { line().click() })
    expect(document.activeElement).toBe(button('Fold the daily check-in'))
    act(() => { pip(3, 0).focus() })
    answer(3, 0)
    expect(document.activeElement).toBe(pip(3, 0))
  })

  it('says nothing about a rough day, and offers no lighter session', () => {
    mount()
    for (const row of [0, 1, 2]) answer(row, 0)
    expect(host.textContent).not.toMatch(/rough|easy|easier|lighter/i)
    answer(3, 0)
    expect(host.textContent).toBe('PoorLowSoreStressed')
  })
})

describe('where', () => {
  it('opens under Sore and Meh, not under Fresh, with nothing picked and in the order of a body', () => {
    mount()
    answer(2, 2)
    expect(spots()).toEqual([])
    answer(2, 1)
    expect(spots()).toHaveLength(7)
    expect(host.querySelector('.dfc-spot[aria-pressed="true"]')).toBeNull()
    tap('More places')
    expect(spots()).toEqual(['Shoulders', 'Chest', 'Back', 'Arms', 'Abs', 'Lower back', 'Glutes', 'Quads', 'Hamstrings', 'Calves'])
    expect(document.activeElement.textContent).toBe('Shoulders')
  })

  it('keeps what is picked, takes it back with a second tap, and keeps the buttons where they are', () => {
    mount()
    answer(2, 0)
    const were = spots()
    tap('Quads')
    tap('Chest')
    expect(today()).toMatchObject({ fresh: 1, where: ['chest', 'quads'] })
    tap('Chest')
    expect(today().where).toEqual(['quads'])
    expect(spots()).toEqual(were)
  })

  it('does not fold away before it could be answered, and shows a place from More when it is opened again', () => {
    mount({ dayForm: { [TODAY]: { sleep: 3, energy: 3, calm: 3, _ts: 1 } } })
    act(() => { line().click() })
    answer(2, 0)
    expect(line()).toBeNull()
    tap('More places')
    tap('Calves')
    comeBack()
    expect(line().getAttribute('aria-label')).toContain('Muscles: Sore (Calves)')
    act(() => { line().click() })
    expect(spots()).toContain('Calves')
    expect(spots()).toHaveLength(8)
  })
})

describe('sleep from Health Connect', () => {
  const slept = min => { health.file = { readVitals: true, vitals: { days: { [TODAY]: { sleepMin: min } } } } }
  it('is filled in lighter, is no answer by itself, and goes along with the first one', () => {
    slept(444)
    mount()
    expect(pip(0, 2).className).toBe('dfc-pip suggested')
    expect(host.textContent).toContain('7 h 24 min last night, from Health Connect')
    expect(S().dayForm).toEqual({})
    answer(1, 1)
    expect(today()).toMatchObject({ sleep: 5, energy: 3, sleepHours: 7.4, sleepTapped: false })
    expect(pip(0, 2).className).toBe('dfc-pip suggested')
    answer(0, 2)
    expect(pip(0, 2).className).toBe('dfc-pip on')
    expect(today()).toMatchObject({ sleep: 5, sleepTapped: true })
  })
  it('the line has what the open card has when the watch sends the rest of the night later', () => {
    slept(444)
    mount({ dayForm: { [TODAY]: { sleep: 1, sleepHours: 3, sleepTapped: false, energy: 3, _ts: 1 } } })
    expect(line().textContent).toBe('GreatOK')
  })
  it('is not read when the vitals are switched off', () => {
    slept(444)
    health.file.readVitals = false
    mount()
    expect(host.querySelector('[aria-checked="true"]')).toBeNull()
  })
})
