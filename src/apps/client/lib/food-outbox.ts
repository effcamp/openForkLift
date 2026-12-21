// Food logged without a connection: a diary write that cannot
// reach the server waits here, on the device, and is sent in order once it can. An entry still
// waiting shows in its meal as "Waiting to send", without numbers: the server works those out. It keeps
// what its food's amounts are measured in, so that amount can be used again before it is sent (a recipe).
// Each add keeps its Idempotency-Key, so a send that reached the server but lost its answer logs
// the food once when it is sent again (nutrition's server/idempotency.ts).
import * as z from 'zod/mini'
import { notServed } from './food-error.ts'
import { setAside, setAsideText } from './set-aside.ts'
import type {
  DiaryDay,
  DiaryEntry,
  EntryPatch,
  NewEntry,
  NutritionBasis,
  QuickEntryBody
} from '@forklift/contract/food/types'

export type OutboxItem =
  /** `basis` is the food's portions and numbers, for this device only; an add from an older version has none */
  | { op: 'add'; key: string; body: NewEntry; name: string; basis?: NutritionBasis; at: number }
  | { op: 'update'; key: string; id: string; patch: EntryPatch; date: string; at: number }
  | { op: 'delete'; key: string; id: string; date: string; at: number }

/** The id an entry has on this device until the server has it. */
export const PENDING = 'pending:'
export const isPending = (id: string): boolean => id.startsWith(PENDING)
const keyOf = (id: string) => id.slice(PENDING.length)

/** A failure that sending again later can fix: no answer at all, or the server or its gateway briefly away. */
export function isOffline(e: unknown): boolean {
  const err = (e && typeof e === 'object' ? e : {}) as { status?: number }
  return !err.status || err.status === 502 || err.status === 503 || err.status === 504
}

export function enqueueAdd(
  list: OutboxItem[],
  body: NewEntry,
  name: string,
  key: string,
  basis?: NutritionBasis,
  at = Date.now()
): OutboxItem[] {
  return [...list, { op: 'add', key, body, name, ...(basis ? { basis } : {}), at }]
}

/** A change to an entry. One still waiting to be sent is changed where it waits. */
export function enqueueUpdate(
  list: OutboxItem[],
  e: Pick<DiaryEntry, 'id' | 'date'>,
  patch: EntryPatch,
  key: string,
  at = Date.now()
): OutboxItem[] {
  if (isPending(e.id)) {
    const k = keyOf(e.id)
    return list.map(x => (x.op === 'add' && x.key === k ? { ...x, body: { ...x.body, ...patch } } : x))
  }
  return [...list, { op: 'update', key, id: e.id, patch, date: e.date, at }]
}

/** A delete. An entry still waiting is simply not sent; the server's own changes to it before the delete are dropped. */
export function enqueueDelete(
  list: OutboxItem[],
  e: Pick<DiaryEntry, 'id' | 'date'>,
  key: string,
  at = Date.now()
): OutboxItem[] {
  if (isPending(e.id)) return list.filter(x => !(x.op === 'add' && x.key === keyOf(e.id)))
  return [...list.filter(x => !(x.op === 'update' && x.id === e.id)), { op: 'delete', key, id: e.id, date: e.date, at }]
}

/** The days a waiting item changes, to read again once it is sent. */
export function datesOf(x: OutboxItem): string[] {
  if (x.op === 'add') return [x.body.date]
  if (x.op === 'update') return x.patch.date && x.patch.date !== x.date ? [x.date, x.patch.date] : [x.date]
  return [x.date]
}

/** A waiting add as the diary shows it: its name and amount, no numbers yet. */
export function pendingEntry(x: Extract<OutboxItem, { op: 'add' }>): DiaryEntry & { pending: true } {
  const b = x.body
  return {
    id: PENDING + x.key,
    date: b.date,
    mealSlot: b.mealSlot,
    position: Number.MAX_SAFE_INTEGER,
    foodId: b.foodId ?? null,
    recipeId: b.recipeId ?? null,
    name: x.name,
    brand: null,
    amount: b.amount,
    unit: b.unit,
    equivalentQuantity: null,
    equivalentUnit: null,
    nutrients: {},
    nutrientFlags: {},
    snapshot: {
      name: x.name,
      brand: null,
      // a quick entry is one before the server has it too
      source: b.custom ? 'custom' : 'pending',
      ...(x.basis ?? { basisUnit: 'serving', nutrients: {}, servings: [], defaultServingId: null })
    } as unknown as DiaryEntry['snapshot'],
    pending: true
  }
}

/** A quick entry with its new name and numbers, as the server will have it: changing it again starts from these. */
function quickChanged(e: DiaryEntry, { name, nutrients, weightG }: QuickEntryBody): DiaryEntry {
  const portion = weightG
    ? { id: 'entry', label: 'portion', quantity: weightG, unit: 'g' as const }
    : { id: 'entry', label: 'entry', quantity: 1, unit: 'serving' as const }
  return {
    ...e,
    name,
    nutrients,
    equivalentQuantity: weightG ?? null,
    equivalentUnit: weightG ? 'g' : null,
    snapshot: { ...e.snapshot, nutrients, servings: [portion], defaultServingId: 'entry' }
  }
}

/**
 * The day as the server sent it, with what waits on this device: adds in their meal, deletes gone,
 * changes of amount, unit or meal shown. The totals stay the server's.
 */
