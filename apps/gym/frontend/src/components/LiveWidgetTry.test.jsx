// @vitest-environment happy-dom
// Settings > Workout > Live widget on a phone: the status card (the master switch, what stands in
// the way, "Try it" as a row) and the help sheet. "Try it" shows the real notification with the
// moment previewed, marked a preview, never over a running workout, gone by itself after two minutes.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, calls: [], status: { supported: true, allowed: true }, statusP: null, asked: 0, shown: true, sheets: [], opened: 0, perm: 'denied', permAsked: 0 }
  state.snapshot = () => ({ S: state.S, ready: true, update: mut => { const next = structuredClone(state.S); mut(next); state.S = next } })
  state.plugin = {
    status: async () => { state.asked++; return state.statusP ? state.statusP : state.status },
    update: async x => { state.calls.push(['update', x]); return { shown: state.shown } },
    end: async () => { state.calls.push(['end']) },
    drain: async () => ({ events: [] }),
    ack: async () => {},
    addListener: async () => ({ remove () {} }),
  }
  return state
})
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => (selector ? selector(mocks.snapshot()) : mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore }
})
vi.mock('../store/useUI.ts', () => {
  const state_sheets = fn => mocks.sheets.push(fn)
  const snap = () => ({ timer: null, toast: () => {}, openSheet: fn => state_sheets(fn) })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../lib/mobile.ts', () => ({ MOBILE: true, nativePlatform: async () => 'android' }))
vi.mock('../lib/app-settings.ts', () => ({ openAppSettings: async () => { mocks.opened++; return true } }))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: { requestPermissions: async () => { mocks.permAsked++; if (mocks.perm === 'granted') mocks.status = { ...mocks.status, allowed: true }; return { display: mocks.perm } } } }))
vi.mock('@capacitor/core', () => ({ registerPlugin: () => mocks.plugin }))

const { default: LiveWidgetSettings } = await import('./LiveWidgetSettings.tsx')
const LA = await import('../lib/live-activity.ts')

let host, root
const render = async el => { await act(async () => { root.render(el) }) }
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
const click = async el => { await act(async () => { el.click() }) }

const titles = (el = host) => [...el.querySelectorAll('.lrow .lrow-t')].map(x => x.textContent)
const rowOf = (title, el = host) => [...el.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const master = () => rowOf('Live widget')?.querySelector('[role="switch"]')

beforeEach(() => {
  localStorage.clear()
  Object.assign(mocks, { statusP: null, asked: 0, shown: true, sheets: [], opened: 0, perm: 'denied', permAsked: 0 })
  mocks.S = { unit: 'kg', restSec: 90, effort: 'rir', lang: 'en', workouts: [], routines: [], exWeights: {} }
  mocks.calls = []
  mocks.status = { supported: true, allowed: true }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); LA._resetLiveActivity(); vi.useRealTimers(); localStorage.clear() })

describe('the status card', () => {
  it('healthy: the master switch, on, and the test row; no warning, no footer, no lede', async () => {
    await render(<LiveWidgetSettings />)
    await settle()
    const card = host.querySelector('.gl-status')
    expect(titles(card)).toEqual(['Live widget', 'Try it on this phone'])
    expect(master().getAttribute('aria-checked')).toBe('true')
    expect(card.querySelector('.sect-f')).toBeNull()
    expect(host.querySelector('.gl-lede')).toBeNull()
    // The card comes first on the page.
    expect(host.querySelector('.gl-settings').firstElementChild).toBe(card)
  })
  it('before the phone answered: both rows are there already and inert, so nothing jumps', async () => {
    let answer
    mocks.statusP = new Promise(r => { answer = r })
    await render(<LiveWidgetSettings />)
    expect(titles(host.querySelector('.gl-status'))).toEqual(['Live widget', 'Try it on this phone'])
    expect(master().disabled).toBe(true)
    expect(host.querySelector('.gl-try').tagName).toBe('DIV')
    await act(async () => { answer({ supported: true, allowed: true }) })
    await settle()
    expect(master().disabled).toBe(false)
    expect(host.querySelector('.gl-try').tagName).toBe('BUTTON')
  })
  it('asks again when the app comes back from the system’s settings', async () => {
    mocks.status = { supported: true, allowed: false }
    await render(<LiveWidgetSettings />)
    await settle()
    expect(host.querySelector('.gl-warn')).toBeTruthy()
    mocks.status = { supported: true, allowed: true }
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await settle()
    expect(host.querySelector('.gl-warn')).toBeNull()
    expect(host.querySelector('.gl-try')).toBeTruthy()
  })
  it('without the notification permission: asks Android first, and opens the settings only on a no', async () => {
    mocks.status = { supported: true, allowed: false }
    await render(<LiveWidgetSettings />)
    await settle()
    expect(host.querySelector('.gl-try')).toBeNull()
    const warn = () => host.querySelector('.gl-warn')
    expect(warn().querySelector('.lrow-t').textContent).toBe('Notifications are off for ForkLift, so Android has nowhere to show this.')
    await click(warn())
    await settle()
    expect(mocks.permAsked).toBe(1)
    expect(mocks.opened).toBe(1)
    expect(warn()).toBeTruthy()
    // Allowed in Android's own question: no trip to the settings, and the row goes.
    mocks.perm = 'granted'
    await click(warn())
    await settle()
    expect(mocks.permAsked).toBe(2)
    expect(mocks.opened).toBe(1)
    expect(warn()).toBeNull()
    expect(host.querySelector('.gl-try')).toBeTruthy()
  })
})

