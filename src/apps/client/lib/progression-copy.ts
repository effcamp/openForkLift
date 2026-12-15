import { POLICY_NAME, type Why } from '@forklift/core/progression'

/** A prescription (core/progression.ts), a programme's target (core/programmes.ts) or a deload week's (core/deload-cycle.ts). */
export interface GuidedPlan {
  kind?: string
  policy?: string
  why?: Why
  /** A programme's own prescription for the exercise (core/programmes.ts), its effort aim among it. */
  prog?: { rpe?: number | null; [key: string]: unknown } | null
}

export interface Guidance {
  policyLabel: string
  why: Why
  prog?: GuidedPlan['prog']
}

/**
 * Presentation-only view of a progression result. The engine remains the source of truth for
 * both the outcome and its explanation; this helper only makes the policy behind that result
 * explicit in the workout guidance.
 */
export function progressionGuidance(plan: GuidedPlan | null | undefined): Guidance | null {
  // A running programme's target (core/programmes.ts) explains itself, whatever the policy.
  if (plan?.kind === 'programme' && plan.why)
    return { policyLabel: 'Programme', why: plan.why, prog: plan.prog || null }
  // A deload week of your own (core/deload-cycle.ts) says so, whatever the policy.
  if (plan?.kind === 'deloadweek' && plan.why)
    return { policyLabel: 'Deload week', why: plan.why, prog: plan.prog || null }
  if (!plan?.why || plan.kind === 'off' || plan.policy === 'off') return null
  const policyLabel = plan.policy ? POLICY_NAME[plan.policy] : undefined
  if (!policyLabel) return null
  return { policyLabel, why: plan.why }
}
