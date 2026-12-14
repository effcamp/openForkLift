// Formatting glue between lib helpers (which speak {0}/{1} templates) and the JSON returned
// to the LLM.
import { MUSCLE_NAME, MUSCLES } from '../../frontend/src/lib/muscles.js'
import { modeOf, fmtSec, setLabel } from '../../frontend/src/lib/history.js'
import { POLICY_NAME } from '../../frontend/src/lib/progression.js'
import { isPyramid, pyramidLabel } from '../../frontend/src/lib/pyramid.ts'
import { fmtDate, fmtNum, fmtDur } from '../../frontend/src/lib/format.ts'
import { t } from './i18n.ts'
import type { RoutineSlot } from '../../frontend/src/types/model.ts'

/** A routine slot with the plan fields the tools read (lib/routine-write.js writes them). */
export interface Slot extends RoutineSlot {
  weight?: number | null
  min?: number
  speed?: number
  incline?: number | null
  pyramid?: unknown
  pyramidRest?: unknown
  pyramidWeight?: unknown
  repsMax?: number | null
  inc?: number | null
  deloadFactor?: number | null
  restSec?: number
  prog?: string | null
  sg?: string | number | null
}

// Apply {0},{1},… substitutions to the template strings the lib returns.
export function fmt(template: string, args?: readonly unknown[]) {
  let v = template
  const list = args ?? []
  for (let i = 0; i < list.length; i++) v = v.replaceAll('{' + i + '}', String(list[i]))
  return v
}

export { setLabel }

export function exLine(cfg: Slot, unit: string) {
  const mode = modeOf(cfg)
  const n = cfg.sets || 1
  const load = cfg.weight ? ' · ' + fmtNum(cfg.weight) + ' ' + unit : ''
  if (mode === 'cardio') return `${n} × ${cfg.min || 20} min @ ${fmtNum(cfg.speed || 8)} km/h`
  if (mode === 'time') return `${n} × ${fmtSec(cfg.sec || 45)}${load}`
  // Pyramid sets read as their per-set targets, the way the app shows them ("12 · 8 · 6 · Max · 12").
  if (isPyramid(cfg)) return pyramidLabel(cfg.pyramid)
  // A double-progression range is stored as its top (`reps`) and bottom (`repsMin`); it reads
  // as the range, the way the app's routine editor shows it ("3 × 8–12").
  const reps =
    cfg.repsMin !== undefined && cfg.reps !== undefined && cfg.repsMin > 0 && cfg.repsMin < cfg.reps
      ? `${cfg.repsMin}–${cfg.reps}`
      : `${cfg.reps}`
  // Triple progression's set range reads the same way ("3–5 × 8–12").
  const sets = cfg.setsMax !== undefined && cfg.setsMax > n ? `${n}–${cfg.setsMax}` : n
  return `${sets} × ${reps}${load}`
}

export function muscleName(slug: string): string {
  return t('muscle_names')[slug] || (MUSCLE_NAME as Record<string, string | undefined>)[slug] || slug
}

export function policyName(policy: string): string {
  return t('policy_names')[policy] || (POLICY_NAME as Record<string, string | undefined>)[policy] || policy
}

export function friendlyDate(iso: string | null | undefined): string | null {
  if (!iso) return null
  return fmtDate(iso)
}

export function friendlyDuration(ms: number | null | undefined): string | null {
  return ms ? fmtDur(ms) : null
}

export function ratio(done: number, total: number) {
  return `${done}/${total}`
}

export function muscleOrder() {
  return MUSCLES.slice()
}
