// Writing a food's note and keeping its pictures, over a poor connection too: every write is on the
// waiting list (lib/food-details.ts) before it is sent, and leaves it with the server's answer. A
// picture is made small on this phone first (lib/media-ingest.ts), which also leaves out where it was
// taken; its files are sent like every other photo's, and the food is told of them after.
//
// The files stay in the app's media store, marked as a food's: what was looked at lately is here without
// a connection, and the rest is fetched when it is opened (lib/media-sync.ts keeps the store small).
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { create } from 'zustand'
import { t } from '@forklift/core/i18n'
import { api, apiUpload } from '../lib/api.ts'
import {
  NO_DETAILS,
  PICTURES_PER_FOOD,
  enqueue,
  loadDetailWrites,
  saveDetailWrites,
  withWaiting,
  type DetailWrite
} from '../lib/food-details.ts'
import { notServed } from '../lib/food-error.ts'
import { isRefused } from '../lib/food-outbox.ts'
import { foodOwner, foodTurn, onFoodOwner, type Turn } from '../lib/food-waiting.ts'
import { limitsFrom } from '../lib/media-limits.ts'
import { mediaStore } from '../lib/media-store.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import { ALONE } from '../lib/food-queries.ts'
import type { FoodDetails, FoodPicture, PictureFile } from '@forklift/contract/food/types'
import { useStore } from './useStore.ts'
import { useUI } from './useUI.ts'

/** Good enough for the smallest print of a label at 1600 px, at 150 KB or so. */
const PHOTO_QUALITY = 0.75

export const useDetailsWaiting = create<{ waiting: DetailWrite[] }>(() => ({ waiting: loadDetailWrites() }))
const waiting = () => useDetailsWaiting.getState().waiting
const setWaiting = (list: DetailWrite[]) => {
  saveDetailWrites(list)
  useDetailsWaiting.setState({ waiting: list })
}
type Failure = { status?: number; code?: string; message: string }

/** A food's note and pictures. `known`: the server said, now or before. */
export function useFoodDetails(foodId: string | null | undefined) {
  const id = foodId ?? ''
  const q = useQuery(trpc.food.foods.details.queryOptions({ id }, { enabled: !!foodId }))
  const w = useDetailsWaiting(s => s.waiting)
  const shown = useMemo(() => withWaiting(q.data ?? NO_DETAILS, id, w), [q.data, id, w])
  return {
    ...shown,
    known: !!q.data,
    error: q.error,
    /** an older server keeps none */
    served: !q.error || !notServed(q.error as Failure)
  }
}

/** The server keeps foods' pictures. One not known yet (no connection at the start) may. */
export const useKeepsPictures = (): boolean => useStore(s => !s.config || !!s.config.media?.food)

// ---------------------------------------------------------------------- sending --

/** What the server will not take now or later: the write goes, and the person hears why. */
class Refused extends Error {}
/** Not now: it stays on this phone and goes once there is room. */
class NoRoom extends Error {}
const NO_ROOM = new Set(['media-quota', 'storage-full'])
const NEVER = new Set(['media-too-large', 'media-type', 'media-invalid', 'proxy-too-large', 'hash-mismatch'])

async function sendFiles(files: PictureFile[], signal: AbortSignal): Promise<void> {
  const body = JSON.stringify({ hashes: files.map(f => f.hash) })
  const { missing } = await api<{ missing: string[] }>('/api/media/missing', { method: 'POST', body, signal })
  for (const hash of missing) {
    const rec = await mediaStore.get(hash)
    signal.throwIfAborted()
    if (!rec?.mime) throw new Refused(t('A picture is no longer on this phone and was not saved.'))
    try {
      await apiUpload('/api/media/' + hash, rec.blob, rec.mime)
    } catch (e) {
      const code = (e as Failure).code ?? ''
      if (NO_ROOM.has(code)) throw new NoRoom()
      if (NEVER.has(code)) throw new Refused(t('Your server did not take this picture.'))
      throw e
    }
  }
  for (const f of files) await mediaStore.markSynced(f.hash)
}

const drop = (over: (w: DetailWrite) => boolean) => setWaiting(waiting().filter(w => !over(w)))
/** Off the list of whose it was, also when another signed in meanwhile. */
const done = (w: DetailWrite, { whose }: Turn) =>
  whose === foodOwner()
    ? drop(x => x.id === w.id)
    : saveDetailWrites(
        loadDetailWrites(whose).filter(x => x.id !== w.id),
        whose
      )
/** No food's picture any more, unless one that waits is the same photo. */
async function release(files: PictureFile[]): Promise<void> {
  const needed = new Set(waiting().flatMap(w => (w.op === 'add' ? filesOf(w.picture).map(f => f.hash) : [])))
  for (const f of files) if (!needed.has(f.hash)) await mediaStore.dropFood(f.hash)
}
const filesOf = ({ poster, ...main }: FoodPicture): PictureFile[] => (poster ? [main, poster] : [main])
async function send(w: DetailWrite, signal: AbortSignal): Promise<FoodDetails> {
  const how = { ...ALONE, signal }
  const { foods } = trpcClient.food
  const { foodId } = w
  if (w.op === 'note') return foods.note.mutate({ foodId, note: w.note }, how)
  if (w.op === 'remove') return foods.removePicture.mutate({ foodId, hash: w.hash }, how)
  await sendFiles(filesOf(w.picture), signal)
  const picture = w.picture as Parameters<typeof foods.addPicture.mutate>[0]['picture']
  return foods.addPicture.mutate({ foodId, picture }, how)
}

