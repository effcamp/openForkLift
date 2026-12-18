import { isFavRoutine, toggleFavRoutine } from '../lib/routine-favs.ts'
import { useNavigate, useParams } from 'react-router-dom'
import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react'
import { useStore } from '../store/useStore.ts'
import { editGymRecords, useRoutines } from '../store/gym-records.ts'
import { useUI } from '../store/useUI.ts'
import { exOr } from '@forklift/core/exercises'
import { activeProfile, exAvailable } from '../lib/equipment.ts'
import { uid, exerciseNameText } from '@forklift/core/format'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { nameIn, said } from '../lib/a11y-name.ts'
import { supersetUnits, moveRoutineEntry, cleanupSg, exLine, pickedExerciseConfig } from '@forklift/core/history'
import { Thumb } from '../components/Media.tsx'
import { glyphPicker, exercisePicker, exConfigSheet, confirmSheet, supersetSheet, type GroupMeta } from '../sheets.tsx'
import { supersetMeta, setSupersetMeta } from '@forklift/core/superset-meta'
import {
  circuitOf,
  setCircuit,
  roundsPerStation,
  defaultCircuit,
  timedModeById,
  timedModeOf,
  rememberRegular,
  restoreRegular
} from '../lib/circuit.ts'
import { RoutineTypeRow } from '../components/TimedModes.tsx'
import { circuitLine } from '../lib/circuit-copy.ts'
import { fmtRest } from '../lib/duration.ts'
import Icon from '../components/Icon.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import { Button, Row, SelectRow, Switch } from '../components/ui.tsx'
import SwipeRow from '../components/SwipeRow.tsx'
import { RoutineFolderRow } from '../components/RoutineFolder.tsx'
import { workoutControls } from '../lib/workout-controls.ts'
import { copyRoutine, deleteRoutine, replaceSlotExercise } from '@forklift/core/routines'
import { markEntryUndone } from '@forklift/core/sync-merge'
import { speedUnitOf } from '@forklift/core/speed'
import { POLICY_DESC, profileRule } from '@forklift/core/progression'
import { ruleOptions } from '../components/ProgressionRules.tsx'
import BodyMap from '../components/BodyMap.tsx'
import { loadOfRoutine, rankOf, MUSCLE_NAME } from '@forklift/core/muscles'
import { viewTarget, exUnitOf } from '@forklift/core/ex-unit'
import { HOLD_MS, SLOP, FLIP_MS, SLIDE_MS, EASE } from '../lib/use-list-reorder.ts'
import { vibrate } from '../lib/sound.ts'
import { scrollHostFor, autoScrollStep } from '../lib/drag-scroll.ts'
import type { Exercise, Routine, RoutineSlot, State } from '@forklift/core/model'

/** A routine's exercise, with the superset fields this screen edits. */
type Slot = RoutineSlot & {
  sg?: string | null
  sgName?: string
  sgRest?: number
  sgCircuit?: Record<string, unknown>
  subs?: string[]
}

/** One unit's place while a row is held: its rows, and where it sits in the list. */
interface UnitBox {
  unit: number[]
  position: number
  top: number
  bottom: number
  center: number
}
/** A press on a row, from pointerdown until it lifts and drops, or lets go. */
interface Gesture {
  pointerId: number
  sourceIndex: number
  downTarget: Element
  startX: number
  startY: number
  lastX: number
  lastY: number
  routineIdentity: unknown
  listIdentity: Slot[]
  snapshot: string
  active: boolean
  timer: number | null
  sourcePosition?: number
  sourceUnit?: number[]
  geometry?: UnitBox[]
  sourceTop?: number
  sourceBottom?: number
  grabOffset?: number
  targetSlot?: number
  scrollHost?: Window | HTMLElement
  captureTarget?: Element
}
/** How the held unit is drawn, and what slides out of its way. */
interface DragView {
  quiet?: boolean
  first?: number
  last?: number
  deltaY?: number
  source?: number
  slot?: number
  room?: number
}
type ExUpdate = (ex: Slot[]) => void

// The same hold and slop as every other list (lib/use-list-reorder.ts): one feel app-wide.
export const ROUTINE_LONG_PRESS_MS = HOLD_MS
export const ROUTINE_DRAG_SLOP = SLOP

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

// Slots are defined after removing the source unit, so a grouped run can never be split.
export function reorderRoutineUnit(exercises: Slot[], sourceIndex: number, targetSlot: number) {
  if (!Array.isArray(exercises) || !exercises.length) return false
  const units = supersetUnits(exercises)
  const sourcePosition = units.findIndex(unit => unit.includes(sourceIndex))
  if (sourcePosition < 0) return false
  const remaining = units.filter((_, position) => position !== sourcePosition)
  const slot = clamp(Number.isFinite(targetSlot) ? Math.trunc(targetSlot) : sourcePosition, 0, remaining.length)
  if (slot === sourcePosition) return false
  const source = units[sourcePosition] ?? []
  const moved = exercises.splice(source[0] ?? 0, source.length)
  const insertAt = remaining.slice(0, slot).reduce((count, unit) => count + unit.length, 0)
  exercises.splice(insertAt, 0, ...moved)
  cleanupSg(exercises)
  return true
}

function unitGeometry(list: HTMLElement, exercises: Slot[]): UnitBox[] | null {
  const rows = new Map(
    [...list.querySelectorAll<HTMLElement>('[data-routine-row]')].map(row => [Number(row.dataset.exIndex), row])
  )
  const units = supersetUnits(exercises)
  const geometry = units.map((unit, position) => {
    const rects = unit.map(index => rows.get(index)?.getBoundingClientRect()).filter((rect): rect is DOMRect => !!rect)
    if (rects.length !== unit.length) return null
    const top = Math.min(...rects.map(rect => rect.top))
    const bottom = Math.max(...rects.map(rect => rect.bottom))
    return { unit, position, top, bottom, center: top + (bottom - top) / 2 }
  })
  return geometry.every(Boolean) ? (geometry as UnitBox[]) : null
}

