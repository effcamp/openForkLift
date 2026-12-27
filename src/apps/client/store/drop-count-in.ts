import { useUI } from './useUI.ts'

/**
 * Ends a count-in before the sets it goes by change place: any, or only one for exercise `idx`. Call what it answers
 * once they have: in a chain of holds that start by themselves, the one that is next now counts in.
 */
export function dropCountIn(idx?: number): () => void {
  const { countIn, stopCountIn, autoAfterRest } = useUI.getState()
  if (!countIn || (idx != null && countIn.owner.idx !== idx)) return () => {}
  stopCountIn()
  return () => void autoAfterRest()
}