export function withPending(day: DiaryDay | null, list: OutboxItem[], date: string): DiaryDay | null {
  if (!day || !list.length) return day
  const gone = new Set<string>()
  const patched = new Map<string, EntryPatch>()
  for (const x of list) {
    if (x.op === 'delete') gone.add(x.id)
    else if (x.op === 'update') patched.set(x.id, { ...patched.get(x.id), ...x.patch })
  }
  const adds = list
    .filter((x): x is Extract<OutboxItem, { op: 'add' }> => x.op === 'add' && x.body.date === date)
    .map(pendingEntry)
  const moved: DiaryEntry[] = []
  const meals = day.meals.map(m => ({
    ...m,
    entries: m.entries.flatMap(e => {
      if (gone.has(e.id)) return []
      const p = patched.get(e.id)
      if (!p) return [e]
      const { custom, ...rest } = p
      const next = { ...(custom ? quickChanged(e, custom) : e), ...rest }
      if (next.date !== date) return []
      if (next.mealSlot !== m.id) {
        moved.push(next)
        return []
      }
      return [next]
    })
  }))
  for (const e of [...moved, ...adds]) meals.find(m => m.id === e.mealSlot)?.entries.push(e)
  return { ...day, meals }
}

/** Signed out, or stopped by Cloudflare Access: about this device, not the food, which can go once it is let in. */
const notLetIn = (e: unknown): boolean => {
  const err = (e ?? {}) as { status?: number; code?: string }
  return err.status === 401 || err.code === 'cf-access'
}

export interface FlushResult {
  left: OutboxItem[]
  sent: OutboxItem[]
  refused: OutboxItem[]
}

/**
 * Sends what waits, oldest first. It stops at the first item the server cannot be reached for, is
 * too old to take or does not let this device send (the rest waits with it, in order); an item the server
 * refuses is dropped and reported, since sending it again would be refused again.
 */
export async function flush(list: OutboxItem[], send: (x: OutboxItem) => Promise<void>): Promise<FlushResult> {
  const sent: OutboxItem[] = []
  const refused: OutboxItem[] = []
  let i = 0
  for (; i < list.length; i++) {
    const x = list[i]!
    try {
      await send(x)
      sent.push(x)
    } catch (e) {
      if (isOffline(e) || notServed(e as { status?: number; code?: string }) || notLetIn(e)) break
      // a change or delete of an entry the server no longer has is already as good as done
      if ((e as { status?: number }).status === 404 && x.op !== 'add') {
        sent.push(x)
        continue
      }
      refused.push(x)
    }
  }
  return { left: list.slice(i), sent, refused }
}

/**
 * The list once `sent` is done with. `made` has the entries the sent adds became: one changed or
 * deleted here while it was on its way still needs that change sent, now to the server's entry.
 */
export function settle(
  list: OutboxItem[],
  done: { sent: OutboxItem[]; refused: OutboxItem[] },
  made: Map<string, Pick<DiaryEntry, 'id' | 'date'>>,
  newKey: () => string
): OutboxItem[] {
  const now = new Map(list.map(x => [x.key, x]))
  const gone = new Set([...done.sent, ...done.refused].map(x => x.key))
  let out = list.filter(x => !gone.has(x.key))
  for (const was of done.sent) {
    const e = made.get(was.key)
    const x = now.get(was.key)
    if (was.op !== 'add' || !e || x === was) continue
    if (!x) out = enqueueDelete(out, e, newKey())
    else if (x.op === 'add') {
      const { date, mealSlot, amount, unit } = x.body
      out = enqueueUpdate(out, e, { date, mealSlot, amount, unit }, newKey())
    }
  }
  return out
}

const KEY = 'forklift_food_outbox'

// What sending an item and showing it need. Whether the server takes the food is the server's to
// say (src/services/api/trpc/food/schemas.ts): what it refuses, the person is told by name.
const item = z.discriminatedUnion('op', [
  z.looseObject({
    op: z.literal('add'),
    key: z.string(),
    name: z.string(),
    body: z.looseObject({ date: z.string(), mealSlot: z.string(), amount: z.number(), unit: z.string() })
  }),
  z.looseObject({
    op: z.literal('update'),
    key: z.string(),
    id: z.string(),
    date: z.string(),
    patch: z.looseObject({})
  }),
  z.looseObject({ op: z.literal('delete'), key: z.string(), id: z.string(), date: z.string() })
])

export function loadOutbox(): OutboxItem[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    const owner = globalThis.localStorage?.getItem('gym_owner') ?? ''
    if (!raw) return []
    let v: unknown
    try {
      v = JSON.parse(raw)
    } catch {
      setAsideText(raw, owner, KEY)
      return []
    }
    if (!Array.isArray(v)) return []
    // Food typed in and not sent yet is nowhere else: an item that cannot be sent is kept aside.
    const fits = (x: unknown) => z.safeParse(item, x).success
    const lost = v.filter(x => !fits(x))
    if (lost.length)
      setAside(
        lost.map((data, i) => ({ key: 'food:' + i, data, why: 'not a food entry', lost: true, gone: true })),
        'device',
        owner
      )
    return v.filter(fits) as OutboxItem[]
  } catch {
    return []
  }
}

export function saveOutbox(list: OutboxItem[]): void {
  try {
    if (list.length) globalThis.localStorage?.setItem(KEY, JSON.stringify(list))
    else globalThis.localStorage?.removeItem(KEY)
  } catch {
    /* private mode: it waits in memory only */
  }
}
