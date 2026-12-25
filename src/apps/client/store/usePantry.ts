// Putting things in the pantry and taking them out, over a poor connection too: every write is on the
// waiting list (lib/food-pantry.ts) before it is sent and leaves it with the server's answer, so one
// that is cut off is sent again. Writes about one product go in order; two products don't wait for each
// other, or one slow lookup would hold up a row of scans.
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { t } from '@forklift/core/i18n'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import { ALONE } from '../lib/food-queries.ts'
import { isRefused } from '../lib/food-outbox.ts'
import {
  applied,
  enqueue,
  foodOf,
  isBehind,
  keyOf,
  loadWaiting,
  partsOf,
  placeOf,
  saveWaiting,
  withWaiting,
  writeOf,
  type PantryRow,
  type PantryWhat,
  type PantryWrite
} from '../lib/food-pantry.ts'
import { shownName } from '../lib/food-names.ts'
import { foodOwner, foodTurn, onFoodOwner, type Turn } from '../lib/food-waiting.ts'
import type { Food } from '@forklift/contract/food/types'
import { namesNow } from './useFoodNames.ts'
import { useUI } from './useUI.ts'

export const usePantryWaiting = create<{ waiting: PantryWrite[] }>(() => ({ waiting: loadWaiting() }))
const waiting = () => usePantryWaiting.getState().waiting
const setWaiting = (list: PantryWrite[]) => {
  saveWaiting(list)
  usePantryWaiting.setState({ waiting: list })
}

// ---------------------------------------------------------------------- reading --

const list = trpc.food.pantry.list
const LIST = list.pathKey()[0].join('.')
/** The pantry with what waits on top, in its parts. */
export function usePantry(enabled = true) {
  const q = useQuery(list.queryOptions(undefined, { enabled, select: r => r.items }))
  const w = usePantryWaiting(s => s.waiting)
  const rows = useMemo(() => withWaiting(q.data ?? [], w), [q.data, w])
  const parts = useMemo(() => partsOf(rows), [rows])
  return { ...parts, rows, known: !!q.data, error: q.error }
}
const rowsNow = (): PantryRow[] => withWaiting(queryClient.getQueryData(list.queryKey())?.items ?? [], waiting())
/** How the pantry has it, as far as this phone knows. */
export const pantryPlace = (what: PantryWhat) => placeOf(rowsNow(), what)
/** Whether this phone has the list at all: without it, what the pantry has is anybody's guess. */
export const pantryRead = () => !!queryClient.getQueryData(list.queryKey())
/** The pantry has it as this very food, not as a barcode nobody knew. */
export const pantryHas = (food: Food) => !!foodOf(rowsNow(), { food })
/** What a barcode is, when the pantry knows it already. */
export const pantryFood = (barcode: string): Food | null => foodOf(rowsNow(), { barcode })

// ---------------------------------------------------------------------- sending --

/** What became of a write. Not `done`: it waits and is sent again by itself. `busy`: too many
    online lookups for now, which holds up no other write, or too many requests, which does. */
export type Outcome =
  | { done: true; was: 'new' | 'home' | 'usedUp' | null; food: Food | null; barcode: string | null }
  | { done: false; busy?: 'lookups' | 'requests' }

async function send(w: PantryWrite, signal: AbortSignal): Promise<Extract<Outcome, { done: true }>> {
  const how = { ...ALONE, signal }
  const what = w.foodId ? { foodId: w.foodId } : { barcode: w.barcode ?? '' }
  const { pantry } = trpcClient.food
  if (w.op !== 'put') {
    await pantry.take.mutate({ ...what, ...(w.op === 'forget' ? { forget: true } : {}) }, how)
    return { done: true, was: null, food: null, barcode: w.barcode ?? null }
  }
  // on its own: a barcode may be looked up online, and the scanner's screen covers this page
  return { done: true, ...(await pantry.put.mutate(what, how)) }
}

const isLatest = (w: PantryWrite) => waiting().some(x => x.id === w.id)
/** The write is over: the list shows what came of it before the waiting one goes, and is read again. */
function settle(w: PantryWrite, { whose }: Turn, food?: Food | null) {
  // another signed in meanwhile: it only leaves the list of whose it was
  if (whose !== foodOwner())
    return saveWaiting(
      loadWaiting(whose).filter(x => x.id !== w.id),
      whose
    )
  const latest = isLatest(w)
  if (food !== undefined) {
    const done = { ...w, ...(food ? { food } : {}) }
    delete done.waits
    queryClient.setQueryData(list.queryKey(), r => r && { items: applied(r.items, done) })
  }
  if (latest) setWaiting(waiting().filter(x => x.id !== w.id))
  void queryClient.invalidateQueries(list.pathFilter())
}

