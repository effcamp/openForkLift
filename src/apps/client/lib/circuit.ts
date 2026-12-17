// Circuits, AMRAP, EMOM and intervals (#560, #725, #765): a group of exercises that runs on the
// clock instead of set by set. Pure and framework-free, so the timing rules are tested here and
// the player (components/CircuitPlayer.tsx, store/useCircuit.ts) only shows what this decides.
//
// Where it lives: on the members of a group, like a superset's name and rest (core/superset-meta.ts):
// every member of group `sg` carries the same `sgCircuit` ({ mode, rounds, ... }), so a reorder,
// a copy or the routine copied into a session keeps it with no second structure. A group of one is
// allowed for a circuit (a one-exercise EMOM is the most common EMOM there is), core/history.ts
// cleanupSg leaves its tag alone. The superset's own `sgRest` is the rest between rounds.
//
// Each mode (circuit, AMRAP, EMOM, intervals, the run/walk program) is an object in a file of its own
// in circuit/modes/; the rest of circuit/ is the same for all of them. docs/design/TIMED_MODES.md.
//
// The run is a list of steps (get ready, work, rest), each fixed in length or open (until Done).
// A step that ends by the clock hands over at its end time, never at the tick that noticed it, so
// a phone that was locked for three minutes wakes up exactly where the clock is.
export type * from './circuit/types.ts'
export { TIMED_MODES, timedModeById, timedModeOf } from './circuit/modes/index.ts'
export { RUNWALK, RUNWALK_SESSIONS, RUNWALK_WARM } from './circuit/modes/runwalk.ts'
export * from './circuit/config.ts'
export * from './circuit/session.ts'
export * from './circuit/steps.ts'
export * from './circuit/run.ts'
export * from './circuit/result.ts'
export * from './circuit/program.ts'
export * from './circuit/lock.ts'
export * from './circuit/offered.ts'