function reducedMotion() {
  try {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/** Glides every row from where it was (`was`, by its flip key) to where it is now. */
function glideRows(list: HTMLElement, was: Map<string | undefined, number>) {
  const base = list.getBoundingClientRect()?.top || 0
  for (const row of list.querySelectorAll<HTMLElement>('[data-flip-key]')) {
    const from = was.get(row.dataset.flipKey)
    const to = row.getBoundingClientRect()?.top - base
    if (from == null || !Number.isFinite(to) || Math.abs(from - to) < 0.5 || typeof row.animate !== 'function') continue
    row.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'translateY(0)' }], {
      duration: FLIP_MS,
      easing: EASE
    })
  }
}

/** Every row's top, in the list's coordinates, by its flip key. */
function rowTops(list: HTMLElement) {
  const tops = new Map<string | undefined, number>()
  const base = list.getBoundingClientRect()?.top || 0
  for (const row of list.querySelectorAll<HTMLElement>('[data-flip-key]')) {
    const top = row.getBoundingClientRect()?.top
    if (Number.isFinite(top)) tops.set(row.dataset.flipKey, top - base)
  }
  return tops
}

function releaseCapture(gesture: Gesture | null) {
  const target = gesture?.captureTarget
  if (!gesture || !target?.releasePointerCapture) return
  try {
    target.releasePointerCapture(gesture.pointerId)
  } catch {
    /* already released */
  }
}

/** Where the held unit is drawn and which slot it would land in, with the finger at x, y. */
function dragPlacement(gesture: Gesture, listTop: number, x: number, y: number) {
  // Every unit's place as it was when the row lifted, in the list's own coordinates: the units
  // it passes slide out of its way, and measuring them again would read their slide as a move
  // (a tall superset that slid past could then not be passed back, owner 2026-11-24).
  const base = listTop
  const geometry = gesture.geometry ?? []
  const sourceTop = gesture.sourceTop ?? 0,
    sourceBottom = gesture.sourceBottom ?? 0
  const remaining = geometry.filter(unit => unit.position !== gesture.sourcePosition)
  const moved = Math.hypot(x - gesture.startX, y - gesture.startY) > ROUTINE_DRAG_SLOP
  const first = geometry[0],
    last = geometry[geometry.length - 1]
  if (!first || !last) return null
  const height = sourceBottom - sourceTop
  // It follows the finger, with a soft edge past the first and the last unit (as on every list).
  const raw = y - base - (gesture.grabOffset ?? 0) - sourceTop
  const low = first.top - sourceTop,
    high = last.bottom - height - sourceTop
  const band = (v: number) => (v * 60) / (60 + Math.abs(v))
  const deltaY = raw < low ? low + band(raw - low) : raw > high ? high + band(raw - high) : raw
  // The held unit's middle decides, as on every other list: it lands past each unit whose
  // middle it has crossed (where the finger has it, so the soft edge never keeps it short).
  const held = sourceTop + height / 2 + raw
  const slot = moved
    ? remaining.reduce((count, unit) => count + (held > unit.center ? 1 : 0), 0)
    : gesture.sourcePosition
  // The units it passes make room: they slide by its height plus the gap between rows.
  const gap = geometry.length > 1 ? Math.max(0, (geometry[1]?.top ?? 0) - first.bottom) : 0
  return { deltaY, slot, room: height + gap }
}

/** Lifts the pressed unit: the gesture keeps every unit's place from here on. */
function pickUp(gesture: Gesture, list: HTMLElement, source: UnitBox, geometry: UnitBox[]) {
  gesture.active = true
  gesture.timer = null
  gesture.sourcePosition = source.position
  gesture.sourceUnit = source.unit
  // In the list's coordinates from here on: a scroll under the finger moves the list, not the plan.
  const base = list.getBoundingClientRect()?.top || 0
  gesture.geometry = geometry.map(unit => ({
    ...unit,
    top: unit.top - base,
    bottom: unit.bottom - base,
    center: unit.center - base
  }))
  gesture.sourceTop = source.top - base
  gesture.sourceBottom = source.bottom - base
  gesture.grabOffset = gesture.lastY - source.top
  gesture.targetSlot = source.position
  gesture.scrollHost = scrollHostFor(list)
  gesture.captureTarget = gesture.downTarget
  try {
    gesture.captureTarget.setPointerCapture?.(gesture.pointerId)
  } catch {
    /* unsupported */
  }
}

/** The index of the row a press could lift, or null: not a button, a field or another pointer. */
function pressedRow(event: PointerEvent, list: HTMLElement) {
  if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return null
  const target = event.target as Element | null
  if (!target?.closest || target.closest('button:not([data-row-open]),a,input,textarea,select,[data-nodrag]'))
    return null
  const row = target.closest<HTMLElement>('[data-routine-row]')
  if (!row || !list.contains(row)) return null
  const sourceIndex = Number(row.dataset.exIndex)
  return Number.isInteger(sourceIndex) ? sourceIndex : null
}

function clearTimer(gesture: Gesture | null) {
  if (gesture?.timer != null) window.clearTimeout(gesture.timer)
  if (gesture) gesture.timer = null
}

function newGesture(event: PointerEvent, sourceIndex: number, routineIdentity: unknown, exercises: Slot[]): Gesture {
  return {
    pointerId: event.pointerId,
    sourceIndex,
    downTarget: event.target as Element,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    routineIdentity,
    listIdentity: exercises,
    snapshot: JSON.stringify(exercises),
    active: false,
    timer: null
  }
}

/** A press not lifted yet: true once the finger has moved too far for a hold (it scrolls). */
function slipped(gesture: Gesture, event: PointerEvent) {
  if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > ROUTINE_DRAG_SLOP) {
    clearTimer(gesture)
    return true
  }
  gesture.lastX = event.clientX
  gesture.lastY = event.clientY
  return false
}