describe('off on this phone', () => {
  it('the master switch is a fact about this phone: localStorage, never S', async () => {
    await render(<LiveWidgetSettings />)
    await settle()
    const before = JSON.stringify(mocks.S)
    await click(master())
    expect(localStorage.getItem('gym_live_off')).toBe('1')
    expect(JSON.stringify(mocks.S)).toBe(before)
    expect(master().getAttribute('aria-checked')).toBe('false')
    // The card keeps the switch only; the stage steps back behind the word.
    expect(titles(host.querySelector('.gl-status'))).toEqual(['Live widget'])
    expect(host.querySelector('.gl-status .sect-f').textContent).toMatch(/^Off on this phone\./)
    expect(host.querySelector('.gl-stage').classList.contains('off')).toBe(true)
    expect(host.querySelector('.gl-off').textContent).toBe('Off')
    expect(host.querySelector('.gl-stage').getAttribute('aria-label')).toMatch(/Off\.$/)
    await click(master())
    expect(localStorage.getItem('gym_live_off')).toBeNull()
    expect(host.querySelector('.gl-stage').classList.contains('off')).toBe(false)
    expect(host.querySelector('.gl-try')).toBeTruthy()
  })
  it('remembers it on the next visit, and ends a test that was running', async () => {
    await render(<LiveWidgetSettings />)
    await settle()
    await click(host.querySelector('.gl-try'))
    await settle()
    mocks.calls = []
    await click(master())
    await settle()
    expect(mocks.calls).toEqual([['end']])
    await act(async () => root.unmount())
    root = createRoot(host)
    await render(<LiveWidgetSettings />)
    await settle()
    expect(master().getAttribute('aria-checked')).toBe('false')
    expect(host.querySelector('.gl-try')).toBeNull()
  })
  it('says that the rest timer keeps its own notification', async () => {
    localStorage.setItem('gym_live_off', '1')
    await render(<LiveWidgetSettings />)
    await settle()
    expect(host.querySelector('.gl-status .sect-f').textContent).toBe('Off on this phone. Your choices below still apply to your other devices and the Home Screen widget. The rest timer keeps its own notification.')
  })
  it('the switches below still write, and “Back to the defaults” never turns the widget back on', async () => {
    localStorage.setItem('gym_live_off', '1')
    await render(<LiveWidgetSettings />)
    await settle()
    await click(rowOf('Pause').querySelector('[role="switch"]'))
    expect(mocks.S.liveWidget.buttons.pause).toBe(true)
    await render(<LiveWidgetSettings />)
    await click(rowOf('Back to the defaults'))
    expect(localStorage.getItem('gym_live_off')).toBe('1')
  })
})

