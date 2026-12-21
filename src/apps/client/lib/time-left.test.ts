import { describe, expect, it } from 'vitest'
import type { Entry, SetRow, Workout } from '@forklift/core/model'
import { startRun, stationsOf, tickRun, pauseRun, doneStep } from './circuit.ts'
import { clockRule, sessionMinutes, timeLeft } from './time-left.ts'

const T0 = Date.UTC(2026, 9, 23, 17, 0)
const S = { restSec: 90, compoundRestSec: 90, workouts: [] }

// A group of two on the clock, `n` rows each.
const group = (sgCircuit: Record<string, unknown>, n: number, more: Record<string, unknown> = {}): Entry[] =>
  ['0027', '0294'].map(id => ({
    id,
    sg: 'c',
    target: { reps: 10, sg: 'c', sgCircuit, ...more },
    sets: Array.from({ length: n }, (): SetRow => ({ r: 10, done: false }))
  }))
const left = (w: Workout) => clockRule()(w, [0, 1])?.left
const active = (entries: Entry[], more: Partial<Workout> = {}): Workout => ({
  id: 'w',
  d: '2026-10-23',
  start: T0,
  entries,
  ...more
})
const tick = (w: Workout, idx: number, i: number, sec: number) =>
  Object.assign(w.entries[idx]?.sets[i] ?? {}, { done: true, at: T0 + sec * 1000 })

describe('groups on the clock (#478)', () => {
  it('take their clock: EMOM, intervals and the cap of an AMRAP, after 10 s to get ready', () => {
    expect(left(active(group({ mode: 'emom', every: 60, count: 10 }, 5)))).toBe(610)
    // 8 rounds of two stations, 20 on and 10 off, and no rest after the last.
    const tabata = active(group({ mode: 'intervals', work: 20, rest: 10, rounds: 8 }, 8))
    expect(left(tabata)).toBe(10 + 16 * 30 - 10)
    expect(left(active(group({ mode: 'amrap', cap: 600 }, 1)))).toBe(610)
  })

  it('a circuit you tap through takes what its sets do, with the rests of its rounds', () => {
    const w = active(group({ mode: 'circuit', rounds: 3, gap: 15 }, 3, { sgRest: 60 }))
    expect(left(w)).toBe(10 + 3 * (40 + 15 + 40) + 2 * 60)
  })

  it('count down with the stations logged, and are over with the run', () => {
    const w = active(group({ mode: 'emom', every: 60, count: 10 }, 5))
    tick(w, 0, 0, 40)
    tick(w, 1, 0, 100)
    expect(left(w)).toBe(8 * 60)
    expect(timeLeft(S, w, { now: T0 + 115_000 })).toBe((8 * 60 - 15) * 1000)

    // Every row of an AMRAP is ticked after a round, and it goes on.
    const amrap = active(group({ mode: 'amrap', cap: 600 }, 1))
    tick(amrap, 0, 0, 30)
    tick(amrap, 1, 0, 90)
    expect(timeLeft(S, amrap, { now: T0 + 90_000 })).toBe(540_000)
    amrap.circuits = [{ sg: 'c' }]
    expect(timeLeft(S, amrap, { now: T0 + 90_000 })).toBeNull()
  })

  it('go by the clock that is on: paused in the player, or run a second time', () => {
    const cfg = { mode: 'amrap', cap: 900 }
    const w = active(group(cfg, 1), { circuits: [{ sg: 'c' }] })
    const at = (sec: number) => T0 + sec * 1000
    const start = (c: Record<string, unknown>) =>
      startRun({ wid: 'w', sg: 'c', unit: [0, 1], cfg: c, stations: stationsOf(w.entries, [0, 1]) }, T0)
    expect(timeLeft(S, w, { now: at(4), run: start(cfg) })).toBe((6 + 900) * 1000)
    // On since 0:10, paused at 5:10: 10 minutes left, however long ago that was.
    const paused = pauseRun(tickRun(start(cfg), at(310)).run, at(310))
    expect(timeLeft(S, w, { now: at(2000), run: paused })).toBe(600_000)
    // Another workout's clock says nothing about this one.
    expect(timeLeft(S, { ...w, id: 'x' }, { now: at(4), run: start(cfg) })).toBe((90 + 80 - 4) * 1000)

    // Tapped through: the station you are on, and the ones after it.
    const circuit = tickRun(start({ mode: 'circuit', rounds: 2, gap: 15 }), at(10)).run
    expect(timeLeft(S, w, { now: at(30), run: circuit })).toBe((20 + 15 + 40 + 40 + 15 + 40) * 1000)
    const next = doneStep(circuit, at(400)).run
    expect(timeLeft(S, w, { now: at(405), run: next })).toBe((10 + 40 + 40 + 15 + 40) * 1000)
  })

  it('leave everything else to the sets', () => {
    const w = active([{ id: '0025', sets: [{ r: 10 }] }])
    expect(clockRule()(w, [0])).toBeNull()
    expect(sessionMinutes(S, [...w.entries, ...group({ mode: 'emom', every: 60, count: 10 }, 5)])).toBe(14)
  })
})
