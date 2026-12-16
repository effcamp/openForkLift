// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from '@forklift/core/exercises'
import { inclineFits, levelFits } from '@forklift/core/incline'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { exConfigSheet } from '../sheets.tsx'

// A weighted machine exercise: double progression adds the two rep steppers and the
// Epley deload stepper, four in one row (QA C6).
const ex = EXDB.find(e => e.id === '0009')
const mounted = []

function renderConfig(cfg) {
  exConfigSheet(ex, { sets: 3, reps: 10, weight: 40, mode: 'reps', ...cfg }, vi.fn())
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  const row = [...host.querySelectorAll('.cfgrow')].find(r => r.querySelector('.stp-l')?.textContent.startsWith('Step'))
  return { host, row }
}

describe('exercise configuration progression row', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })

  afterEach(() => {
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  })

  it('marks the four-stepper double-progression row so it can wrap into pairs on phones', () => {
    const { row } = renderConfig({ prog: 'double' })
    expect(row.querySelectorAll('.stp-w')).toHaveLength(4)
    expect(row.classList.contains('cfgrow-4')).toBe(true)
  })

  it('leaves the shorter rows alone', () => {
    // linear on a weighted exercise: Step + Deload, two steppers
    const linear = renderConfig({ prog: 'linear' })
    expect(linear.row.querySelectorAll('.stp-w')).toHaveLength(2)
    expect(linear.row.classList.contains('cfgrow-4')).toBe(false)
    // double on a body-weight exercise with nothing added: no Epley deload, and no weight Step
    // either (#583), so just the rep range
    const bw = renderConfig({ prog: 'double', weight: 0, bodyweight: true })
    expect(bw.row).toBeUndefined()
    const range = [...bw.host.querySelectorAll('.cfgrow')].find(r => r.querySelector('.stp-l')?.textContent === 'Reps from')
    expect(range.querySelectorAll('.stp-w')).toHaveLength(2)
    expect(range.classList.contains('cfgrow-4')).toBe(false)
  })

  // Intervals / Minutes / Speed / Incline abreast showed "20" minutes as "2(" at 360 px (#338)
  it('wraps the cardio fields into pairs when there is an incline or a level', () => {
    const cardioRow = (id, cfg) => {
      exConfigSheet(EXDB.find(e => e.id === id), { sets: 1, min: 20, speed: 5, mode: 'cardio', ...cfg }, vi.fn())
      const host = document.body.appendChild(document.createElement('div'))
      const root = createRoot(host)
      mounted.push(root)
      act(() => root.render(useUI.getState().sheets.at(-1).render(() => {})))
      return [...host.querySelectorAll('.cfgrow')].find(r => r.textContent.includes('Minutes'))
    }
    const treadmill = EXDB.find(e => inclineFits(e)).id
    expect(cardioRow(treadmill).classList.contains('cfgrow-4')).toBe(true)
    const plain = EXDB.find(e => e.bp === 'cardio' && !inclineFits(e) && !levelFits(e)).id
    expect(cardioRow(plain).classList.contains('cfgrow-4')).toBe(false)
  })
})
