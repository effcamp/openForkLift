import { t } from '@forklift/core/i18n'
import { effortOf, setsRepsOf } from '@forklift/core/history'
import { fmtNum } from '@forklift/core/format'
import { isPyramid, pyramidLabel } from '@forklift/core/pyramid'
import { rpeAs } from '@forklift/core/programmes'
import { rpeTargetOf } from '@forklift/core/effort-target'
import type { ExCfg, State } from '@forklift/core/model'
import type { Block } from './block.ts'

/** An effort in the scale the profile rates sets in: "RPE 8", or "RIR 2". */
export function effortText(S: State, rpe: number): string {
  const rated = rpeAs(rpe, effortOf(S))
  return `${rated.k} ${fmtNum(rated.v)}`
}

// Today's reps or seconds are what the plan asks for.
function asPlanned(today: ExCfg, planned: ExCfg, mode: string): boolean {
  if (mode === 'time') return today.sec == null || today.sec === planned.sec
  if (today.reps == null) return true
  const { repsMin = 0, reps = 0 } = planned
  return repsMin > 0 ? today.reps >= repsMin && today.reps <= reps : today.reps === planned.reps
}

// Why today's rows open somewhere else than the plan: progression moved the sets or reps (a bodyweight
// climb, a deload, an added set), or they carry last session's reps.
function todayNote({ entry, mode }: Block, today: ExCfg, planned: ExCfg): string | null {
  const sets = today.sets || planned.sets || 1
  if (sets !== (planned.sets || 1) || !asPlanned(today, planned, mode))
    return t('today {0}', setsRepsOf({ mode, sets, reps: today.reps, sec: today.sec, m: today.m }))
  return entry.carried ? t('reps from your last session') : null
}

/**
 * The plan this exercise was built from (issue #275), on one quiet line: the routine's "2 × 10" is what the
 * rows are measured against. An entry built before plans were stamped, and a freestyle one, has none.
 */
export function PlanLine({ b }: { b: Block }) {
  const { S, entry, cfg, mode } = b
  const planned = mode === 'cardio' ? null : entry.planned
  if (!planned) return null
  const today = entry.target ?? {}
  // A pyramid reads as its targets, as on the routine row: "12 · 8 · 6 · Max · 12", never the set count
  // times the first target (#367). Its rows are the plan; nothing moves them.
  if (isPyramid(today)) return <span className="small dim planline">{t('Plan: {0}', pyramidLabel(today.pyramid))}</span>
  const aim = rpeTargetOf(cfg)
  const plan = setsRepsOf({
    // A session stamped before `planned` kept a carry's metres: today's, not the 20 m default.
    ...(mode === 'distance' && (today.m ?? 0) > 0 ? { m: today.m } : {}),
    ...planned,
    ...(today.backoffSets ? { id: entry.id, backoffSets: today.backoffSets } : {}),
    mode
  })
  const parts = [
    t('Plan: {0}', plan),
    aim != null && !entry.easy && t('aim for {0}', effortText(S, aim)),
    todayNote(b, today, planned)
  ]
  return <span className="small dim planline">{parts.filter(Boolean).join(' · ')}</span>
}
