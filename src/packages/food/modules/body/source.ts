// Where nutrition reads body data from: the gym's records, which the API plugs in with useBodySource
// (services/api/nutrition.ts). The weigh-ins and the day note are the gym's, and nutrition only reads
// them. Without them (a job, a test) there are none.
import type { Db } from '@/db'

export interface BodySource {
  /** The weight of each day in the range (both ends included), in kg, oldest first. */
  weights(db: Db, userId: string, from: string, to: string): Promise<{ date: string; weightKg: number }[]>
  /** The scale's body fat of each day in the range, in %, oldest first. Only the gym's records have it. */
  fat?(db: Db, userId: string, from: string, to: string): Promise<{ date: string; pct: number }[]>
  /** The day's note, or null. */
  note(db: Db, userId: string, date: string): Promise<string | null>
  /** What the gym's profile says about the body (each null when unset). With it, these are the
   *  ones that count: the goal weight is the gym's, and so are sex, birth year and height. */
  profile?(db: Db, userId: string): Promise<BodyProfile>
}

export interface BodyProfile {
  sex: 'male' | 'female' | null
  birthYear: number | null
  heightCm: number | null
  goalKg: number | null
}

const none: BodySource = { weights: () => Promise.resolve([]), note: () => Promise.resolve(null) }

let current: BodySource = none

export const body = (): BodySource => current

/** The gym's records, from the API; null for none. */
export function useBodySource(source: BodySource | null) {
  current = source ?? none
}