let timer: ReturnType<typeof setTimeout> | null = null
function later() {
  timer ??= setTimeout(() => {
    timer = null
    void flushDetails()
  }, 30_000)
}
/** Nothing else would arrive either: no connection, signed out, too many at once, or the server is unwell. */
const nothingArrives = (e: unknown): boolean => {
  const { status } = e as Failure
  return !status || status === 401 || status === 429 || status >= 500
}
/** Whether a write is over although it did not arrive: the server will never take it, and that is said. */
async function refused(w: DetailWrite, turn: Turn, e: unknown): Promise<boolean> {
  if (!(e instanceof Refused) && !isRefused(e)) return false
  done(w, turn)
  if (w.op === 'add') await release(filesOf(w.picture))
  const { code, message } = e as Failure
  useUI.getState().toast(code === 'too_many' ? t('Up to {0} pictures per food.', PICTURES_PER_FOOD) : message)
  return true
}
let saidFull = false
let flushing: Promise<void> | null = null
/** Sends what waits, oldest first. What only this one write cannot do keeps none of the others. */
export function flushDetails(): Promise<void> {
  flushing ??= (async () => {
    const stuck = new Set<string>()
    const turn = foodTurn()
    if (!turn) return
    for (;;) {
      const w = waiting().find(x => !stuck.has(x.id))
      if (!w || turn.signal.aborted) return
      try {
        const now = await send(w, turn.signal)
        if (!turn.signal.aborted) queryClient.setQueryData(trpc.food.foods.details.queryKey({ id: w.foodId }), now)
        done(w, turn)
        if (w.op === 'add') saidFull = false
      } catch (e) {
        if (await refused(w, turn, e)) continue
        if (!(e instanceof NoRoom) && nothingArrives(e)) return later()
        stuck.add(w.id)
        if (!(e instanceof NoRoom) || saidFull) continue
        saidFull = true
        useUI.getState().toast(t('Your server has no room for more pictures. This one waits on your phone.'))
      }
    }
  })().finally(() => {
    flushing = null
  })
  return flushing
}
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
async function write(foodId: string, w: Parameters<typeof add>[1]): Promise<void> {
  const id = add(foodId, w)
  // one that was running may have looked at the list before this one was on it
  await flushDetails()
  if (waiting().some(x => x.id === id) && !timer) await flushDetails()
}
type OneOf<T> = T extends unknown ? Omit<T, 'id' | 'foodId'> : never
function add(foodId: string, w: OneOf<DetailWrite>): string {
  const id = newId()
  setWaiting(enqueue(waiting(), { ...w, id, foodId }))
  return id
}

/** What waits for one food is about another: a version of one's own took its place, or gave it back. */
export function detailsMoved(from: string, to: string): void {
  if (waiting().some(w => w.foodId === from))
    setWaiting(waiting().map(w => (w.foodId === from ? { ...w, foodId: to } : w)))
}

/** A food was deleted: what is kept of it here goes, and what waits for it would be refused. */
export function detailsGone(foodId: string): void {
  const had = queryClient.getQueryData(trpc.food.foods.details.queryKey({ id: foodId }))?.pictures ?? []
  drop(w => w.foodId === foodId)
  void release(had.flatMap(filesOf))
}

export const foodDetails = {
  note: (foodId: string, note: string) => write(foodId, { op: 'note', note }),
  /** Makes the photo small, keeps that and lets go of the photo. Throws, with a code, when it is none (MediaError). */
  async addPicture(foodId: string, photo: Blob): Promise<void> {
    const whose = foodOwner()
    const { MediaError, ingestMediaFile } = await import('../lib/media-ingest.ts')
    const limits = { ...limitsFrom(useStore.getState().config), photoQuality: PHOTO_QUALITY }
    const { media, blobs } = await ingestMediaFile(photo, limits)
    if (media.kind !== 'image') throw new MediaError('type')
    if (whose !== foodOwner()) return
    for (const b of blobs) await mediaStore.put(b.hash, b.blob, { mime: b.mime, pending: true, food: true })
    const file = (f: typeof media | NonNullable<typeof media.poster>): PictureFile => ({
      hash: f.hash,
      mime: f.mime,
      size: f.size ?? 0,
      width: f.width ?? 0,
      height: f.height ?? 0
    })
    void write(foodId, { op: 'add', picture: { ...file(media), poster: media.poster ? file(media.poster) : null } })
  },
  removePicture(foodId: string, p: FoodPicture): void {
    void write(foodId, { op: 'remove', hash: p.hash })
    void release(filesOf(p))
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushDetails())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushDetails()
  })
}
/** The app may have ended before the store wrote down whose the files are that wait. */
async function start(): Promise<void> {
  for (const w of waiting())
    for (const { hash } of w.op === 'add' ? filesOf(w.picture) : []) {
      const f = await mediaStore.get(hash)
      if (f?.mime) await mediaStore.put(hash, f.blob, { mime: f.mime, food: true })
    }
  await flushDetails()
}
queueMicrotask(() => void start())
onFoodOwner(() => {
  useDetailsWaiting.setState({ waiting: loadDetailWrites() })
  void Promise.resolve(flushing).then(flushDetails)
})
