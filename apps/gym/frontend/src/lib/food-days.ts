// The diary days read last, as the server sent them, kept on this device so the diary opens at once
// and without a connection. They are what a day's queries start from (lib/food-queries.ts); the
// store writes them as answers come in (store/useFood.ts).
import type { DiaryDay, TargetsInfo } from '../types/food.ts'

const KEY = 'forklift_food_days'
const KEEP_DAYS = 14

export interface KeptDay {
  day?: DiaryDay
  info?: TargetsInfo
  /** when either was read last, epoch ms: the oldest days go first */
  at?: number
}

function read(): Record<string, KeptDay> {
  try {
    const v: unknown = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}')
    return v && typeof v === 'object' ? (v as Record<string, KeptDay>) : {}
  } catch {
    return {}
  }
}
// Read once: every day on screen asks, and each is a large piece of JSON.
let kept: Record<string, KeptDay> | null = null
const all = () => (kept ??= read())

export const keptDay = (date: string): KeptDay | undefined => all()[date]

export function keepDay(date: string, part: Pick<KeptDay, 'day' | 'info'>): void {
  kept = Object.fromEntries(
    Object.entries({ ...all(), [date]: { ...all()[date], ...part, at: Date.now() } })
      .sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0))
      .slice(0, KEEP_DAYS)
  )
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(kept))
  } catch {
    /* full or private */
  }
}

/** Tests start from what is in storage. */
export function _forgetDays(): void {
  kept = null
}
