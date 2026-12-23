// The open workout as its screen reads it, and what it hands each exercise's block.
import { useStore, type StoreState } from '../../store/useStore.ts'
import type { StoreApi, UseBoundStore } from 'zustand'
import type { MenuItem } from '../../sheets/MenuSheet.tsx'
import type { GuidedPlan } from '../../lib/progression-copy.ts'
import type { EffortKind } from '@forklift/core/history'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import type { Side } from '@forklift/core/workout-model'

/** A side of a per-side set, or both at once where one row stands for the two. */
export type Sides = Side | 'both'
/** The side a row's numbers are read from: they are the same on both when it stands for the two. */
export const sideKey = (side: Sides): Side => (side === 'both' ? 'L' : side)
export const sidesIn = (side: Sides): Side[] => (side === 'both' ? ['L', 'R'] : [side])

/** One exercise of the open workout. */
export type LiveEntry = Entry & {
  rid?: string
  noProg?: boolean
  occurrenceId?: string
  /** What progression decided for this session (core/progression.ts), a ladder's next rung among it. */
  plan?: (GuidedPlan & { next?: string; typed?: boolean; prog?: { deload?: unknown } | null }) | null
  /** Rows set for this one workout by a coach or planner (core/session-targets.ts). */
  sessionTarget?: { by?: string } | null
  /** The reps came from the last session. */
  carried?: boolean
}
/** The open workout: which exercise is current, and its exercises. */
export type Active = Workout & { cur: number; entries: LiveEntry[] }
/** The profile while a workout is open, as the screen's updates see it. */
export type Live = State & { active: Active }
/**
 * The profile store as the open workout reads it. Its parts are on screen only while a workout is open
 * (the route shows StartChooser otherwise, which reads the plain copy), so `active` is there.
 */
export type LiveStore = Omit<StoreState, 'S' | 'update'> & {
  S: Live
  update: (fn: (s: Live) => void, push?: boolean) => void
}
export const useLiveStore = useStore as unknown as UseBoundStore<StoreApi<LiveStore>>
/** Told when a tick moved the workout on (the unit it finished, if it did). */
export type FocusProgress = (p: { unitDone?: boolean }) => void
/** What the screen hands one exercise's block: its index, and what its buttons do. */
export interface BlockProps {
  entryIdx: number
  compact?: boolean
  listed?: boolean
  editing?: boolean
  onToggle: (i: number, onFocusProgress?: FocusProgress) => void
  onToggleSide: (i: number, side: Side, onFocusProgress?: FocusProgress) => void
  onField: (i: number, f: string, v: unknown) => void
  onAddSet: () => void
  onRemoveSet: () => void
  onAddWarmup: () => void
  onKeepWarmups: (() => void) | null
  /** They are kept as the weights they are, not as a share of the work weight. */
  keptAsWeights: boolean
  onRemoveSetAt?: (i: number) => void
  onCopySetAt?: (i: number) => void
  onStartTimed: (i: number, onFocusProgress?: FocusProgress) => void
  /** The menu's lines about supersets, for the workout as it stands when the menu opens (screen/supersets.ts). */
  supersetItems: () => MenuItem[]
  onSetRowRef?: (i: number, el: HTMLElement | null) => void
  onProgressionSettings: (() => void) | null
  onRest: (() => void) | null
  onNoProg: ((on: boolean) => void) | null
  routineUpdate: { sub: string; run: () => void } | null
  /** Skips the exercise for today; null when nothing of it is open. */
  onSkip?: (() => void) | null
  onSwap: () => void
  onSwapBackup: (id: string) => void
  onMoveUp: () => void
  onMoveDown: () => void
  canMoveUp: boolean
  canMoveDown: boolean
  onRemoveExercise: () => void
  busy: boolean
}
/** A set row's column: the field it edits, its stepper, and how its number is shown and stored. */
export interface Col {
  f: string
  hd: string
  step?: number
  dec?: boolean
  opt?: boolean
  /** The effort scale, for the effort column (a picker, not a stepper). */
  eff?: EffortKind
  view?: (v: number) => number
  store?: (v: number) => number | null
  get?: (s: SetRow) => number | undefined
}