// why the last write did not arrive, when the server was there
let busy: 'lookups' | 'requests' | null = null
function waits(w: PantryWrite): Outcome {
  setWaiting(waiting().map(x => (x.id === w.id ? { ...x, waits: true } : x)))
  schedule()
  return busy ? { done: false, busy } : { done: false }
}

/** One write, to its end. Throws only what the server will never take. */
async function attempt(w: PantryWrite): Promise<Outcome> {
  if (!isLatest(w)) return { done: false }
  const turn = foodTurn()
  if (!turn || isBehind(waiting(), w)) return waits(w)
  try {
    const r = await send(w, turn.signal)
    busy = null
    settle(w, turn, r.food)
    return r
  } catch (e) {
    if (isRefused(e)) {
      settle(w, turn)
      throw e
    }
    const { status, code } = e as { status?: number; code?: string }
    busy = status !== 429 ? null : code === 'provider_rate_limited' ? 'lookups' : 'requests'
    return waits(w)
  }
}

// one at a time for each product
const lanes = new Map<string, Promise<unknown>>()
function inLane(w: PantryWrite): Promise<Outcome> {
  const key = keyOf(w)
  const before = lanes.get(key) ?? Promise.resolve()
  const mine = before.then(
    () => attempt(w),
    () => attempt(w)
  )
  lanes.set(key, mine)
  const over = () => {
    if (lanes.get(key) === mine) lanes.delete(key)
  }
  mine.then(over, over)
  return mine
}

let timer: ReturnType<typeof setTimeout> | null = null
// while something waits, try again every half minute; going online or back to the app tries at once
function schedule() {
  timer ??= setTimeout(() => {
    timer = null
    void flushPantry()
  }, 30_000)
}
let flushing: Promise<void> | null = null
// what became of the writes the last flush sent, for the one that asked for it
const flushed = new Map<string, Outcome | { refused: Error }>()
/** Sends what waits, oldest first, until one does not arrive. One that waits for its lookup is passed over. */
export function flushPantry(): Promise<void> {
  flushing ??= (async () => {
    flushed.clear()
    for (const w of waiting()) {
      if (lanes.has(keyOf(w))) continue // on its way
      try {
        const r = await inLane(w)
        flushed.set(w.id, r)
        if (!r.done && r.busy !== 'lookups' && isLatest(w)) return
      } catch (e) {
        // gone for good, a food that was deleted since. A write of just now tells its own screen.
        flushed.set(w.id, { refused: e as Error })
        if (w.op === 'put' && w.waits)
          useUI
            .getState()
            .toast(
              t(
                '{0} could not be put in your pantry.',
                w.food ? shownName(namesNow(), w.food.id, w.food.name) : (w.barcode ?? '')
              )
            )
      }
    }
  })().finally(() => {
    flushing = null
  })
  return flushing
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
async function write(op: PantryWrite['op'], what: PantryWhat): Promise<Outcome> {
  const w = writeOf(op, what, newId())
  // what waited longer goes first: it may be about the same product by its other name
  const behind = waiting().some(x => x.waits)
  setWaiting(enqueue(waiting(), w))
  if (behind) {
    await flushPantry()
    const r = flushed.get(w.id)
    if (r && 'refused' in r) throw r.refused
    if (r) return r
    if (busy !== 'lookups' && isLatest(w) && waiting().some(x => x.waits)) return waits(w)
  }
  return inLane(w)
}

/** Each says what became of it, and throws only when the server will never take it. */
export const pantry = {
  put: (what: PantryWhat) => write('put', what),
  usedUp: (what: PantryWhat) => write('take', what),
  forget: (what: PantryWhat) => write('forget', what),
  /** Takes back a put that was not sent. False when it is no longer waiting. */
  cancel: (what: PantryWhat): boolean => {
    const key = keyOf(writeOf('put', what, ''))
    const rest = waiting().filter(x => keyOf(x) !== key)
    const there = rest.length < waiting().length
    if (there) setWaiting(rest)
    return there
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushPantry())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushPantry()
  })
}
// an answer says the server is there
queryClient.getQueryCache().subscribe(e => {
  if (e.type !== 'updated' || e.action.type !== 'success' || e.action.manual) return
  const [path] = e.query.queryKey as [unknown]
  if (Array.isArray(path) && path.join('.') === LIST && waiting().some(x => x.waits)) void flushPantry()
})
queueMicrotask(() => void flushPantry())
onFoodOwner(() => {
  usePantryWaiting.setState({ waiting: loadWaiting() })
  void Promise.resolve(flushing).then(flushPantry)
})
