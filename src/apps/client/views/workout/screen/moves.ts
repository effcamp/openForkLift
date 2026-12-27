// Moving the marker (the current exercise), and moving exercises.
import { supersetUnits } from '@forklift/core/history'
import { stepUnitIndex } from '@forklift/core/supersetFlow'
import {
  canMoveActiveWorkoutEntry,
  canMoveActiveWorkoutUnit,
  moveActiveWorkoutEntry,
  moveActiveWorkoutUnit,
  moveActiveWorkoutUnitTo
} from '../../../lib/active-workout-order.ts'
import { useCircuit } from '../../../store/useCircuit.ts'
import { useUI } from '../../../store/useUI.ts'
import type { Active, Live } from '../types.ts'
import type { Flow } from './flow.ts'
import { liveState, update } from './live.ts'

// What every move does after the entries changed places: per-index state follows its entry.
export const remapMoved = (flow: Flow, s: Live, moved: { indices: number[] } | null | undefined) => {
  if (!moved) return
  // The marker follows its unit: the superset card's scroll must not read that as a move.
  flow.current.lastCur = s.active.cur
  useCircuit.getState().follow(idx => moved.indices.indexOf(idx))
  flow.current.marks = moved.indices.map((index: number) => flow.current.marks[index] ?? 0)
  const rest = useUI.getState().timer
  if (rest?.forIdx != null) {
    const forIdx = moved.indices.indexOf(rest.forIdx)
    if (forIdx >= 0) useUI.setState({ timer: { ...rest, forIdx } })
  }
}

// `member`: the exercise ⋯ menu's move, which reorders a superset member inside its superset
// (lib/active-workout-order.ts moveActiveWorkoutEntry). The buttons below the exercise move the
// whole unit. Both return the same index permutation, so everything below remaps the same way.
export const moveUnitAt = (flow: Flow, at: number, direction: number, member = false) => {
  const ui = useUI.getState()
  const active = liveState().active
  const canMove = member ? canMoveActiveWorkoutEntry : canMoveActiveWorkoutUnit
  if (ui.work || ui.countIn || !canMove(active, at, direction)) return
  // Invalidate an old timed callback before indexes shift. A running rest is not cancelled:
  // it belongs to an exercise (timer.forIdx), and that exercise only changes position.
  ui.stopWork()
  update((s: Live) => {
    remapMoved(flow, s, (member ? moveActiveWorkoutEntry : moveActiveWorkoutUnit)(s.active, at, direction))
  }, true)
}

// The list's hold-to-move (lib/use-list-reorder.ts, the same gesture as Plan, the
// rotation and Customize): hold an exercise's header line, or press its grip, and drag the
// whole exercise or superset to its new place (Discord 2026-11-21). `to` is the unit's index
// after the move. Not while a timed set runs or counts in: it writes by index.
export const moveUnitTo = (flow: Flow, fromUnit: number, toUnit: number) => {
  const ui = useUI.getState()
  const at = supersetUnits(liveState().active.entries)[fromUnit]?.[0]
  if (ui.work || ui.countIn || at == null) return
  ui.stopWork()
  update((s: Live) => {
    remapMoved(flow, s, moveActiveWorkoutUnitTo(s.active, at, toUnit))
  }, true)
}

export const navigateUnit = (direction: number) => {
  const targetFor = (active: Active | null | undefined) => {
    if (!active || !Array.isArray(active.entries) || !Number.isInteger(active.cur)) return null
    if (active.cur < 0 || active.cur >= active.entries.length) return null
    const freshUnits = supersetUnits(active.entries)
    const freshUnitIdx = freshUnits.findIndex(candidate => candidate.includes(active.cur))
    return freshUnitIdx < 0
      ? null
      : (freshUnits[stepUnitIndex(active.entries, freshUnits, freshUnitIdx, direction, false)]?.[0] ?? null)
  }
  if (targetFor(liveState().active) == null) return
  update((s: Live) => {
    const target = targetFor(s.active)
    if (target != null) s.active.cur = target
  })
}

// Every unit shows at once, so the "current" exercise is chosen by tapping "Set current" on its
// header. The bottom Move/Swap/Remove actions keep operating on it, and completing sets still
// advances it on its own.
export const focusUnit = (firstIdx: number) =>
  update((s: Live) => {
    if (!s.active) return
    s.active.cur = firstIdx
  })
