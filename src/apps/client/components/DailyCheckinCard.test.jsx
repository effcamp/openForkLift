// @vitest-environment happy-dom
// The daily check-in on Home (components/DailyCheckinCard.tsx): there once a day while it is switched on, saved as it is
// tapped, folded into one line by All good, and put away with its ×.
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
const on = () => [...host.querySelectorAll('.dfc-pick[aria-pressed="true"]')].map(b => b.textContent)
const isOpen = () => !!button('All good')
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
    expect([...host.querySelectorAll('.dfc-pick')].map(b => b.textContent)).toEqual(['All good', 'Tired', 'Sore', 'Stressed or headache', 'Slept badly', 'Slept well'])
    expect(on()).toEqual([])
    expect(S().dayForm).toEqual({})
  })

  it('All good saves that nothing is wrong, says nothing of the sleep, and folds at once', () => {
    mount()
    tap('All good')
    expect(today()).toEqual({ energy: 5, fresh: 5, calm: 5, freshAt: expect.any(Number), _ts: expect.any(Number) })
    expect(line().getAttribute('aria-label')).toBe('Daily check-in. All good')
    expect(document.activeElement).toBe(line())
  })

  it('what is wrong is marked, more than one thing too, and stays open until Home is opened again', () => {
    mount()
    tap('Tired')
    tap('Stressed or headache')
    expect(on()).toEqual(['Tired', 'Stressed or headache'])
    expect(today()).toMatchObject({ energy: 1, fresh: 5, calm: 1 })
    comeBack()
    expect(line().textContent).toBe('TiredStressed or headache')
  })

  it('can be changed all day: opened again it stays open, until All good', () => {
    mount({ dayForm: { [TODAY]: { energy: 1, fresh: 5, calm: 5, _ts: 1 } } })
    act(() => { line().click() })
    tap('Stressed or headache')
    tap('Tired')
    expect(isOpen()).toBe(true)
    expect(today()).toMatchObject({ energy: 5, calm: 1 })
    tap('Fold the daily check-in')
    expect(line().textContent).toBe('Stressed or headache')
    act(() => { line().click() })
    tap('All good')
    expect(line().textContent).toBe('All good')
    // Opened again, a second tap takes it back.
    act(() => { line().click() })
    expect(on()).toEqual(['All good'])
    tap('All good')
    expect(today()).toEqual({ _ts: expect.any(Number) })
    expect(isOpen()).toBe(true)
  })

  it('is put away for the day with its ×, with a way back, and is there again tomorrow', () => {
    mount()
    tap('Hide for today')
    expect(host.textContent).toBe('')
    expect(S().dayForm).toEqual({})
    act(() => { useUI.getState().toastAction.run() })
    expect(isOpen()).toBe(true)
    tap('Hide for today')
    comeBack()
    expect(host.textContent).toBe('')
    vi.setSystemTime(new Date('2026-11-07T09:00:00'))
    comeBack()
    expect(isOpen()).toBe(true)
    // The day before had no answer, and nothing says so.
    expect(S().dayForm).toEqual({})
  })

  it('is not answered any more once the only answer is taken back, also with the hours slept there', () => {
    health.file = { readVitals: true, vitals: { days: { [TODAY]: { sleepMin: 444 } } } }
    mount()
    tap('Tired')
    tap('Tired')
    expect(today()).toEqual({ _ts: expect.any(Number) })
    expect(button('Hide for today')).toBeTruthy()
  })

  it('opened from its line, a keyboard goes on at the button that folds it, and an answer keeps its place', () => {
    mount({ dayForm: { [TODAY]: { energy: 1, fresh: 5, calm: 5, _ts: 1 } } })
    act(() => { line().click() })
    expect(document.activeElement).toBe(button('Fold the daily check-in'))
    act(() => { button('Sore').focus() })
    tap('Sore')
    expect(document.activeElement).toBe(button('Sore'))
  })

  it('says nothing about a rough day, and offers no lighter session', () => {
    mount()
    for (const wrong of ['Tired', 'Sore', 'Stressed or headache', 'Slept badly']) tap(wrong)
    expect(host.textContent).not.toMatch(/rough|easy|easier|lighter/i)
    comeBack()
    expect(host.textContent).toBe('TiredSoreStressed or headacheSlept badly')
  })

  it('reads the answers of an app from before, the middle ones too', () => {
    mount({ dayForm: { [TODAY]: { sleep: 3, energy: 3, fresh: 2, where: ['quads'], calm: 5, _ts: 1 } } })
    expect(line().getAttribute('aria-label')).toBe('Daily check-in. Energy OK. Sore (Quads). Slept OK')
    act(() => { line().click() })
    expect(on()).toEqual(['Sore'])
    comeBack()
    mount({ dayForm: { [TODAY]: { sleep: 5, sleepTapped: false, sleepHours: 7.4, energy: 5, _ts: 1 } } })
    // Three were left out, so nobody said All good.
    expect(line().textContent).toBe('Energy high')
  })
})

