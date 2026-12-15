// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ sheets: [] }))
vi.mock('../store/useUI.ts', () => {
  const snap = () => ({ openSheet: render => { mocks.sheets.push(render); return { close: vi.fn() } } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})

import { durationSheet } from './DurationPicker.tsx'
import { CAP_TIMES, REST_PAUSE_TIMES, SIDE_TIMES } from '../lib/duration.ts'

let host, root
beforeEach(() => {
  mocks.sheets = []
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  void act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const open = opts => {
  const onDone = vi.fn(), close = vi.fn()
  durationSheet({ title: 'Rest', value: 90, onDone, ...opts })
  void act(() => root.render(mocks.sheets.at(-1)(close)))
  return { onDone, close }
}
const read = () => host.querySelector('.dp-read')
const button = name => [...host.querySelectorAll('button')].find(b => b.textContent === name)
const tap = name => { void act(() => button(name).click()) }
const step = name => { void act(() => host.querySelector(`button[aria-label^="${name}"]`).click()) }
const chips = () => [...host.querySelectorAll('.dp-times .chip')].map(b => b.textContent)
const key = k => act(() => { read().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })) })
const type = text => { act(() => {
  const el = host.querySelector('.dp-type')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}) }

describe('durationSheet', () => {
  it('offers the usual rests and saves one with a single tap', () => {
    const { onDone, close } = open({ off: 'Off' })
    expect(chips()).toEqual(['Off', '1:00', '1:30', '2:00', '2:30', '3:00', '4:00', '5:00', 'Custom…'])
    expect(button('1:30').getAttribute('aria-pressed')).toBe('true')
    tap('3:00')
    expect(close).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith(180, true)
  })

  it('turns it off with one tap, where 0 has a name', () => {
    const { onDone } = open({ off: 'No timer' })
    tap('No timer')
    expect(onDone).toHaveBeenCalledWith(0, true)
  })

  it('moves one step per tap, saved with Done', () => {
    const { onDone, close } = open({ off: 'Off' })
    step('Increase')
    expect(read().textContent).toBe('1:45')
    step('Decrease'); step('Decrease')
    expect(read().textContent).toBe('1:15')
    expect(onDone).not.toHaveBeenCalled()
    tap('Done')
    expect(close).toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledWith(75, true)
  })

  it('keeps stepping while a button is held', () => {
    vi.useFakeTimers()
    open()
    const plus = host.querySelector('button[aria-label^="Increase"]')
    act(() => { plus.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    act(() => { vi.advanceTimersByTime(400) })
    for (let i = 0; i < 4; i++) act(() => { vi.advanceTimersByTime(80) })
    act(() => { plus.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })) })
    expect(read().textContent).toBe('2:30')
  })

  it('says when nobody touched it, so a running rest is left alone', () => {
    const { onDone } = open({ value: 77 })
    tap('Done')
    expect(onDone).toHaveBeenCalledWith(77, false)
  })

  it('leaves a running rest alone after a time typed and cleared again', () => {
    const { onDone } = open({ value: 60 })
    tap('Custom…')
    type('2')
    type('')
    tap('Done')
    expect(onDone).toHaveBeenCalledWith(60, false)
  })

  it('takes a typed time under Custom…, shown as it is typed', () => {
    const { onDone } = open()
    expect(host.querySelector('.dp-type')).toBeNull()
    tap('Custom…')
    const field = host.querySelector('.dp-type')
    expect(document.activeElement).toBe(field)
    expect(field.inputMode).toBe('numeric')
    expect(field.placeholder).toBe('Type 130 for 1:30')
    type('3')
    expect(read().textContent).toBe('3:00')
    type('215')
    expect(read().textContent).toBe('2:15')
    type('')
    expect(read().textContent).toBe('1:30')
    type('9999')
    expect(read().textContent).toBe('15:00')
    type('215')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    act(() => { field.dispatchEvent(enter) })
    expect(enter.defaultPrevented).toBe(true)   // or it would open the sheet again from its row
    expect(onDone).toHaveBeenCalledWith(135, true)
  })

  it('empties the field when a step moves on from what it says', () => {
    open()
    tap('Custom…')
    type('215')
    step('Increase')
    expect(read().textContent).toBe('2:30')
    expect(host.querySelector('.dp-type').value).toBe('')
  })

  it('has its own times per use, kept within the range', () => {
    const { onDone } = open({ value: 5, times: REST_PAUSE_TIMES, min: 5, max: 300 })
    expect(chips()).toEqual(['10s', '15s', '20s', '30s', 'Custom…'])
    step('Decrease')
    expect(read().textContent).toBe('5s')
    step('Increase')
    expect(read().textContent).toBe('10s')
    tap('Done')
    expect(onDone).toHaveBeenCalledWith(10, true)

    open({ value: 0, times: SIDE_TIMES, off: 'No timer' })
    expect(chips()).toEqual(['No timer', '5s', '10s', '15s', 'Custom…'])
    open({ value: 600, times: CAP_TIMES, min: 60, max: 3600 })
    expect(chips()).toEqual(['5:00', '8:00', '10:00', '12:00', '15:00', '20:00', 'Custom…'])
  })

  it('is a spinbutton for the keyboard and a screen reader, saying the whole time', () => {
    open({ value: 105, off: 'Off' })
    const el = read()
    expect(el.getAttribute('role')).toBe('spinbutton')
    expect(el.tabIndex).toBe(0)
    expect(el.getAttribute('aria-label')).toBe('Rest')
    expect(el.getAttribute('aria-valuenow')).toBe('105')
    expect(el.getAttribute('aria-valuemax')).toBe('900')
    expect(el.getAttribute('aria-valuetext')).toBe('1 minute 45 seconds')
    key('ArrowUp')
    expect(el.textContent).toBe('2:00')
    key('PageUp')
    expect(el.textContent).toBe('3:00')
    key('ArrowDown')
    expect(el.textContent).toBe('2:45')
    key('End')
    expect(el.textContent).toBe('15:00')
    key('Home')
    expect(el.getAttribute('aria-valuetext')).toBe('Off')
    expect(button('1:30').getAttribute('aria-label')).toBe('1 minute 30 seconds')
  })
})
