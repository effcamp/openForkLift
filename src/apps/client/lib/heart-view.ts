// What was picked on the heart rate page, so that the way back from one of its days lands on it again (issue #617).
// Coming from Stats the page starts anew.
import type { PeriodKind } from '@forklift/core/heart-zones'

interface HeartView {
  kind: PeriodKind
  /** The first day of the week or month picked, or null for the latest. */
  from: string | null
  /** The days back the resting heart rate goes, 0 for all. */
  resting: number
}
const ANEW: HeartView = { kind: 'week', from: null, resting: 365 }
let view = ANEW

export const heartView = (): HeartView => view
export const keepHeartView = (picked: Partial<HeartView>): void => {
  view = { ...view, ...picked }
}
export const forgetHeartView = (): void => {
  view = ANEW
}
