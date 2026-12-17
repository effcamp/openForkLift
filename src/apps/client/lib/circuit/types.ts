// What the timed modes, the clock and the player pass to each other. The modes themselves are in
// modes/, each in a file of its own.
import type { Times } from '../duration.ts'

export type CircuitMode = 'circuit' | 'amrap' | 'emom' | 'intervals'
/** A group's clock, as stored on its members (`sgCircuit`): only the fields its mode reads. */
export type CircuitCfg =
  | { mode: 'circuit'; rounds: number; gap: number }
  | { mode: 'amrap'; cap: number }
  | { mode: 'emom'; every: number; count: number }
  | { mode: 'intervals'; work: number; rest: number; rounds: number; program?: 'runwalk'; level?: number; n?: number }
/** A run's copy: the group's rest between rounds goes with it. */
export type RunCfg = CircuitCfg & { roundRest?: number }
/** The copy of one mode. */
export type CfgOf<M extends CircuitMode> = Extract<RunCfg, { mode: M }>

/** A routine exercise or a session entry's target, as far as the clock reads and writes it. */
export interface CircuitMember {
  sg?: string | null
  sgName?: string
  sgRest?: number
  sgCircuit?: unknown
  sets?: unknown
  preType?: unknown
  [key: string]: unknown
}
/** What one station asks for in one round. */
export interface Station {
  idx: number
  id: string | undefined
  mode: string
  reps: number
  w: number
  sec: number
  m: number
  base: number
  side?: 'L' | 'R'
  slot: number
  slots: number
  /** After the left side of a per-side hold: the pause before the right. */
  afterRest?: number
}
/** One step of a run: get ready, a station's work, or a rest. `sec` null for an open step. */
export interface Step {
  k: 'prep' | 'work' | 'rest'
  m: number
  r: number
  sec: number | null
  emom?: true
  /** The side of a per-side station's work; true on the pause between the sides. */
  side?: 'L' | 'R' | true
  round?: boolean
  warm?: true
}
/** One station's work in a round, as the run logged it. */
export interface RunLogEntry {
  i: number
  m: number
  r: number
  from: number
  to: number
  reps: number
  w?: number
  skipped?: true
}
export interface Run {
  v: 1
  wid: string | null
  sg: string | null
  unit: number[]
  cfg: RunCfg
  stations: Station[]
  i: number
  at: number
  startedAt: number
  paused: number | null
  capEndsAt: number | null
  split: number | null
  log: RunLogEntry[]
  ended: 'done' | 'cap' | 'stopped' | null
  endedAt?: number
  workFrom?: number
  partial?: { m: number; r: number } | null
  /** What you changed on the player, per station; a run kept from before it has none. */
  adj?: Record<number, { reps?: number; w?: number } | undefined>
}
/** What a tick, a Done or a Skip set off, for the player and the sounds. */
export interface RunEvent {
  type: 'step' | 'end' | 'work' | 'skip' | 'split'
  at?: number
  reason?: 'done' | 'cap' | 'stopped'
  step?: Step
  i?: number
  m?: number
  r?: number
  from?: number
  to?: number
  reps?: number
  w?: number
  skipped?: true
  sec?: number
}

/** The numbers a mode's settings can hold. */
export type CircuitField = 'rounds' | 'gap' | 'cap' | 'every' | 'count' | 'work' | 'rest' | 'level'
/** One of a mode's numbers: its range, and its row in the settings sheet (sheets/SupersetSheet.tsx). */
export interface ModeField {
  title: string
  icon: string
  min: number
  max: number
  /** What a saved config without a usable number reads as. */
  fallback: number
  /** The picker's times, when the number is a length in seconds; without them it is a count. */
  times?: Times
}
/** How a finished run is scored, and compared with the last one. */
export type Scoring =
  /** Full rounds plus the reps of the round you were in. */
  | 'reps'
  /** Rounds done, and how long each took. */
  | 'rounds'
  /** The clock decides how long it takes, so only its length says something. */
  | 'clock'

/**
 * One way to run a group on the clock: everything that is its own, and nothing about the others.
 * The clock (run.ts) starts, pauses, logs and ends every mode the same way and asks the mode which
 * step comes when. docs/design/TIMED_MODES.md has how to add one.
 */
export interface TimedMode<C extends RunCfg = RunCfg> {
  /** What the pickers and the profile call it. A program has an id of its own (`runwalk`). */
  id: string
  name: string
  /** What it is for, under its name in the picker. */
  hint: string
  /** What it opens with when it is picked, before `clean`. */
  start: Readonly<Record<string, unknown>>
  /** A saved config with every number in range, and only this mode's fields. */
  clean(raw: Readonly<Record<string, unknown>>): C
  /** The numbers you set, in the order the sheet shows them. */
  fields: Partial<Record<CircuitField, ModeField>>
  /** The rest after each round is used too. */
  roundRest?: boolean
  /** A line under the numbers that says what they come to. */
  note?(cfg: C): { title: string; subtitle: string }
  /** The plan in a few words, after the name: "every 1:00, 10 times". */
  plan(cfg: C): string
  /** Rows each station needs before the run starts. */
  rowsPerStation(cfg: C, stations: number): number
  /** How many steps there are after get ready; Infinity when only the cap ends it. */
  stepCount(cfg: C, stations: readonly Partial<Station>[]): number
  /** Step `i`, counted from the first one after get ready. Never asked past the last. */
  step(cfg: C, stations: readonly Station[], i: number): Step
  /** The time cap in seconds, counted from the first work step. */
  cap?(cfg: C): number
  /** A timed station runs for its own length; otherwise the mode decides how long everything lasts. */
  ownTimes: boolean
  scoring: Scoring
  /** The player's counter, when it is not "Round 2 of 5". */
  counter?(cfg: C, step: Pick<Step, 'r' | 'm'>, stations: number): string
  /** A program: its settings after a session that was finished as planned. */
  advance?(cfg: C): C
  /** The exercise it starts with in an empty routine. */
  startsWith?: string
}
