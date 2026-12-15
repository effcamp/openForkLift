// @vitest-environment happy-dom
// Hiding exercises (#226) on the Exercises screen and in the exercise's sheet: one at a time with
// Undo, a filtered list at once (skipping favourites and used ones), found again under Hidden.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { exerciseDetailSheet, exercisePicker } from '../sheets.tsx'
import Library from '../views/Library.tsx'
import { CATALOGUE, EXIDX } from '@forklift/core/exercises'
import { hiddenIds } from '@forklift/core/exercise-hiding'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const mounted = []
function mount(node) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(node))
  return host
}
const renderTopSheet = () => {
  const sheet = useUI.getState().sheets.at(-1)
  return mount(sheet.render(() => act(() => useUI.getState().closeSheet(sheet.id))))
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(text))
const click = el => void act(() => el.click())
const S = () => useStore.getState().S
const YOGA = CATALOGUE.filter(e => e.cat === 'yoga')
const BENCH = '0025'
const library = () => mount(<MemoryRouter><Library /></MemoryRouter>)
const names = host => [...host.querySelectorAll('.list .item-open .tt')].map(n => n.textContent)

beforeEach(() => {
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null })
  useStore.setState({ S: structuredClone(DEF), user: null })
  document.body.innerHTML = ''
})
afterEach(() => {
  act(() => {
    mounted.splice(0).forEach(root => root.unmount())
  })
})

describe('hiding exercises', () => {
  it('one exercise from its sheet, with Undo, and back with Unhide', () => {
    exerciseDetailSheet(EXIDX[BENCH])
    const sheet = renderTopSheet()
    click(button(sheet, 'Hide exercise'))
    expect(hiddenIds(S()).has(BENCH)).toBe(true)
    expect(sheet.textContent).toContain('Hidden from your exercise lists and pickers.')
    expect(useUI.getState().toastAction?.label).toBe('Undo')
    act(() => useUI.getState().toastAction.run())
    expect(hiddenIds(S()).has(BENCH)).toBe(false)
    click(button(sheet, 'Hide exercise'))
    click(button(sheet, 'Unhide'))
    expect(hiddenIds(S()).size).toBe(0)
  })

  it('a filtered list at once as one rule, keeping favourites, then found and brought back under Hidden', () => {
    const fav = YOGA[0]
    act(() => useStore.getState().update(s => { s.favEx = [fav.id] }))
    const host = library()
    // Filters: Yoga, then Hide these N.
    click(host.querySelector('.lib-fbtn'))
    let filters = renderTopSheet()
    click([...filters.querySelectorAll('.chip')].find(b => b.textContent === 'yoga'))
    expect(button(filters, 'Hide these').textContent).toBe(`Hide these ${YOGA.length} exercises`)
    click(button(filters, 'Hide these'))
    const confirm = renderTopSheet()
    expect(confirm.textContent).toContain(`Hide ${YOGA.length - 1} exercises?`)
    expect(confirm.textContent).toContain('1 favourite or used one stays.')
    click(button(confirm, 'Hide'))
    // One rule and one exception, not a record per exercise.
    expect(Object.keys(S().exHideRules)).toEqual(['cat=yoga'])
    expect(Object.keys(S().exHidden)).toEqual([fav.id])
    expect(hiddenIds(S()).size).toBe(YOGA.length - 1)
    // The list keeps only the favourite under Yoga; the header counts what is hidden.
    expect(names(host)).toEqual([fav.n])
    expect(host.querySelector('.lib-count').textContent).toContain(`${YOGA.length - 1} hidden`)

    // Hidden view: the rule as a chip, Unhide all.
    click(host.querySelector('.lib-fbtn'))
    filters = renderTopSheet()
    click(button(filters, 'Hidden ('))
    expect(host.querySelector('.lib-rules').textContent).toContain('Yoga')
    click(button(host.querySelector('.lib-rules'), 'Unhide all'))
    expect(hiddenIds(S()).size).toBe(0)
  })

  it('a search says how many hidden exercises it matched, and the picker leaves them out', () => {
    act(() => useStore.getState().update(s => { s.exHidden = { [BENCH]: { hidden: true, _ts: 1 } } }))
    const host = library()
    const input = host.querySelector('.search input')
    act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, EXIDX[BENCH].n)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(names(host)).not.toContain(EXIDX[BENCH].n)
    expect(host.textContent).toMatch(/1 hidden exercise matches/)
    click(button(host, 'Show hidden'))
    expect(names(host)).toEqual([EXIDX[BENCH].n])

    exercisePicker(vi.fn())
    const picker = renderTopSheet()
    const pin = picker.querySelector('.search input')
    act(() => {
      Object.getOwnPropertyDescriptor(pin.constructor.prototype, 'value').set.call(pin, EXIDX[BENCH].n)
      pin.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(picker.textContent).toContain('barbell bench press (side pov)')
    expect([...picker.querySelectorAll('.tt')].map(n => n.textContent)).not.toContain(EXIDX[BENCH].n)
  })
})