function isInside(list: HTMLElement, x: number, y: number) {
  const rect = list.getBoundingClientRect()
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/** Scrolls the list's host one step when the finger is near its edge; false when there is no step. */
function scrollStep(gesture: Gesture) {
  const host = gesture.scrollHost ?? window
  const step = autoScrollStep(host, gesture.lastY)
  if (!step) return false
  if (host === window) window.scrollBy(0, step)
  else (host as HTMLElement).scrollTop += step
  return true
}

const noRowDrag = (event: Event) => {
  if ((event.target as Element | null)?.closest?.('[data-routine-row]')) event.preventDefault()
}

/** Eats the one click a lift or a drop would otherwise send to the row under the finger. The same
 *  object for the screen's whole life, so the gesture's effect can hold it. */
function useClickGuard() {
  const [guard] = useState(() => {
    let on = false
    let timer: number | undefined
    const set = (v: boolean) => {
      on = v
      window.clearTimeout(timer)
    }
    // The compatibility click lands synchronously after pointerup; anything
    // later is a real tap, so the guard only needs to outlive that one event.
    const afterDrop = () => {
      set(true)
      timer = window.setTimeout(() => {
        on = false
      }, 150)
    }
    const onClickCapture = (event: SyntheticEvent) => {
      if (!on) return
      set(false)
      event.preventDefault()
      event.stopPropagation()
    }
    return { set, afterDrop, onClickCapture }
  })
  useEffect(() => () => guard.set(false), [guard])
  return guard
}

function useRoutineReorder(
  routineIdentity: unknown,
  exercises: Slot[],
  onDrop: (sourceIndex: number, targetSlot: number) => void
) {
  const listRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const exercisesRef = useRef(exercises)
  const routineIdentityRef = useRef(routineIdentity)
  const onDropRef = useRef(onDrop)
  const guard = useClickGuard()
  const [drag, setDrag] = useState<DragView | null>(null)
  // Where every row was on screen as a drop landed (by exercise, not by index: the rows are
  // keyed by place), so the layout effect below glides each one from there (the same landing as
  // lib/use-list-reorder.ts), and the frame the move lands in runs without CSS transitions.
  const landing = useRef<Map<string | undefined, number> | null>(null)
  exercisesRef.current = exercises
  routineIdentityRef.current = routineIdentity
  onDropRef.current = onDrop
  const hasRows = exercises.length > 0

  useLayoutEffect(() => {
    const was = landing.current
    if (!was || !listRef.current) return
    landing.current = null
    if (!reducedMotion()) glideRows(listRef.current, was)
    requestAnimationFrame(() => requestAnimationFrame(() => setDrag(d => (d && d.quiet ? null : d))))
  })

  useEffect(() => {
    const list = listRef.current
    if (!list) return undefined
    let frame: number | null = null
    setDrag(current => (current ? null : current))

    const clearFrame = () => {
      if (frame != null) window.cancelAnimationFrame(frame)
      frame = null
    }
    const matchesSnapshot = (gesture: Gesture) =>
      routineIdentityRef.current === gesture.routineIdentity &&
      exercisesRef.current === gesture.listIdentity &&
      JSON.stringify(exercisesRef.current) === gesture.snapshot
    const finish = (gesture: Gesture | null, commit: boolean, x = gesture?.lastX ?? 0, y = gesture?.lastY ?? 0) => {
      if (!gesture || gestureRef.current !== gesture) return
      clearTimer(gesture)
      clearFrame()
      gestureRef.current = null
      if (!gesture.active) return
      releaseCapture(gesture)
      guard.afterDrop()
      landing.current = rowTops(list)
      setDrag({ quiet: true })
      const geometry = unitGeometry(list, exercisesRef.current)
      if (
        commit &&
        isInside(list, x, y) &&
        geometry &&
        matchesSnapshot(gesture) &&
        gesture.targetSlot !== gesture.sourcePosition
      ) {
        onDropRef.current(gesture.sourceIndex, gesture.targetSlot ?? gesture.sourceIndex)
      }
    }
    const updateDrag = (gesture: Gesture, x: number, y: number, schedule = true) => {
      if (gestureRef.current !== gesture || !gesture.active || !matchesSnapshot(gesture)) {
        if (gestureRef.current === gesture) finish(gesture, false)
        return
      }
      const p = dragPlacement(gesture, list.getBoundingClientRect().top, x, y)
      if (!p) return
      if (p.slot !== gesture.targetSlot) vibrate(6)
      gesture.lastX = x
      gesture.lastY = y
      gesture.targetSlot = p.slot
      setDrag({
        first: gesture.sourceUnit?.[0],
        last: gesture.sourceUnit?.at(-1),
        source: gesture.sourcePosition,
        ...p
      })
      if (schedule && frame == null) frame = window.requestAnimationFrame(runAutoScroll)
    }
    function runAutoScroll() {
      frame = null
      const gesture = gestureRef.current
      if (!gesture?.active) return
      if (!scrollStep(gesture)) return
      updateDrag(gesture, gesture.lastX, gesture.lastY, false)
      if (gestureRef.current === gesture) frame = window.requestAnimationFrame(runAutoScroll)
    }
    const lift = (gesture: Gesture) => {
      if (gestureRef.current !== gesture) return
      if (!matchesSnapshot(gesture)) {
        finish(gesture, false)
        return
      }
      const geometry = unitGeometry(list, exercisesRef.current)
      const source = geometry?.find(unit => unit.unit.includes(gesture.sourceIndex))
      if (!source || !geometry) {
        finish(gesture, false)
        return
      }
      pickUp(gesture, list, source, geometry)
      guard.set(true)
      vibrate(12)
      updateDrag(gesture, gesture.lastX, gesture.lastY)
    }
    const onPointerDown = (event: PointerEvent) => {
      // a new touch is intentional — never let the post-drop guard eat its click
      guard.set(false)
      const current = gestureRef.current
      if (current) {
        if (event.pointerId !== current.pointerId) finish(current, false)
        return
      }
      const target = event.target as Element
      const sourceIndex = pressedRow(event, list)
      if (sourceIndex == null) return
      const gesture = newGesture(event, sourceIndex, routineIdentityRef.current, exercisesRef.current)
      gestureRef.current = gesture
      // The grip, pressed with a mouse, picks the row up at once (#277): the hold exists so a
      // finger can still scroll the list, and a mouse scrolls with its wheel. preventDefault
      // keeps the press from starting a text selection or the row's swipe-to-delete, which
      // listen to the mouse events a pointerdown would otherwise go on to fire.
      if (event.pointerType === 'mouse' && target.closest('[data-drag-handle]')) {
        event.preventDefault()
        lift(gesture)
        return
      }
      gesture.timer = window.setTimeout(() => lift(gesture), ROUTINE_LONG_PRESS_MS)
    }
    const onPointerMove = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      if (!gesture.active) {
        if (slipped(gesture, event)) gestureRef.current = null
        return
      }
      event.preventDefault()
      updateDrag(gesture, event.clientX, event.clientY)
    }
    const onPointerUp = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (!gesture || event.pointerId !== gesture.pointerId) return
      if (gesture.active) event.preventDefault()
      finish(gesture, gesture.active, event.clientX, event.clientY)
    }
    // A cancel, or the capture lost: the press ends without a drop.
    const onPointerLost = (event: PointerEvent) => {
      const gesture = gestureRef.current
      if (gesture && event.pointerId === gesture.pointerId) finish(gesture, false)
    }
    const cancelActive = () => finish(gestureRef.current, false)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gestureRef.current) return
      event.preventDefault()
      cancelActive()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') cancelActive()
    }
    const onContextMenu = (event: Event) => {
      if (gestureRef.current?.active && (event.target as Element | null)?.closest?.('[data-routine-row]'))
        event.preventDefault()
    }

    // Touch: the rows keep `touch-action: pan-y` so the list still scrolls with a finger, but once
    // a long-press has lifted a row the browser must not claim the vertical drag as a pan — it
    // would fire pointercancel and scroll instead. preventDefault on a pointer event cannot stop
    // that; only a non-passive touchmove listener can, and only while a drag is actually active.
    const onTouchMove = (event: TouchEvent) => {
      if (gestureRef.current?.active) event.preventDefault()
    }

    // Added and removed in this order.
    const listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [
      [document, 'pointerdown', onPointerDown as EventListener],
      [document, 'touchmove', onTouchMove as EventListener, { passive: false }],
      [document, 'pointermove', onPointerMove as EventListener, { passive: false }],
      [document, 'pointerup', onPointerUp as EventListener, { passive: false }],
      [document, 'pointercancel', onPointerLost as EventListener],
      [document, 'lostpointercapture', onPointerLost as EventListener],
      [document, 'keydown', onKeyDown as EventListener],
      [document, 'visibilitychange', onVisibility],
      [list, 'contextmenu', onContextMenu],
      [list, 'dragstart', noRowDrag],
      [window, 'blur', cancelActive]
    ]
    for (const [target, type, fn, options] of listeners) target.addEventListener(type, fn, options)
    return () => {
      const gesture = gestureRef.current
      clearTimer(gesture)
      clearFrame()
      gestureRef.current = null
      releaseCapture(gesture)
      for (const [target, type, fn] of listeners) target.removeEventListener(type, fn)
    }
  }, [hasRows, routineIdentity, exercises, guard])

  // Whether a long press has picked a row up: the row's swipe stays out of the way while it has.
  const lifted = () => !!gestureRef.current?.active
  return {
    listRef,
    drag: drag && !drag.quiet ? drag : null,
    quiet: !!drag?.quiet,
    onClickCapture: guard.onClickCapture,
    lifted
  }
}

