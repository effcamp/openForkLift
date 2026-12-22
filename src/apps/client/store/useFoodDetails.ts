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
  enqueue,
  loadDetailWrites,
  saveDetailWrites,
  withWaiting,
  type DetailWrite
} from '../lib/food-details.ts'
import { notServed } from '../lib/food-error.ts'
import { isRefused } from '../lib/food-outbox.ts'
import { limitsFrom } from '../lib/media-limits.ts'
import { mediaStore } from '../lib/media-store.ts'
import { queryClient, trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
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
const NO_ROOM = new Set(['media-quota', 'storage-full'])
const NEVER = new Set(['media-too-large', 'media-type', 'media-invalid', 'proxy-too-large', 'hash-mismatch'])

async function sendFiles(files: PictureFile[]): Promise<void> {
  const body = JSON.stringify({ hashes: files.map(f => f.hash) })
  const { missing } = await api<{ missing: string[] }>('/api/media/missing', { method: 'POST', body })
  for (const hash of missing) {
    const rec = await mediaStore.get(hash)
    if (!rec?.mime) throw new Refused(t('A picture is no longer on this phone and was not saved.'))
    try {
      await apiUpload('/api/media/' + hash, rec.blob, rec.mime)
    } catch (e) {
      const code = (e as Failure).code ?? ''
      if (NO_ROOM.has(code)) throw new Refused(t('Your server has no room for more pictures.'))
      if (NEVER.has(code)) throw new Refused(t('Your server did not take this picture.'))
      throw e
    }
  }
  for (const f of files) await mediaStore.markSynced(f.hash)
}

const filesOf = ({ poster, ...main }: FoodPicture): PictureFile[] => (poster ? [main, poster] : [main])
async function send(w: DetailWrite): Promise<FoodDetails> {
  const { foods } = trpcClient.food
  const { foodId } = w
  if (w.op === 'note') return foods.note.mutate({ foodId, note: w.note })
  if (w.op === 'remove') return foods.removePicture.mutate({ foodId, hash: w.hash })
  await sendFiles(filesOf(w.picture))
  return foods.addPicture.mutate({ foodId, picture: w.picture as Parameters<typeof foods.addPicture.mutate>[0]['picture'] })
}

let timer: ReturnType<typeof setTimeout> | null = null
function later() {
  timer ??= setTimeout(() => {
    timer = null
    void flushDetails()
  }, 30_000)
}
let flushing: Promise<void> | null = null
/** Sends what waits, oldest first, until one does not arrive. */
export function flushDetails(): Promise<void> {
  flushing ??= (async () => {
    for (let w = waiting()[0]; w; w = waiting()[0]) {
      const { id, foodId } = w
      const over = () => setWaiting(waiting().filter(x => x.id !== id))
      try {
        const now = await send(w)
        queryClient.setQueryData(trpc.food.foods.details.queryKey({ id: foodId }), now)
        over()
      } catch (e) {
        if (!(e instanceof Refused) && !isRefused(e)) return later()
        over()
        if (w.op === 'add') for (const f of filesOf(w.picture)) await mediaStore.dropFood(f.hash)
        if (e instanceof Refused) useUI.getState().toast(e.message)
      }
    }
  })().finally(() => {
    flushing = null
  })
  return flushing
}
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
async function write(foodId: string, w: Parameters<typeof add>[1]): Promise<void> {
  add(foodId, w)
  // one that was running may have looked at the list before this one was on it
  await flushDetails()
  if (waiting().length && !timer) await flushDetails()
}
type OneOf<T> = T extends unknown ? Omit<T, 'id' | 'foodId'> : never
const add = (foodId: string, w: OneOf<DetailWrite>) =>
  setWaiting(enqueue(waiting(), { ...w, id: newId(), foodId } as DetailWrite))

/** What waits for one food is about another: a version of one's own took its place, or gave it back. */
export function detailsMoved(from: string, to: string): void {
  if (waiting().some(w => w.foodId === from))
    setWaiting(waiting().map(w => (w.foodId === from ? { ...w, foodId: to } : w)))
}

export const foodDetails = {
  note: (foodId: string, note: string) => write(foodId, { op: 'note', note }),
  /** Makes the photo small, keeps that and lets go of the photo. Throws, with a code, when it is none (MediaError). */
  async addPicture(foodId: string, photo: Blob): Promise<void> {
    const { MediaError, ingestMediaFile } = await import('../lib/media-ingest.ts')
    const limits = { ...limitsFrom(useStore.getState().config), photoQuality: PHOTO_QUALITY }
    const { media, blobs } = await ingestMediaFile(photo, limits)
    if (media.kind !== 'image') throw new MediaError('type')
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
    for (const f of filesOf(p)) void mediaStore.dropFood(f.hash)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushDetails())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushDetails()
  })
}
queueMicrotask(() => void flushDetails())
