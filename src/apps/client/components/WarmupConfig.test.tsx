// @vitest-environment happy-dom
// An exercise's warm-ups in the routine editor: weights of your own, a share of the work weight,
// or the ones from last time (#164).
import React, { act, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Root } from 'react-dom/client'
import { bindUI } from './ui.tsx'
import { useUI } from '../store/useUI.ts'
import WarmupConfig, { withRowKind } from './WarmupConfig.tsx'
import type { ExCfg, State } from '@forklift/core/model'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
bindUI(useUI)

const BENCH = '0025'
let host: HTMLDivElement
let root: Root
const seen: { cfg: ExCfg | null } = { cfg: null }
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function Editor({ st, start }: { st: State; start: ExCfg }) {
  const [c, setC] = useState(start)
  useEffect(() => {
    seen.cfg = c
  }, [c])
  return <WarmupConfig st={st} ex={{ id: BENCH, n: 'bench press', eq: 'barbell' }} c={c} setC={setC} rid="A" />
}
const state = (workouts: unknown[] = []) =>
  ({ unit: 'kg', exWeights: {}, routines: [], workouts, week: {}, dayPlan: {} }) as unknown as State
const slot = (more: Partial<ExCfg>) => ({ id: BENCH, sets: 3, reps: 5, weight: 100, mode: 'reps', ...more }) as ExCfg
const show = (start: ExCfg, st = state()) => act(() => root.render(<Editor st={st} start={start} />))
const tap = (label: string) => {
  const b = [...host.querySelectorAll('button')].find(
    x => x.textContent === label || x.getAttribute('aria-label') === label
  )
  expect(b, label).toBeTruthy()
  act(() => b?.click())
}

describe('warm-ups of your own', () => {
  it('turn from shares into weights and back, where they were', () => {
    show(
      slot({
        warmup: 'own',
        warmupRows: [
          { wb: true, r: 10 },
          { wp: 60, r: 5 }
        ]
      })
    )
    tap('Weights')
    expect(seen.cfg?.warmupRows).toEqual([
      { w: 20, r: 10 },
      { w: 60, r: 5 }
    ])
    expect(host.textContent).toContain('They stay put when the work weight changes.')
    tap('% of work weight')
    expect(seen.cfg?.warmupRows).toEqual([
      { wb: true, r: 10 },
      { wp: 60, r: 5 }
    ])
  })

  it('add a weight between the last one and the work set', () => {
    show(
      slot({
        warmup: 'own',
        warmupRows: [
          { w: 20, r: 10 },
          { w: 60, r: 5 }
        ]
      })
    )
    tap('Add a warm-up')
    expect(seen.cfg?.warmupRows).toHaveLength(3)
    expect(seen.cfg?.warmupRows?.[2]).toEqual({ w: 80, r: 3 })
  })

  it('stay weights when the last row is taken out, and start from weights when asked to', () => {
    show(slot({ warmup: 'own', warmupRows: [{ w: 60, r: 5 }] }))
    tap('Remove warm-up 1')
    tap('Add a warm-up')
    expect(seen.cfg?.warmupRows).toEqual([{ w: 20, r: 10 }])
    tap('Remove warm-up 1')
    tap('% of work weight')
    tap('Add a warm-up')
    expect(seen.cfg?.warmupRows).toEqual([{ wp: 50, r: 8 }])
  })

  it('offer no weights for a timed hold', () => {
    show(slot({ mode: 'time', sec: 30, warmup: 'own', warmupRows: [{ wp: 50, r: 5 }] }))
    expect(host.textContent).not.toContain('% of work weight')
  })

  it('a share cannot go past what a share may be', () => {
    const at = { work: 50, floor: 20, grid: 2.5, bw: false }
    const [row] = withRowKind([{ w: 60, r: 5 }], 'share', at)
    expect(row?.wp).toBeLessThanOrEqual(95)
  })
})

describe('"Like last time"', () => {
  it('shows what the next workout opens with', () => {
    const warm = { w: 60, r: 5, done: true, phase: 'warmup', warmup: true }
    const w = {
      id: 'w',
      d: '2026-12-01',
      entries: [{ id: BENCH, rid: 'A', target: {}, sets: [warm, { w: 100, r: 5, done: true }] }]
    }
    show(slot({ warmup: 'last' }), state([w]))
    expect(host.textContent).toContain('Last time: ')
    expect(host.textContent).toContain('60×5')
  })
  it('says so when there are none yet', () => {
    show(slot({ warmup: 'last' }))
    expect(host.textContent).toContain('None logged yet.')
  })
})
