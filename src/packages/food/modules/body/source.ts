// Where nutrition reads body data from. On its own, its own tables; served by the one API
// (docs/design/SYNC.md), the gym's records, which the host plugs in with useBodySource: the
// weigh-ins and the day note are the gym's, one of each, and nutrition only reads them.
import { and, asc, eq, gte, lte } from 'drizzle-orm'
import type { Db } from '@/db'
import { bodyWeights, dayNotes } from '@/db/schema'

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

const own: BodySource = {
  weights: (db, userId, from, to) =>
    db
      .select({ date: bodyWeights.date, weightKg: bodyWeights.weightKg })
      .from(bodyWeights)
      .where(and(eq(bodyWeights.userId, userId), gte(bodyWeights.date, from), lte(bodyWeights.date, to)))
      .orderBy(asc(bodyWeights.date)),
  note: async (db, userId, date) => {
    const [n] = await db.select({ text: dayNotes.text }).from(dayNotes).where(and(eq(dayNotes.userId, userId), eq(dayNotes.date, date)))
    return n?.text ?? null
  },
}

let current: BodySource = own

export const body = (): BodySource => current

/** The one API's gym records; null goes back to nutrition's own tables. */
export function useBodySource(source: BodySource | null) {
  current = source ?? own
}
