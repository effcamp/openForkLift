import { BALANCE_STATUSES } from './structuralBalanceTemplates.ts'

// Status -> UI label/severity (0 = best). Kept as a tiny boundary selector so the view and its
// tests can't drift from the engine's status values, same rationale as fatigueStateOf() in
// recovery-view.ts.
// `needsAnchor` (computeBalance): a lift that is logged but has no anchor lift to be held
// against is not scored, which is not the same as having no data.
export function balanceStatusView(status: unknown, needsAnchor: boolean = false): { label: string; severity: number } {
  if (needsAnchor && status === BALANCE_STATUSES.NO_DATA) return { label: 'Not scored', severity: 3 }
  switch (status) {
    case BALANCE_STATUSES.BALANCED:
      return { label: 'Balanced', severity: 0 }
    case BALANCE_STATUSES.BORDERLINE:
      return { label: 'Borderline', severity: 1 }
    case BALANCE_STATUSES.WEAK:
      return { label: 'Weak', severity: 2 }
    default:
      return { label: 'No data', severity: 3 }
  }
}
