// The heart rate read last, as the server counted it, kept on this phone so that its pages open at once and still say
// something without a connection (lib/heart-zones.ts). Health data, so: only on the phone, never in a browser that
// others may use, only for the account it is of and until that signs out, and never in the profile, a backup or a report.
import * as z from 'zod/mini'
import { MOBILE } from './mobile.ts'
import { parseAs } from './stored.ts'
import type { AppRouterOutputs } from './trpc.ts'

export type HeartAbout = AppRouterOutputs['health']['heart']
export type HeartDays = AppRouterOutputs['health']['heartDays']
export type HeartDayGraph = AppRouterOutputs['health']['heartDay']
export interface Kept<T> {
  /** When it was read, ms. */
  at: number
  data: T
}
interface File {
  user: string
  about?: Kept<HeartAbout>
  /** What the months were counted with. */
  limits?: number[]
  months: Record<string, Kept<HeartDays>>
  days: Record<string, Kept<HeartDayGraph>>
}

const KEY = 'forklift_heart'
// A year of months, and the days looked at last.
const MOST = { months: 14, days: 5 }
const three = z.array(z.number()).check(z.length(3))
const kept = <T extends z.core.$ZodType>(data: T) => z.object({ at: z.number(), data })
const shape = z.object({
  user: z.string(),
  about: z.optional(
    kept(
      z.looseObject({
        resting: z.nullable(z.number()),
        first: z.nullable(z.string()),
        lastUpload: z.nullable(z.number())
      })
    )
  ),
  limits: z.optional(three),
  months: z.record(
    z.string(),
    kept(
      z.array(
        z.looseObject({
          day: z.string(),
          measured: z.number(),
          minutes: z.object({ lifting: three, activity: three, rest: three })
        })
      )
    )
  ),
  days: z.record(
    z.string(),
    kept(
      z.looseObject({
        start: z.number(),
        end: z.number(),
        zones: z.array(z.looseObject({})),
        minutes: z.array(z.number()),
        bpm: z.array(z.number()),
        spans: z.array(z.looseObject({})),
        marks: z.array(z.looseObject({}))
      })
    )
  )
})

let file: File | null | undefined
const empty = (user: string): File => ({ user, months: {}, days: {} })
/** This account's copy. Another one's is not read, and goes with the first thing kept. */
function of(user: string): File {
  if (file === undefined) {
    try {
      file = MOBILE ? (parseAs(shape, localStorage.getItem(KEY)) as File | null) : null
    } catch {
      file = null
    }
  }
  return file?.user === user ? file : empty(user)
}
function save(next: File): void {
  if (!MOBILE) return
  file = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* full: it is only a copy */
  }
}
const newest = <T>(all: Record<string, Kept<T>>, most: number, by: (key: string, at: number) => number | string) =>
  Object.fromEntries(
    Object.entries(all)
      .sort(([a, x], [b, y]) => (by(a, x.at) < by(b, y.at) ? 1 : -1))
      .slice(0, most)
  )
const same = (a: readonly number[] | undefined, b: readonly number[]) => a?.join() === b.join()

export const keptAbout = (user: string) => of(user).about
export const keepAbout = (user: string, data: HeartAbout) => save({ ...of(user), about: { at: Date.now(), data } })

/** A month as it was counted with these limits; one counted with others is no copy of it. */
export const keptMonth = (user: string, limits: readonly number[], month: string) =>
  same(of(user).limits, limits) ? of(user).months[month] : undefined
export function keepMonth(user: string, limits: readonly number[], month: string, data: HeartDays): void {
  const was = of(user)
  const months = { ...(same(was.limits, limits) ? was.months : {}), [month]: { at: Date.now(), data } }
  save({ ...was, limits: [...limits], months: newest(months, MOST.months, key => key) })
}

export const keptGraph = (user: string, day: string) => of(user).days[day]
export function keepGraph(user: string, day: string, data: HeartDayGraph): void {
  const was = of(user)
  save({ ...was, days: newest({ ...was.days, [day]: { at: Date.now(), data } }, MOST.days, (_, at) => at) })
}

/** With the account that leaves this phone. */
export function forgetHeart(): void {
  file = undefined
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* no storage, so no copy */
  }
}
/** Tests start from what is in storage. */
export const _rereadHeart = (): void => {
  file = undefined
}
