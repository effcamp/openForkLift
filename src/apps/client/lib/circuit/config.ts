// A group's clock as it is stored: on every member of the group (`sgCircuit`), cleaned on the way in.
import { timedModeById, timedModeOf } from './modes/index.ts'
import type { CircuitCfg, CircuitMember } from './types.ts'

/** A clean config, or null for anything that is not a circuit. Only the fields the mode reads. */
export function cleanCircuit(raw: unknown): CircuitCfg | null {
  if (!raw || typeof raw !== 'object') return null
  return timedModeOf(raw)?.clean(raw as Record<string, unknown>) ?? null
}

/** What a mode opens with when it is picked. */
export function defaultCircuit(id: string): CircuitCfg | null {
  const mode = timedModeById(id)
  return mode ? mode.clean(mode.start) : null
}

/** The circuit of the group around `unit` (indices into `list`), or null. `onTarget` for session entries. */
export function circuitOf(
  list: readonly (CircuitMember & { target?: CircuitMember | null })[] | null | undefined | readonly unknown[],
  unit: readonly number[] | null | undefined,
  { onTarget = false }: { onTarget?: boolean } = {}
): CircuitCfg | null {
  for (const idx of unit ?? []) {
    const item = list?.[idx] as (CircuitMember & { target?: CircuitMember | null }) | null | undefined
    const f = (onTarget ? item?.target : item) ?? {}
    const c = cleanCircuit(f.sgCircuit)
    if (c) return c
  }
  return null
}

/** Writes `cfg` onto every member of group `sg` in a routine's `ex` (null clears it). */
export function setCircuit<T extends readonly (CircuitMember | null | undefined)[] | null | undefined>(
  ex: T,
  sg: string | null | undefined,
  cfg: unknown
): T {
  const clean = cleanCircuit(cfg)
  for (const e of ex || []) {
    if (!e || !sg || e.sg !== sg) continue
    if (clean) e.sgCircuit = { ...clean }
    else delete e.sgCircuit
  }
  return ex
}

/**
 * Plan → routine → Routine type (views/RoutineEdit.tsx) puts every exercise into one group and gives
 * each as many sets as the clock has rounds. Before that, each exercise keeps what it was as a
 * regular routine (`preType`: its sets and its own superset), so picking Regular again gives the
 * routine back the way it was instead of eight sets of everything in one giant superset. Switching
 * from one type to another keeps the first copy. Mutates and returns `ex`.
 */
export function rememberRegular<T extends readonly (CircuitMember | null | undefined)[] | null | undefined>(ex: T): T {
  for (const e of ex || []) {
    if (!e || e.preType) continue
    e.preType = {
      sets: e.sets,
      sg: e.sg || null,
      ...(e.sgName ? { sgName: e.sgName } : {}),
      ...(e.sgRest ? { sgRest: e.sgRest } : {})
    }
  }
  return ex
}
/** Back to a regular routine: the clock off, each exercise's own sets and superset back. An exercise
 *  added while it ran on the clock leaves the routine's group. The caller tidies the groups. */
export function restoreRegular<T extends readonly (CircuitMember | null | undefined)[] | null | undefined>(ex: T): T {
  const typeSg = new Set((ex || []).filter(e => e?.sgCircuit && e.sg).map(e => e?.sg))
  for (const e of ex || []) {
    if (!e) continue
    delete e.sgCircuit
    const was = e.preType as { sets?: unknown; sg?: string | null; sgName?: string; sgRest?: number } | null | undefined
    delete e.preType
    if (!was || typeof was !== 'object') {
      if (typeSg.has(e.sg)) {
        delete e.sg
        delete e.sgName
        delete e.sgRest
      }
      continue
    }
    if (Number(was.sets) > 0) e.sets = was.sets
    if (was.sg) e.sg = was.sg
    else delete e.sg
    if (was.sgName) e.sgName = was.sgName
    else delete e.sgName
    if (was.sgRest) e.sgRest = was.sgRest
    else delete e.sgRest
  }
  return ex
}

/** How many rows each station needs before the run starts (AMRAP grows them as it goes). */
export const roundsPerStation = (cfg: CircuitCfg | null | undefined, stations: number): number =>
  cfg ? (timedModeOf(cfg)?.rowsPerStation(cfg, Math.max(1, stations || 1)) ?? 0) : 0
