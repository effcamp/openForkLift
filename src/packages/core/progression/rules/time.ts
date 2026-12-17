import { deloadTo } from '../steps.ts'
import type { ProgressionRule } from '../types.ts'

/** Seconds a hold backs off in. */
const SEC_GRID = 5

export const time: ProgressionRule = {
  id: 'time',
  name: 'Add time',
  description: 'Hold every set for the full duration and the target goes up.',
  modes: ['time'],
  deloadAfter: 3,
  restart: ({ cfg, last }, { held, newWeight }) => ({
    ...(newWeight ? held : {}),
    sec: cfg.sec || last.goal || undefined
  }),
  next({ cfg, last, inc, stalls, deloadAt, policy }) {
    const goal = last.goal || cfg.sec
    if (last.ok)
      return {
        policy,
        kind: 'up',
        sec: (goal || 0) + inc,
        why: ['Held every set for the full time. Target goes up by {0}s.', inc]
      }
    if (stalls < deloadAt)
      return { policy, kind: 'hold', sec: goal, why: ['Came up short last time. Same target again.'] }
    const sec = deloadTo(goal || 0, SEC_GRID)
    return {
      policy,
      kind: 'deload',
      sec,
      why: ['Short {0} sessions in a row. Back off to {1}s and build up again.', stalls, sec]
    }
  }
}