/**
 * Takes exercise `i` out of routine `routineId` with an Undo (v1.3.11: the row's swipe and the
 * exercise sheet's Remove). While the routine's exercises are still what the removal left, Undo
 * puts the list back as it was, superset links included (a partner left alone loses its link,
 * cleanupSg). Once something else changed them, the exercise goes back in at its old place.
 */
export function removeRoutineExercise(routineId: string, i: number) {
  const st = useStore.getState()
  const routine = st.S.routines.find(x => x.id === routineId)
  const slot = routine?.ex?.[i]
  if (!slot) return false
  const before = structuredClone(routine?.ex ?? [])
  const base = Number((routine?._f as { ex?: number } | undefined)?.ex) || 0
  editGymRecords((s: State) => {
    const ex = s.routines.find(x => x.id === routineId)?.ex
    if (!ex) return
    ex.splice(i, 1)
    cleanupSg(ex)
  })
  const now = useStore.getState().S.routines.find(x => x.id === routineId)
  const after = JSON.stringify(now?.ex)
  const del = Number((now?._f as { ex?: number } | undefined)?.ex) || 0
  useUI.getState().toast(t('“{0}” left the routine.', exerciseNameText(exOr(slot.id))), {
    action: t('Undo'),
    onAction: () => undoRemoveRoutineExercise({ routineId, i, before, after, base, del })
  })
  return true
}
export function undoRemoveRoutineExercise({
  routineId,
  i,
  before,
  after,
  base,
  del
}: {
  routineId: string
  i: number
  before: Slot[]
  after: string
  base: number
  del: number
}) {
  if (!useStore.getState().S.routines.some(x => x.id === routineId)) {
    useUI.getState().toast(t('Too late, that one’s gone'))
    return false
  }
  editGymRecords((s: State) => {
    const routine = s.routines.find(x => x.id === routineId) as Routine
    // Put back exactly, so a change another device made to these exercises before it saw the
    // removal still wins (core/sync-merge.ts, "Undo").
    if (JSON.stringify(routine.ex) === after) {
      routine.ex = structuredClone(before)
      if (del) markEntryUndone(routine, 'ex', base, del)
      return
    }
    routine.ex.splice(Math.min(i, routine.ex.length), 0, structuredClone(before[i]) as Slot)
    cleanupSg(routine.ex)
  })
  return true
}

// The routine in a draft state; this screen only writes while it exists.
const routineIn = (s: State, id: string | undefined) => s.routines.find(x => x.id === id) as Routine
const editEx = (id: string | undefined, fn: ExUpdate) =>
  editGymRecords((s: State) => {
    fn(routineIn(s, id).ex)
  })
const editRoutine = (id: string | undefined, fn: (r: Routine) => void) =>
  editGymRecords((s: State) => {
    fn(routineIn(s, id))
  })
const toast = (message: string) => useUI.getState().toast(message)

// The arrows move one exercise (#377): inside its superset, out of it at the edge, and past a
// whole neighbouring unit otherwise (core/history.ts moveRoutineEntry). Drag moves supersets whole.
function moveEntry(id: string, rex: Slot[], i: number, dir: number) {
  // Guard before update so a stale/boundary activation cannot trigger persistence or cleanup.
  if (!moveRoutineEntry(rex, i, dir)) return
  editEx(id, ex => {
    const reordered = moveRoutineEntry(ex, i, dir)
    if (!reordered) return
    ex.splice(0, ex.length, ...reordered)
    cleanupSg(ex)
  })
}

