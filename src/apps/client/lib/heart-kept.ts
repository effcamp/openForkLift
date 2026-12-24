// The heart rate read last, as the server counted it, kept on this phone so that its pages open at once and still say
// something without a connection (lib/heart-zones.ts). Health data, so: only on the phone, never in a browser that
// others may use, only for the account it is of and until that signs out, and never in the profile, a backup or a
// report. It is a file of its own, which Android's backups leave out (backup_rules.xml).
import * as z from 'zod/mini'
import { useSyncExternalStore } from 'react'
import { MOBILE, readJsonFile, saveJsonFile } from './mobile.ts'
import { dropFile } from './save-file.ts'
import type { AppRouterOutputs } from './trpc.ts'

export type HeartAbout = AppRouterOutputs['health']['heart']
export type HeartDays = AppRouterOutputs['health']['heartDays']
export type HeartDayGraph = AppRouterOutputs['health']['heartDay']
export type HeartResting = AppRouterOutputs['health']['heartResting']
export type HeartOver = AppRouterOutputs['health']['heartLine']
export interface Kept<T> {
  /** When it was read, ms. */
  at: number
  data: T
}
interface File {
  user: string
  about?: Kept<HeartAbout>
  /** The resting heart rate of every day. */
  resting?: Kept<HeartResting>
  /** The year of birth, when only the food setup knows it. */
  born?: number
  /** Each with the limits it was counted with. */
  months: Record<string, Kept<HeartDays> & { limits: number[] }>
  days: Record<string, Kept<HeartDayGraph>>
  /** The workouts looked at last, by when they were. */
  lines?: Record<string, Kept<HeartOver>>
}

const FILE = 'forklift-heart.json'
// A year of months, and the days looked at last.
const MOST = { months: 14, days: 5, lines: 20 }
const three = z.array(z.number()).check(z.length(3))
const kept = <T extends z.core.$ZodType>(data: T) => z.object({ at: z.number(), data })
const month = z.array(
  z.looseObject({
    day: z.string(),
    measured: z.number(),
    minutes: z.object({ lifting: three, activity: three, rest: three })
  })
)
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
  resting: z.optional(
    kept(
      z.looseObject({
        apps: z.array(z.string()),
        day: z.array(z.string()),
        bpm: z.array(z.number()),
        app: z.array(z.number())
      })
    )
  ),
  born: z.optional(z.number()),
  months: z.record(z.string(), z.object({ at: z.number(), data: month, limits: three })),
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
  ),
  lines: z.optional(
    z.record(
      z.string(),
      kept(
        z.looseObject({
          step: z.number(),
          at: z.array(z.number()),
          bpm: z.array(z.number()),
          average: z.nullable(z.number()),
          highest: z.nullable(z.number())
        })
      )
    )
  )
})

let file: File | null = null
// In a browser there is nothing to wait for.
let ready = !MOBILE
let loading: Promise<void> | null = null
const waiting = new Set<() => void>()
const done = () => {
  ready = true
  for (const tell of waiting) tell()
}
async function read(): Promise<void> {
  const raw = await readJsonFile(FILE)
  // Signed out meanwhile: it is gone.
  if (ready) return
  const checked = shape.safeParse(raw)
  file = checked.success ? (checked.data as File) : null
  done()
}
/** Reads the copy, once. */
export function loadHeart(): Promise<void> {
  if (ready) return Promise.resolve()
  loading ??= read()
  return loading
}
/** Whether the copy has been read: what is asked for before that would miss it. */
export const useHeartRead = (): boolean =>
  useSyncExternalStore(
    tell => {
      waiting.add(tell)
      void loadHeart()
      return () => waiting.delete(tell)
    },
    () => ready
  )
const empty = (user: string): File => ({ user, months: {}, days: {} })
/** This account's copy. Another one's is not read, and goes with the first thing kept. */
const of = (user: string): File => (file?.user === user ? file : empty(user))
function save(next: File): void {
  if (!MOBILE) return
  file = next
  // One that could not be written is only a copy.
  void saveJsonFile(FILE, next)
}
const newest = <T extends { at: number }>(
  all: Record<string, T>,
  most: number,
  by: (key: string, at: number) => number | string
) =>
  Object.fromEntries(
    Object.entries(all)
      .sort(([a, x], [b, y]) => (by(a, x.at) < by(b, y.at) ? 1 : -1))
      .slice(0, most)
  )
const same = (a: readonly number[], b: readonly number[]) => a.join() === b.join()

export const keptAbout = (user: string) => of(user).about
export const keepAbout = (user: string, data: HeartAbout) => save({ ...of(user), about: { at: Date.now(), data } })

export const keptResting = (user: string) => of(user).resting
export const keepResting = (user: string, data: HeartResting) =>
  save({ ...of(user), resting: { at: Date.now(), data } })

export const keptBirthYear = (user: string) => of(user).born ?? null
export const keepBirthYear = (user: string, born: number) => {
  if (of(user).born !== born) save({ ...of(user), born })
}

/** A month as it was counted with these limits; one counted with others is no copy of it. */
export function keptMonth(user: string, limits: readonly number[], month: string): Kept<HeartDays> | undefined {
  const m = of(user).months[month]
  return m && same(m.limits, limits) ? m : undefined
}
export function keepMonth(user: string, limits: readonly number[], month: string, data: HeartDays): void {
  const was = of(user)
  const months = { ...was.months, [month]: { at: Date.now(), data, limits: [...limits] } }
  save({ ...was, months: newest(months, MOST.months, key => key) })
}
/** Months that may have more by now. */
export function dropMonths(user: string, old: (month: string) => boolean): void {
  const was = of(user)
  const months = Object.fromEntries(Object.entries(was.months).filter(([m]) => !old(m)))
  if (Object.keys(months).length < Object.keys(was.months).length) save({ ...was, months })
}

export const keptGraph = (user: string, day: string) => of(user).days[day]
export function keepGraph(user: string, day: string, data: HeartDayGraph): void {
  const was = of(user)
  save({ ...was, days: newest({ ...was.days, [day]: { at: Date.now(), data } }, MOST.days, (_, at) => at) })
}

export const keptLine = (user: string, key: string) => of(user).lines?.[key]
export function keepLine(user: string, key: string, data: HeartOver): void {
  const was = of(user)
  save({ ...was, lines: newest({ ...was.lines, [key]: { at: Date.now(), data } }, MOST.lines, (_, at) => at) })
}

/** With the account that leaves this phone. */
export function forgetHeart(): void {
  if (!MOBILE) return
  file = null
  done()
  dropFile(FILE).catch(() => {})
}
/** Tests: as after a restart. */
export const _rereadHeart = (): void => {
  file = null
  ready = !MOBILE
  loading = null
}