describe('where', () => {
  it('opens under Sore only, with nothing picked and in the order of a body', () => {
    mount()
    tap('Tired')
    expect(spots()).toEqual([])
    tap('Sore')
    expect(spots()).toHaveLength(7)
    expect(host.querySelector('.dfc-spot[aria-pressed="true"]')).toBeNull()
    tap('More places')
    expect(spots()).toEqual(['Shoulders', 'Chest', 'Back', 'Arms', 'Abs', 'Lower back', 'Glutes', 'Quads', 'Hamstrings', 'Calves'])
    expect(document.activeElement.textContent).toBe('Shoulders')
    tap('Sore')
    expect(spots()).toEqual([])
  })

  it('keeps what is picked, takes it back with a second tap, and keeps the buttons where they are', () => {
    mount()
    tap('Sore')
    const were = spots()
    tap('Quads')
    tap('Chest')
    expect(today()).toMatchObject({ fresh: 1, where: ['chest', 'quads'] })
    tap('Chest')
    expect(today().where).toEqual(['quads'])
    expect(spots()).toEqual(were)
  })

  it('is read out on the line, and a place from More is there when it is opened again', () => {
    mount()
    tap('Sore')
    tap('More places')
    tap('Calves')
    comeBack()
    expect(line().getAttribute('aria-label')).toBe('Daily check-in. Sore (Calves)')
    act(() => { line().click() })
    expect(spots()).toContain('Calves')
    expect(spots()).toHaveLength(8)
  })
})

describe('sleep', () => {
  const slept = min => { health.file = { readVitals: true, vitals: { days: { [TODAY]: { sleepMin: min } } } } }
  const sleep = () => host.querySelector('.dfc-sleep').textContent
  it('needs no answer: the hours are shown, are no check-in by themselves, and go along with one', () => {
    slept(425)
    mount()
    expect(sleep()).toBe('Sleep7 h 5 minSlept badlySlept well')
    expect(S().dayForm).toEqual({})
    tap('All good')
    expect(today()).toMatchObject({ energy: 5, sleepHours: 7.1 })
    expect(today()).not.toHaveProperty('sleep')
  })
  it('without hours it can be said too', () => {
    mount()
    expect(sleep()).toBe('SleepSlept badlySlept well')
    tap('Slept badly')
    expect(today()).toEqual({ sleep: 1, sleepTapped: true, _ts: expect.any(Number) })
  })
  it('what is said wins over the hours both ways, also when they arrive later, and All good leaves it', () => {
    mount()
    tap('Slept badly')
    slept(480)
    comeBack()
    expect(line().textContent).toBe('Slept badly')
    act(() => { line().click() })
    expect(sleep()).toContain('8 h')
    expect(on()).toEqual(['Slept badly'])
    tap('Slept well')
    expect(on()).toEqual(['Slept well'])
    expect(today()).toMatchObject({ sleep: 5, sleepHours: 8 })
    tap('All good')
    expect(line().textContent).toBe('All goodSlept well')
    act(() => { line().click() })
    tap('Slept well')
    expect(today()).toMatchObject({ energy: 5, sleepHours: 8 })
    expect(today()).not.toHaveProperty('sleep')
  })
  it('on another device, the hours kept with the day are shown', () => {
    mount({ dayForm: { [TODAY]: { sleep: 1, sleepTapped: true, _ts: 1 } }, nightHours: { [TODAY]: 7.5 } })
    act(() => { line().click() })
    expect(sleep()).toContain('7 h 30 min')
  })
  it('is not read when the vitals are switched off', () => {
    slept(444)
    health.file.readVitals = false
    mount()
    expect(sleep()).toBe('SleepSlept badlySlept well')
  })
})