// Replace (#110): the picker chooses what goes into slot `i`, and the slot keeps its sets, reps,
// weight and the rest (core/routines.ts replaceSlotExercise). "+" on a picker row replaces at
// once; tapping the row opens the new exercise's settings at those numbers first, the way the
// add flow does. One pick and the picker closes — it is a chooser here, not a stack you keep
// adding from. A slot that is no longer the exercise the sheet was opened on is left alone.
function replaceSlot(r: Routine, rex: Slot[], i: number) {
  const openedOn = rex[i]?.id
  const commit = (ex: Exercise, fn: (slot: Slot) => Slot) => {
    picker.close()
    let done = false
    editEx(r.id, x => {
      if (x[i] && x[i].id === openedOn) {
        x[i] = fn(x[i])
        done = true
      }
    })
    if (done) toast(t('Replaced with “{0}”', exerciseNameText(ex)))
  }
  const picker = exercisePicker(
    (ex: Exercise, quick?: boolean) => {
      // The slot and the history as they are now, not as this render saw them: a sync can land
      // while the picker is open, and the new exercise's weight comes from its own sessions.
      const live = useStore.getState().S
      const slot = live.routines.find(x => x.id === r.id)?.ex[i]
      // "+" on the exercise that is already in the slot: nothing to replace, and no toast that
      // says something was.
      if (!slot || slot.id !== openedOn || (quick && ex.id === openedOn)) {
        picker.close()
        return
      }
      if (quick) {
        commit(ex, current => replaceSlotExercise(current, ex.id, live, r.id))
        return
      }
      const next = replaceSlotExercise(slot, ex.id, live, r.id)
      exConfigSheet(
        ex,
        next,
        (cfg: Partial<Slot>) => commit(ex, current => ({ id: ex.id, sg: current.sg, ...cfg })),
        null,
        r,
        null,
        null,
        t('Replace'),
        { backups: true }
      )
    },
    { title: t('Replace exercise'), like: openedOn, backups: rex[i]?.subs }
  )
}

function toggleLinkAt(id: string, i: number) {
  editEx(id, ex => {
    if (i < 1) return
    const cur = ex[i],
      prev = ex[i - 1]
    if (!cur || !prev) return
    if (cur.sg && prev.sg && cur.sg === prev.sg) delete cur.sg
    else {
      const gid = prev.sg || 'sg' + uid()
      prev.sg = gid
      cur.sg = gid
    }
    cleanupSg(ex)
  })
}

function addExerciseTo(r: Routine) {
  exercisePicker((ex: Exercise, quick?: boolean) => {
    if (quick) {
      editEx(r.id, x => x.push({ id: ex.id, ...pickedExerciseConfig(ex.id, undefined, useStore.getState().S) }))
      toast(t('“{0}” added to {1}', exerciseNameText(ex), r.name))
    } else {
      exConfigSheet(
        ex,
        null,
        (cfg: Partial<Slot>) =>
          editEx(r.id, x => {
            x.push({ id: ex.id, ...cfg })
          }),
        null,
        r,
        null,
        null,
        undefined,
        { backups: true }
      )
    }
  })
}

// Name, rest and how the group runs (lib/circuit.ts). A circuit's stations get one row per round,
// so the session opens with the right number of sets to fill in.
function saveGroup(id: string, sg: string, meta: GroupMeta) {
  editEx(id, ex => {
    setSupersetMeta(ex, sg, meta)
    setCircuit(ex, sg, meta.circuit)
    if (meta.circuit) {
      const members = ex.filter(e => e.sg === sg)
      const n = roundsPerStation(meta.circuit, members.length)
      for (const e of members) e.sets = n
    }
    cleanupSg(ex)
  })
}

// Plan → routine → Routine type: the whole routine as one circuit, AMRAP, EMOM, intervals or the
// run/walk program. Every exercise joins one group; Regular takes the clock off again.
function pickRoutineType(id: string, rex: Slot[], units: number[][], routineType: string, v: string) {
  if (v === routineType) return
  if (v === 'regular') {
    editEx(id, ex => {
      restoreRegular(ex)
      cleanupSg(ex)
    })
    return
  }
  // A run/walk program with nothing in it yet starts with a run.
  const first = timedModeById(v)?.startsWith
  if (!rex.length && first)
    editEx(id, ex => {
      ex.push({ id: first, ...pickedExerciseConfig(first, undefined, useStore.getState().S) })
    })
  else if (!rex.length) {
    toast(t('Add an exercise first, then pick how it runs.'))
    return
  }
  const live = useStore.getState().S.routines.find(x => x.id === id)?.ex
  const sg = live?.find(e => e.sg)?.sg || 'sg' + uid()
  const cfg = defaultCircuit(v)
  editEx(id, ex => {
    if (routineType === 'regular') rememberRegular(ex)
    for (const e of ex) e.sg = sg
  })
  saveGroup(id, sg, {
    ...supersetMeta(routineIn(useStore.getState().S, id).ex, units[0] || [0]),
    circuit: cfg
  })
  // Straight to its numbers, which is what anyone picking a type wants to set next.
  const ex2 = routineIn(useStore.getState().S, id).ex as Slot[]
  const all = ex2.map((_, k) => k)
  supersetSheet(
    { ...supersetMeta(ex2, all), circuit: circuitOf(ex2, all) },
    (meta: GroupMeta) => saveGroup(id, sg, meta),
    { single: ex2.length < 2 }
  )
}

/** The routine's exercises in units (a superset is one), and what the list draws from them. */
function unitsOf(rex: Slot[]) {
  const units = supersetUnits(rex)
  // A group is a superset of two or more, or a circuit of any size (a one-exercise EMOM).
  const grouped = (u: number[]) => u.length > 1 || !!circuitOf(rex, u)
  const unitFirst = new Set(units.filter(grouped).map(u => u[0]))
  // Each superset gets a letter and each member its place in the round (A1, A2, B1…), so the
  // order you do them in reads off the list (#293).
  const ssPos = new Map<number, string>()
  units
    .filter(grouped)
    .forEach((u, k) => u.forEach((idx, n) => ssPos.set(idx, String.fromCharCode(65 + (k % 26)) + (n + 1))))
  const unitOf = new Map(units.flatMap(u => u.map(idx => [idx, u])))
  // Each exercise's unit, by the unit's place in the list (a superset is one unit): what slides
  // out of the way while one is held.
  const unitPos = new Map(units.flatMap((u, k) => u.map(idx => [idx, k])))
  const inSS = new Set(units.filter(grouped).flat())
  return { units, unitFirst, ssPos, unitOf, unitPos, inSS }
}