describe('Try it', () => {
  const row = () => host.querySelector('.gl-try')
  const title = () => row().querySelector('.lrow-t').textContent
  const hint = () => host.querySelector('.gl-try-hint').textContent
  it('is a row: shows the sample as a preview activity, with the hint, and Stop ends it', async () => {
    await render(<LiveWidgetSettings />)
    await settle()
    expect(row().classList.contains('lrow')).toBe(true)
    expect(title()).toBe('Try it on this phone')
    expect(hint()).toBe('Pull down from the top to see it with your notifications.')
    await click(row())
    await settle()
    const up = mocks.calls.find(c => c[0] === 'update')
    expect(up).toBeTruthy()
    const attrs = JSON.parse(up[1].attributes)
    expect(attrs.pv).toBe(true)
    expect(attrs.wid).toMatch(/^preview-/)
    expect(JSON.parse(up[1].state).cur.exName).toBe('Barbell Bench Press')
    expect(title()).toBe('Stop')
    expect(hint()).toBe('Pull down from the top to see it with your notifications. Ends by itself after 2 minutes.')
    await click(row())
    await settle()
    expect(mocks.calls.at(-1)).toEqual(['end'])
    expect(title()).toBe('Try it on this phone')
  })
  it('follows the moment picked while it runs', async () => {
    await render(<LiveWidgetSettings />)
    await settle()
    await click(row())
    await settle()
    await click([...host.querySelectorAll('.gl-moments button')].find(b => b.textContent === 'Resting'))
    await settle()
    const last = mocks.calls.filter(c => c[0] === 'update').at(-1)
    expect(JSON.parse(last[1].state).restEndsAt).toBeGreaterThan(Date.now())
  })
  it('never over a running workout: the same title, not tappable, with the reason', async () => {
    mocks.S.active = { id: 'w1', start: Date.now(), cur: 0, entries: [{ id: '0025', sets: [{ w: 80, r: 8 }] }] }
    await render(<LiveWidgetSettings />)
    await settle()
    expect(row().tagName).toBe('DIV')
    expect(title()).toBe('Try it on this phone')
    expect(hint()).toMatch(/Not while a workout is running/)
    expect(await LA.tryLive({ attributes: {}, state: {} }, mocks.S)).toBe(false)
  })
  it('the phone answers that it showed nothing: back to idle, says so, and asks the phone again', async () => {
    mocks.shown = false
    await render(<LiveWidgetSettings />)
    await settle()
    const asked = mocks.asked
    await click(row())
    await settle()
    expect(title()).toBe('Try it on this phone')
    expect(hint()).toBe('Your phone did not show it. “Not showing up?” at the bottom has the usual reasons.')
    expect(mocks.asked).toBeGreaterThan(asked)
    expect(LA.tryingLive()).toBe(false)
    // A second go that works clears the line.
    mocks.shown = true
    await click(row())
    await settle()
    expect(title()).toBe('Stop')
  })
  it('ends by itself after two minutes, and on leaving the page', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await render(<LiveWidgetSettings />)
    await settle()
    await click(row())
    await settle()
    await act(async () => { vi.advanceTimersByTime(LA.TRY_SECONDS * 1000 + 10) })
    await settle()
    expect(mocks.calls.some(c => c[0] === 'end')).toBe(true)
    mocks.calls = []
    await click(row())
    await settle()
    await act(async () => root.unmount())
    await settle()
    expect(mocks.calls.at(-1)).toEqual(['end'])
    root = createRoot(host)
  })
  it('a workout that started meanwhile keeps its card: ending the preview leaves it alone', async () => {
    LA._setLivePluginForTest(mocks.plugin, mocks.snapshot)
    expect(await LA.tryLive(SMlive(), mocks.S)).toBe(true)
    mocks.S = { ...mocks.S, active: { id: 'w2', entries: [] } }
    mocks.calls = []
    await LA.endTryLive(() => mocks.S)
    expect(mocks.calls).toEqual([])
  })
})

describe('what a phone leaves out', () => {
  it('Android: no +15 s row (the rest card always has it), and its own words on three rows', async () => {
    await render(<LiveWidgetSettings />)
    await settle()
    expect(titles()).not.toContain('+15 s on rests')
    const sub = t => rowOf(t).querySelector('.lrow-s').textContent
    expect(sub('Weight and reps')).toBe('Less weight and More weight in the notification. They take both free places, so the other buttons step aside.')
    expect(sub('Record hints')).toBe('“2 more reps for a record”, on the Home Screen widget.')
    expect(sub('Time since start')).toBe('A running clock in the corner while a set is up.')
    expect(host.querySelector('.sect:last-child .sect-f').textContent).toMatch(/Live Update/)
    expect([...host.querySelectorAll('.sect-f')].map(x => x.textContent)).toContain('Adds a progress bar and up to four extras.')
  })
})

describe('Not showing up?', () => {
  let box, boxRoot
  const openHelp = async () => {
    await click(rowOf('Not showing up?'))
    expect(mocks.sheets).toHaveLength(1)
    box = document.createElement('div')
    document.body.appendChild(box)
    boxRoot = createRoot(box)
    const closed = vi.fn()
    await act(async () => { boxRoot.render(mocks.sheets[0](closed)) })
    await settle()
    return closed
  }
  afterEach(async () => { if (boxRoot) await act(async () => boxRoot.unmount()); box?.remove(); box = boxRoot = null })

  it('the notification permission with its answer, and the Android note under it', async () => {
    mocks.status = { supported: true, allowed: false }
    await render(<LiveWidgetSettings />)
    await settle()
    const closed = await openHelp()
    expect(box.querySelector('h3').textContent).toBe('Not showing up?')
    expect(titles(box)).toEqual(['Allow notifications'])
    const r = rowOf('Allow notifications', box)
    expect(r.querySelector('.lrow-v').textContent).toBe('Off')
    expect(r.querySelector('.lrow-s').textContent).toBe('Android Settings, Apps, ForkLift, Notifications.')
    expect(box.querySelector('.sect-f').textContent).toMatch(/Live Update/)
    await click(r)
    expect(mocks.opened).toBe(1)
    await click([...box.querySelectorAll('.btn')].find(b => b.textContent === 'Done'))
    expect(closed).toHaveBeenCalled()
  })
})

const SM = await import('../lib/live-samples.ts')
function SMlive () { return SM.sampleLive(mocks.S, 'strength', { now: Date.now() }) }
