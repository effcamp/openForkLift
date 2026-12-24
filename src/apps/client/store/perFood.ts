// What a person says once per food (what a cup of it weighs, what they call it), over a poor connection too: it
// is on a waiting list (lib/food-waiting.ts) before it is sent, counts on this phone at once, and leaves the
// list with the server's answer. The last thing said of a food is what holds, and saying it twice changes
// nothing on the server, so sending one again is always safe.
import type { QueryKey } from '@tanstack/react-query'
import { create } from 'zustand'
import { notServed } from '../lib/food-error.ts'
import { isRefused } from '../lib/food-outbox.ts'
import { foodOwner, foodTurn, onFoodOwner, type Turn } from '../lib/food-waiting.ts'
import { queryClient } from '../lib/query.ts'
import { useUI } from './useUI.ts'

export interface PerFoodWrite {
  /** its own, so that an answer never settles a later one */
  id: string
  foodId: string
}
interface Items<Item> {
  items: Item[]
}
interface Kind<W extends PerFoodWrite, Item> {
  load: (whose?: string) => W[]
  save: (list: W[], whose?: string) => void
  /** where the server's list of all of them is kept, and reading it */
  listKey: () => QueryKey
  read: () => Promise<unknown>
  /** one alone in its batch */
  send: (w: W, how: { context: { alone: true }; signal: AbortSignal }) => Promise<unknown>
  /** as the list has it once the server knows; null when it is off it */
  item: (w: W, was: Item | undefined) => Item | null
  /** the screens that show something by it */
  changed: () => void
}
type Failure = { status?: number; code?: string; message: string }
const RETRY_MS = 30_000
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

export function perFood<W extends PerFoodWrite, Item extends { foodId: string }>(kind: Kind<W, Item>) {
  const useWaiting = create<{ waiting: W[] }>(() => ({ waiting: kind.load() }))
  const waiting = () => useWaiting.getState().waiting
  const setWaiting = (list: W[]) => {
    kind.save(list)
    useWaiting.setState({ waiting: list })
  }
  const drop = (w: W, { whose }: Turn) => {
    const others = (all: W[]) => all.filter(x => x.id !== w.id)
    if (whose === foodOwner()) setWaiting(others(waiting()))
    else kind.save(others(kind.load(whose)), whose)
  }
  /** The list has it before it is off this phone's, or it would be gone in between. */
  async function arrived(w: W): Promise<void> {
    const queryKey = kind.listKey()
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData<Items<Item>>(queryKey, r => {
      if (!r) return r
      const item = kind.item(
        w,
        r.items.find(x => x.foodId === w.foodId)
      )
      const items = r.items.filter(x => x.foodId !== w.foodId)
      return { items: item ? [...items, item] : items }
    })
    // not read yet, and the reading of it was just stopped
    if (!queryClient.getQueryData(queryKey)) await kind.read().catch(() => {})
    kind.changed()
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  function later() {
    timer ??= setTimeout(() => {
      timer = null
      void flush()
    }, RETRY_MS)
  }
  let flushing: Promise<void> | null = null
  /** Sends what waits. One the server will never take goes, and the person hears why. */
  function flush(): Promise<void> {
    flushing ??= (async () => {
      const turn = foodTurn()
      if (!turn) return
      for (;;) {
        const w = waiting()[0]
        if (!w || turn.signal.aborted) return
        try {
          await kind.send(w, { context: { alone: true }, signal: turn.signal })
        } catch (e) {
          if (!isRefused(e) && !notServed(e as Failure)) return later()
          useUI.getState().toast((e as Failure).message)
          drop(w, turn)
          continue
        }
        if (!turn.signal.aborted) await arrived(w)
        drop(w, turn)
      }
    })().finally(() => {
      flushing = null
    })
    return flushing
  }
  /** Sends what was said before something that goes by it. Whether the server knows all of it. */
  async function sent(): Promise<boolean> {
    if (waiting().length) await flush()
    // one that was running may have looked at the list before the last was on it
    if (waiting().length && !timer) await flush()
    return !waiting().length
  }
  /** Says it of a food, in place of what was said before. */
  function say(foodId: string, what: Omit<W, keyof PerFoodWrite>): void {
    const w = { ...what, id: newId(), foodId } as W
    setWaiting([...waiting().filter(x => x.foodId !== foodId), w])
    void sent()
  }
  /**
   * What waits for one food is about another: a version of one's own took its place, or gave it back. As a new
   * write, since the old one may be on its way, and its answer would take this one off the list.
   */
  function moved(from: string, to: string): void {
    if (waiting().some(w => w.foodId === from))
      setWaiting(waiting().map(w => (w.foodId === from ? { ...w, id: newId(), foodId: to } : w)))
  }
  /** A food was deleted: what waits for it would be refused. */
  function gone(foodId: string): void {
    if (waiting().some(w => w.foodId === foodId)) setWaiting(waiting().filter(w => w.foodId !== foodId))
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => void flush())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void flush()
    })
  }
  queueMicrotask(() => void flush())
  onFoodOwner(() => {
    useWaiting.setState({ waiting: kind.load() })
    void Promise.resolve(flushing).then(flush)
  })
  return { useWaiting, waiting, flush, sent, say, moved, gone }
}