type Reorder = ReturnType<typeof useRoutineReorder>
/** What every exercise row needs from the screen. */
interface ListCtx extends ReturnType<typeof unitsOf> {
  S: State
  r: Routine
  rex: Slot[]
  reorder: Reorder
  profile: ReturnType<typeof activeProfile>
  swipe: boolean
}

export default function RoutineEdit() {
  const nav = useNavigate()
  const { id } = useParams()
  const S = useStore(s => s.S)
  const r = useRoutines().find(x => x.id === id)
  useEffect(() => {
    if (!r) nav('/plan')
  }, [!!r])
  // Editing here has no explicit "save" — every field change persists immediately. A single
  // auto-backup on the way out (not per keystroke) covers the whole editing session, deletion
  // included: this still unmounts after the delete button navigates away.
  useEffect(() => () => useStore.getState().autoBackupNow(), [])
  const reorder = useRoutineReorder(r, r?.ex || [], (sourceIndex, targetSlot) => {
    editEx(id, exercises => {
      reorderRoutineUnit(exercises, sourceIndex, targetSlot)
    })
  })
  if (!r) return null
  const rex = r.ex as Slot[]
  const u = unitsOf(rex)
  // What its exercises progress by, unless one says otherwise.
  const rule = r.prog || profileRule(S)
  const allCircuit = rex.length > 0 && u.units.length === 1 ? circuitOf(rex, u.units[0]) : null
  const routineType = timedModeOf(allCircuit)?.id ?? 'regular'
  const profile = activeProfile(S)
  const missingCount = profile ? rex.filter(e => !exAvailable(S, exOr(e.id))).length : 0
  const ctx: ListCtx = { ...u, S, r, rex, reorder, profile, swipe: workoutControls(S).swipeSets }

  return (
    <div className="narrow">
      <RoutineHeader r={r} />

      <div className="sect-b" style={{ marginBottom: 16 }}>
        <SelectRow
          icon="chartLine"
          title={t('Progression')}
          sheetTitle={t('Progression')}
          value={rule}
          onChange={(v: string) =>
            editRoutine(id, routine => {
              routine.prog = v
            })
          }
          options={ruleOptions(S, rule)}
        />
        {/* Its folder in Plan (Q11): a block, a goal, or Archive. */}
        <RoutineFolderRow r={r} />
        {/* How the routine runs (lib/circuit.ts): set by set, or on the clock as one circuit. */}
        <RoutineTypeRow
          value={routineType}
          onChange={(v: string) => pickRoutineType(r.id, rex, u.units, routineType, v)}
        />
        <DeloadRow r={r} />
      </div>
      <div className="small dim" style={{ margin: '-10px 2px 16px' }}>
        {r.excludeFromProgression
          ? t('A deload routine opens at the numbers set here, so the progression above does not apply to it.') +
            ' ' +
            t('The next regular target continues from the last included workout.')
          : t(POLICY_DESC[rule] || POLICY_DESC.linear) +
            ' ' +
            t('Applies to every exercise in this routine that does not set its own rule.')}
      </div>

      {missingCount > 0 && (
        <div className="card" style={{ marginBottom: 16, borderColor: 'var(--orange)' }}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <Icon name="warning" style={{ color: 'var(--orange)' }} />
            <div className="small">
              {t('{0} of {1} exercises need equipment outside "{2}"', missingCount, rex.length, profile?.name)}
            </div>
          </div>
        </div>
      )}

      {/* "Add exercise" heads the list (v1.3.11): with it under the last exercise, a long routine
        had to be scrolled to the bottom before anything could be added. */}
      <div className="row between plan-sec-h routine-ex-h">
        <h4 className="sec">{t('Exercises')}</h4>
        <Button size="sm" variant="tinted" icon="plus" data-tour="routine-add" onClick={() => addExerciseTo(r)}>
          {t('Add exercise')}
        </Button>
      </div>
      {rex.length ? (
        <div
          ref={reorder.listRef}
          onClickCapture={reorder.onClickCapture}
          className={'list routine-list' + (reorder.drag ? ' is-reordering' : '')}
        >
          {rex.map((e, i) => (
            <ExerciseRow key={i} ctx={ctx} e={e} i={i} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <div className="ico">
            <Icon name="dumbbell" />
          </div>
          {t('No exercises yet. Add your first one!')}
        </div>
      )}

      {/* Coverage of the routine as planned, so a gap shows up while you're building it
        rather than after a month of training around it. */}
      {rex.length > 0 && <SessionHits r={r} body={S.body} />}

      <div className="small dim row" style={{ margin: '10px 2px', gap: 5 }}>
        <Icon name="link" style={{ fontSize: 'var(--fs-footnote)' }} />
        {t('Tap the link button on an exercise to superset it with the one above. You’ll do them back-to-back.')}
      </div>
      <RoutineActions r={r} />
    </div>
  )
}

function RoutineHeader({ r }: { r: Routine }) {
  const nav = useNavigate()
  const fav = isFavRoutine(r)
  return (
    <div className="hdr">
      <button
        className="iconbtn"
        data-back="/plan"
        data-tour="routine-back"
        onClick={() => nav('/plan')}
        aria-label={t('Lift')}
      >
        <Icon name="chevronLeft" />
      </button>
      <div style={{ flex: 1, margin: '0 12px' }}>
        <input
          className="input"
          data-tour="routine-name"
          aria-label={t('Routine name')}
          defaultValue={r.name}
          style={{ fontWeight: 600, fontSize: 'var(--fs-title3)', letterSpacing: '-.021em' }}
          onChange={e =>
            editRoutine(r.id, routine => {
              routine.name = e.target.value.trim() || t('Routine')
            })
          }
        />
      </div>
      {/* The star (#327, lib/routine-favs.ts): a favourite leads Plan's list and the Start sheet. */}
      <button
        className={'iconbtn fav-btn' + (fav ? ' on' : '')}
        aria-pressed={fav}
        data-routine-fav
        aria-label={fav ? t('Remove from favourites') : t('Add to favourites')}
        onClick={() => {
          let on = false
          editGymRecords((s: State) => {
            on = toggleFavRoutine(s, r.id)
          })
          toast(on ? t('Starred. It leads your routines now.') : t('No longer a favourite.'))
        }}
      >
        <Icon name={fav ? 'starFill' : 'star'} />
      </button>
      <button
        className="iconbtn"
        aria-label={t('Pick an icon')}
        onClick={() =>
          glyphPicker(r.emoji, (g: string) =>
            editRoutine(r.id, routine => {
              routine.emoji = g
            })
          )
        }
      >
        <Icon name={glyphOf(r.emoji)} />
      </button>
    </div>
  )
}

/* Two controls that read alike and are not (issue #294). Progression picks how this routine's own
   targets move, and "No automatic progression" keeps them where they are. This switch decides
   whether the routine's workouts count at all: a deload routine's sessions open at its own numbers
   and are never the baseline the next regular session progresses from (session-start.ts,
   history.ts entryExcluded). */
function DeloadRow({ r }: { r: Routine }) {
  return (
    <Row
      icon="chartLineSlash"
      iconTint="var(--orange)"
      title={t('Deload routine')}
      subtitle={t('Its workouts do not count toward progression. They still show in history and statistics.')}
    >
      <Switch
        checked={r.excludeFromProgression === true}
        onChange={(v: boolean) =>
          editRoutine(r.id, routine => {
            if (v) routine.excludeFromProgression = true
            else delete routine.excludeFromProgression
          })
        }
      />
    </Row>
  )
}

// A unit between where the held one was and where it would land slides out of its way.
function shiftOf(d: DragView | null, isDragging: boolean, pos: number) {
  if (!d || isDragging) return 0
  const slot = d.slot ?? 0,
    source = d.source ?? 0,
    room = d.room ?? 0
  if (slot > source && pos > source && pos <= slot) return -room
  if (slot < source && pos >= slot && pos < source) return room
  return 0
}

function rowStyle(reorder: Reorder, isDragging: boolean, shift: number) {
  const d = reorder.drag
  if (reorder.quiet) return { transition: 'none' }
  if (isDragging) return { transform: `translate3d(0, ${d?.deltaY}px, 0)`, scale: '1.02' }
  if (d) return { transform: `translate3d(0, ${shift}px, 0)`, transition: `transform ${SLIDE_MS}ms ${EASE}` }
  return undefined
}

function ExerciseRow({ ctx, e, i }: { ctx: ListCtx; e: Slot; i: number }) {
  const { r, rex, reorder } = ctx
  // An unresolvable id is shown rather than skipped — hiding it left an entry you
  // could neither see nor delete, but that still turned up in the workout.
  const ex = exOr(e.id)
  const d = reorder.drag
  const isDragging = !!d && i >= (d.first ?? 0) && i <= (d.last ?? -1)
  const shift = shiftOf(d, isDragging, ctx.unitPos.get(i) ?? -1)
  const flipKey = e.id + '#' + rex.slice(0, i).filter(x => x.id === e.id).length
  const removeHere = () => removeRoutineExercise(r.id, i)
  // What the row's buttons are called (P4): the exercise, with its place in the routine when
  // the same exercise is in it twice, so no two rows share a "Move up".
  const rowName = rex.filter(x => x.id === e.id).length > 1 ? `${i + 1}. ${exerciseNameText(ex)}` : exerciseNameText(ex)
  const item = <ExerciseItem ctx={ctx} e={e} i={i} ex={ex} rowName={rowName} removeHere={removeHere} />
  return (
    <div
      data-routine-row
      data-ex-index={i}
      data-flip-key={flipKey}
      data-tour={i === 0 ? 'routine-ex' : undefined}
      className={'routine-drag-row' + (isDragging ? ' is-dragging' : '')}
      style={rowStyle(reorder, isDragging, shift)}
    >
      {ctx.unitFirst.has(i) && <GroupLabel ctx={ctx} i={i} />}
      {/* Swipe (v1.3.11, Settings → Swipe actions): toward the start takes the exercise out,
            with an Undo; nothing on the other side. The long press still picks the row up to
            reorder it (a press that has lifted keeps the swipe out), and the row's sheet keeps
            Remove for a keyboard. Rows are keyed by index, so the row shuts when the count changes. */}
      {ctx.swipe ? (
        <SwipeRow
          className="swrow-item"
          deleteLabel={t('Remove')}
          deleteName={t('Remove {0}', said(rowName))}
          deleteIcon="minus"
          closeKey={rex.length}
          canSwipe={() => !reorder.lifted()}
          onDelete={removeHere}
        >
          {item}
        </SwipeRow>
      ) : (
        item
      )}
    </div>
  )
}

// A tap anywhere on the row opens the exercise's sheet; its Remove is the keyboard's way
// to take it out. The row itself is no button (it holds the link and Move buttons, which a
// screen reader would lose inside one): the name is, a real <button> stretched over the row
// (.tap-main, card dismiss pass), with the rail's buttons above it, so pressing Move up
// neither opens the sheet nor fills the row. The long press treats it as the row
// (data-row-open, useRoutineReorder).
function openExercise(r: Routine, rex: Slot[], e: Slot, i: number, ex: Exercise, removeHere: () => void) {
  exConfigSheet(
    ex,
    e,
    (cfg: Partial<Slot>) =>
      editEx(r.id, x => {
        const c = x[i] as Slot
        x[i] = {
          id: c.id,
          sg: c.sg,
          ...(c.sg ? { sgName: c.sgName, sgRest: c.sgRest, ...(c.sgCircuit ? { sgCircuit: c.sgCircuit } : {}) } : {}),
          ...cfg
        }
        cleanupSg(x)
      }),
    removeHere,
    r,
    null,
    () => replaceSlot(r, rex, i),
    undefined,
    { backups: true }
  )
}

function ExerciseItem({
  ctx,
  e,
  i,
  ex,
  rowName,
  removeHere
}: {
  ctx: ListCtx
  e: Slot
  i: number
  ex: Exercise
  rowName: string
  removeHere: () => void
}) {
  const { S, r, rex, inSS, ssPos } = ctx
  const noEquip = ctx.profile && !exAvailable(S, ex)
  return (
    <div className={'item tap-host' + (inSS.has(i) ? ' in-ss' : '')}>
      {/* Shown on pointer devices only (index.css .routine-grip); the Move buttons and the
              long press stay the way in for a keyboard and a finger. */}
      <span className="routine-grip" data-drag-handle aria-hidden="true" title={t('Reorder exercises')}>
        <Icon name="grip" />
      </span>
      {ssPos.has(i) && (
        <span className="ss-pos" aria-label={t('Superset position {0}', ssPos.get(i))}>
          {ssPos.get(i)}
        </span>
      )}
      <Thumb ex={ex} />
      <button
        type="button"
        className="grow item-open tap-main"
        data-row-open
        aria-haspopup="dialog"
        onClick={() => openExercise(r, rex, e, i, ex, removeHere)}
      >
        <span className={`tt ${exerciseNameClass(ex)}`}>{exerciseNameFor(ex)}</span>
        <span className="ss">{exLine(viewTarget(S, e.id, e), exUnitOf(S, e.id), speedUnitOf(S))}</span>
        {!!e.note && (
          <span className="small dim" style={{ marginTop: 2 }}>
            {e.note}
          </span>
        )}
      </button>
      {noEquip && (
        <span
          className="tag"
          style={{ color: 'var(--orange-ink)', borderColor: 'var(--orange)' }}
          title={t('Needs {0}, which isn’t in your active profile', t(ex.eq ?? ''))}
        >
          <Icon name="warning" />
        </span>
      )}
      <MoveRail ctx={ctx} e={e} i={i} rowName={rowName} />
    </div>
  )
}

/* One rail (P4): the superset link beside the two move buttons, each a finger-sized target
   (index.css .re-rail). The first exercise has nothing above to link to, so its link cell stays
   empty and the arrows keep their place down the list. */
function MoveRail({ ctx, e, i, rowName }: { ctx: ListCtx; e: Slot; i: number; rowName: string }) {
  const { r, rex, inSS } = ctx
  const linkedPrev = i > 0 && e.sg && rex[i - 1]?.sg === e.sg
  // At a superset's edge an arrow takes the exercise out of it rather than past a neighbour.
  const leavesUp = inSS.has(i) && !linkedPrev
  const leavesDown = inSS.has(i) && rex[i + 1]?.sg !== e.sg
  return (
    <div className="re-rail">
      {i > 0 ? (
        <button
          className={'iconbtn re-link' + (linkedPrev ? ' on-ss' : '')}
          title={t('Superset with exercise above')}
          aria-label={nameIn(rowName, t('Superset with exercise above'))}
          aria-pressed={!!linkedPrev}
          onClick={() => toggleLinkAt(r.id, i)}
        >
          <Icon name="link" />
        </button>
      ) : (
        <span className="re-link" aria-hidden="true" />
      )}
      <button
        className="vh re-up"
        aria-label={t('Move {0} up', said(rowName))}
        title={leavesUp ? t('Move out of the superset') : t('Move up')}
        disabled={!moveRoutineEntry(rex, i, -1)}
        onClick={() => moveEntry(r.id, rex, i, -1)}
      >
        <Icon name="chevronUp" />
      </button>
      <button
        className="vh re-down"
        aria-label={t('Move {0} down', said(rowName))}
        title={leavesDown ? t('Move out of the superset') : t('Move down')}
        disabled={!moveRoutineEntry(rex, i, 1)}
        onClick={() => moveEntry(r.id, rex, i, 1)}
      >
        <Icon name="chevronDown" />
      </button>
    </div>
  )
}

function GroupLabel({ ctx, i }: { ctx: ListCtx; i: number }) {
  const { r, rex, unitOf } = ctx
  const u = unitOf.get(i) ?? []
  const meta = supersetMeta(rex, u)
  const circ = circuitOf(rex, u)
  const editSuperset = () => {
    const sg = rex[i]?.sg
    if (!sg) return
    supersetSheet({ ...meta, circuit: circ }, (m: GroupMeta) => saveGroup(r.id, sg, m), { single: u.length < 2 })
  }
  return (
    <button
      type="button"
      className="ss-label ss-label-btn"
      onClick={editSuperset}
      title={t('Name and rest of this superset')}
    >
      {circ ? (
        <>
          <Icon name="stopwatch" />
          <span className="ss-label-name">{meta.name ? `${meta.name} · ${circuitLine(circ)}` : circuitLine(circ)}</span>
        </>
      ) : (
        <>
          <Icon name="link" />
          <span className="ss-label-name">{meta.name || t('Superset')}</span>
          {meta.rest > 0 && <span className="dim">· {t('{0} rest after each round', fmtRest(meta.rest))}</span>}
        </>
      )}
      <Icon name="pencil" />
    </button>
  )
}

function SessionHits({ r, body }: { r: Routine; body: State['body'] }) {
  const load = loadOfRoutine(r)
  const { worked } = rankOf(load)
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <h2>{t('What this session hits')}</h2>
      <BodyMap load={load} body={body} hits={worked} />
      <div className="mchips">
        {worked.slice(0, 6).map(m => (
          <span key={m} className="mchip">
            {t(MUSCLE_NAME[m] ?? m)}
          </span>
        ))}
      </div>
    </div>
  )
}

/* The routine's own actions (P4): one grouped list instead of three stacked buttons, and Delete on
   its own below it, a red row that says what it removes. */
function RoutineActions({ r }: { r: Routine }) {
  const nav = useNavigate()
  return (
    <>
      <div className="sect-b re-acts">
        <button
          type="button"
          className="lrow tap"
          onClick={() => {
            const copy = copyRoutine(r, t('Copy'))
            editGymRecords((s: State) => {
              s.routines.push(copy)
            })
            nav('/plan/r/' + copy.id)
          }}
        >
          <Icon name="copy" className="re-act-i" />
          <span className="lrow-m">
            <span className="lrow-t">{t('Copy routine')}</span>
          </span>
        </button>
      </div>
      <div className="sect-b re-acts re-danger">
        <button
          type="button"
          className="lrow tap danger"
          onClick={() =>
            confirmSheet({
              title: t('Delete routine?'),
              message: t('“{0}” and its exercises will be removed.', r.name),
              confirmText: t('Delete'),
              danger: true,
              onConfirm: () => {
                editGymRecords((s: State) => {
                  deleteRoutine(s, r.id)
                })
                nav('/plan')
              }
            })
          }
        >
          <Icon name="trash" className="re-act-i" />
          <span className="lrow-m">
            <span className="lrow-t">{t('Delete routine')}</span>
            <span className="lrow-s">{t('“{0}” and its exercises will be removed.', r.name)}</span>
          </span>
        </button>
      </div>
    </>
  )
}
