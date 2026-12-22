/* The one local store for the photos, GIFs and videos of custom exercises.
 *
 * Every mode shows media from here: a signed-in browser, a paired phone, a phone in local mode, a
 * guest and the demo. A file gets here either from the editor (picked on this device) or from the
 * server (lib/media-sync.ts fetchToStore, checked against its sha256 first); it is then shown from
 * here, offline included. That one path is also what lets a paired phone show a file at all — an
 * <img src> cannot carry the phone's Authorization header, a fetch can.
 *
 * Backends: IndexedDB in a browser (media-store-idb.ts), the app's own folder on a phone
 * (media-store-fs.ts), and memory — for the tests, and for display only when IndexedDB is
 * blocked (a private window in some browsers). The store says which through `persistent`: the
 * editor refuses new files when nothing here would outlive the tab.
 *
 * A record is { hash, mime, size, putAt, shownAt, pending, rejected }:
 *   pending   the server has not confirmed it holds the file (picked here, or imported)
 *   rejected  the server refused it for good (too large, wrong type): it stays here, still
 *             pending, and is not offered again until someone asks (Settings → Photos & videos)
 *   shownAt   when it was last displayed, written at most once an hour — what eviction reads
 *
 * url(hash) hands out an object URL (browser) or a file URL (phone), counted per hash: each
 * caller releases it when done, and an object URL is revoked 30 s after the last release, so a
 * list scrolling back and forth does not decode the same file again and again. Object URLs are
 * only ever made from `new Blob([blob], { type })` with the stored, allowlisted media type: a
 * blob: URL typed text/html would run as this origin if anyone navigated to it.
 */
import { MEDIA_MIMES } from '@forklift/core/media-refs'
import { MOBILE } from './mobile.ts'
import { idbBackend, type MediaBackend, type MediaMeta } from './media-store-idb.ts'
import { fsBackend } from './media-store-fs.ts'

const HOUR = 3600000

/** A backend the store can use: a file URL of its own is optional (the phone's folder has one). */
type Backend = MediaBackend & { fileUrl?: (hash: string, rec?: MediaMeta) => Promise<string | null> }
interface UrlEntry {
  url: string
  refs: number
  timer: ReturnType<typeof setTimeout> | null
  file: boolean
}
export interface StoreOptions {
  fallback?: () => Backend
  now?: () => number
  objectURL?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>
  revokeDelayMs?: number
  canPlayType?: (type: string) => string
}
/** The record with its bytes (MediaStore.get). */
export interface StoredMedia {
  blob: Blob
  mime: string | undefined
  size: number | undefined
  pending: boolean
  rejected: boolean
}

/** A backend that forgets everything with the page — the tests', and the fallback's. */
export function memoryBackend(): Backend {
  const recs = new Map<string, MediaMeta>()
  const blobs = new Map<string, Blob>()
  return {
    name: 'memory',
    persistent: false,
    async open() {
      return true
    },
    async all() {
      return [...recs.values()].map(r => ({ ...r }))
    },
    async getBlob(hash) {
      return blobs.get(hash) || null
    },
    async put(rec, blob) {
      recs.set(rec.hash, { ...rec })
      if (blob) blobs.set(rec.hash, blob)
    },
    async patch(hash, fields) {
      const r = recs.get(hash)
      if (r) recs.set(hash, { ...r, ...fields })
    },
    async remove(hash) {
      recs.delete(hash)
      blobs.delete(hash)
    },
    async clear() {
      recs.clear()
      blobs.clear()
    }
  }
}

// The type a <video> can play a file as. A MOV is an MP4 in all that matters to a browser, and
// most refuse "video/quicktime" outright (Chrome, Firefox, Android) while playing the same bytes
// typed video/mp4. Safari plays it as what it is.
export function playType(
  mime: string | undefined,
  canPlayType: (type: string) => string = defaultCanPlay
): string | undefined {
  if (mime !== 'video/quicktime') return mime
  return canPlayType('video/quicktime') ? mime : 'video/mp4'
}
function defaultCanPlay(type: string): string {
  try {
    return typeof document !== 'undefined' ? document.createElement('video').canPlayType(type) : ''
  } catch {
    return ''
  }
}

// Counts, per file, how many open editors hold it as their draft.
function holdCounter() {
  const held = new Map<string, number>() // hash → how many open editors hold it as their draft (hold)
  return {
    hold: (hashes: Iterable<string | null | undefined>): (() => void) => {
      const hs = [...new Set(hashes)].filter((h): h is string => !!h)
      for (const h of hs) held.set(h, (held.get(h) || 0) + 1)
      let done = false
      return () => {
        if (done) return
        done = true
        for (const h of hs) {
          const n = (held.get(h) || 0) - 1
          if (n > 0) held.set(h, n)
          else held.delete(h)
        }
      }
    },
    isHeld: (hash: string): boolean => held.has(hash)
  }
}

interface UrlCacheDeps {
  ready: () => Promise<void>
  index: Map<string, MediaMeta>
  backend: () => Backend
  objectURL: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>
  revokeDelayMs: number
  canPlayType: (type: string) => string
  now: () => number
}

// One more user of a URL already made: it is not revoked while it has one.
function useEntry(e: UrlEntry | undefined): void {
  if (!e) return
  e.refs++
  if (e.timer) clearTimeout(e.timer)
  e.timer = null
}

// A file's URL: the phone's file URL when the backend has one, else an object URL of its blob.
async function makeUrl(
  be: Backend,
  hash: string,
  r: MediaMeta,
  { objectURL, canPlayType }: Pick<UrlCacheDeps, 'objectURL' | 'canPlayType'>
): Promise<{ url: string; file: boolean } | null> {
  let url: string | null = null,
    file = false
  if (typeof be.fileUrl === 'function') {
    url = await be.fileUrl(hash, r).catch(() => null)
    file = !!url
  }
  if (!url) {
    const blob = await be.getBlob(hash).catch(() => null)
    if (!blob) return null
    url = objectURL.createObjectURL(new Blob([blob], { type: playType(r.mime, canPlayType) }))
  }
  return { url, file }
}

// The URLs handed out to show files by, counted so the last release revokes them.
function urlCache(deps: UrlCacheDeps) {
  const { ready, index, backend, objectURL, revokeDelayMs, now } = deps
  // hash → { url, refs, timer, file }  (file: a phone's file URL, which is never revoked)
  const urls = new Map<string, UrlEntry>()
  const making = new Map<string, Promise<string | null>>() // hash → the url() in progress, so two callers make one

  const revokeNow = (hash: string): void => {
    const u = urls.get(hash)
    if (!u) return
    if (u.timer) clearTimeout(u.timer)
    urls.delete(hash)
    if (!u.file) {
      try {
        objectURL.revokeObjectURL(u.url)
      } catch {
        /* already gone */
      }
    }
  }

  return {
    urls,
    revokeNow,
    url: async (hash: string): Promise<string | null> => {
      await ready()
      const have = urls.get(hash)
      if (have) {
        useEntry(have)
        return have.url
      }
      const pending = making.get(hash)
      if (pending) {
        const u = await pending
        if (u) useEntry(urls.get(hash))
        return u
      }
      const r = index.get(hash)
      if (!r) return null
      const job = (async (): Promise<string | null> => {
        const made = await makeUrl(backend(), hash, r, deps)
        if (!made) return null
        urls.set(hash, { url: made.url, refs: 0, timer: null, file: made.file })
        return made.url
      })()
      making.set(hash, job)
      let url: string | null
      try {
        url = await job
      } finally {
        making.delete(hash)
      }
      const entry = url && urls.get(hash)
      if (!entry) return null // not here, or removed while the URL was being made
      entry.refs++
      // When it was last shown decides what goes first when the cache is full; an hour is
      // precise enough, and a write per display would be one per scroll.
      if (!t0(r.shownAt) || t0(r.shownAt) + HOUR <= now()) {
        r.shownAt = now()
        backend()
          .patch(hash, { shownAt: r.shownAt })
          .catch(() => {})
      }
      return url
    },
    release: (hash: string): void => {
      const u = urls.get(hash)
      if (!u) return
      u.refs = Math.max(0, u.refs - 1)
      if (u.refs || u.timer) return
      u.timer = setTimeout(() => {
        const cur = urls.get(hash)
        if (cur && !cur.refs) revokeNow(hash)
      }, revokeDelayMs)
    }
  }
}

export function createMediaStore(
  backend: Backend,
  {
    fallback = memoryBackend,
    now = () => Date.now(),
    objectURL = globalThis.URL,
    revokeDelayMs = 30000,
    canPlayType = defaultCanPlay
  }: StoreOptions = {}
) {
  let be = backend
  let opening: Promise<void> | null = null
  let persistent = !!backend.persistent
  const index = new Map<string, MediaMeta>()
  const listeners = new Set<() => void>()

  const emit = () => {
    for (const fn of listeners) {
      try {
        fn()
      } catch {
        /* a listener's own problem */
      }
    }
  }

  const ready = (): Promise<void> => {
    if (!opening) {
      opening = (async () => {
        let ok = false
        try {
          ok = await be.open()
        } catch {
          ok = false
        }
        if (!ok) {
          be = fallback()
          persistent = false
          await be.open()
        } else persistent = !!be.persistent
        try {
          for (const r of await be.all()) index.set(r.hash, r)
        } catch {
          /* an empty index then */
        }
        emit()
      })()
    }
    return opening
  }

  const cache = urlCache({ ready, index, backend: () => be, objectURL, revokeDelayMs, canPlayType, now })
  const revokeNow = cache.revokeNow
  const holds = holdCounter()

  const store = {
    ready,
    /** Marks files as a draft's (an editor that is open) until the returned function is called.
     *  The local clean-up keeps what is held however long ago it was put: its one-hour grace is
     *  for a draft abandoned, not for one still being written. In memory only — a draft does not
     *  outlive its tab. */
    hold: holds.hold,
    isHeld: holds.isHeld,
    get persistent(): boolean {
      return persistent
    },
    get backendName(): string {
      return be.name
    },
    subscribe(fn: () => void): () => boolean {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },

    async has(hash: string): Promise<boolean> {
      await ready()
      return index.has(hash)
    },
    /** The record with its blob, or null. */
    async get(hash: string): Promise<StoredMedia | null> {
      await ready()
      const r = index.get(hash)
      if (!r) return null
      const blob = await be.getBlob(hash).catch(() => null)
      if (!blob) return null
      return { blob, mime: r.mime, size: r.size, pending: !!r.pending, rejected: !!r.rejected }
    },
    /** Keeps `blob` under `hash`. The same hash is the same bytes, so a second put only updates
     *  the record — `pending` as the caller says: false when the server has just sent it. */
    async put(
      hash: string,
      blob: Blob,
      { mime, pending = true, food }: { mime?: string; pending?: boolean; food?: boolean } = {}
    ): Promise<void> {
      if (!mime || !MEDIA_MIMES[mime]) throw new Error('media-store: not a media type: ' + String(mime))
      await ready()
      const t = now()
      const cur = index.get(hash)
      if (cur) {
        const fields: Partial<MediaMeta> = { pending: !!pending, rejected: pending ? !!cur.rejected : false, putAt: t }
        if (food) fields.food = true
        index.set(hash, { ...cur, ...fields })
        await be.patch(hash, fields)
      } else {
        const rec: MediaMeta = {
          hash,
          mime,
          size: blob.size,
          putAt: t,
          shownAt: 0,
          pending: !!pending,
          rejected: false,
          ...(food ? { food } : {})
        }
        await be.put(rec, blob)
        index.set(hash, rec)
      }
      emit()
    },
    /** A URL to show the file by, or null when it is not here. Release it when done. */
    url: cache.url,
    release: cache.release,
    async markSynced(hash: string): Promise<void> {
      await ready()
      const r = index.get(hash)
      if (!r || (!r.pending && !r.rejected)) return
      Object.assign(r, { pending: false, rejected: false })
      await be.patch(hash, { pending: false, rejected: false })
      emit()
    },
    /** It is no food's picture any more: the clean-up takes it, unless something else needs it. */
    async dropFood(hash: string): Promise<void> {
      await ready()
      const r = index.get(hash)
      if (!r?.food) return
      Object.assign(r, { food: false, pending: false })
      await be.patch(hash, { food: false, pending: false })
    },
    async markRejected(hash: string): Promise<void> {
      await ready()
      const r = index.get(hash)
      if (!r || r.rejected) return
      r.rejected = true
      await be.patch(hash, { rejected: true })
      emit()
    },
    async remove(hash: string): Promise<void> {
      await ready()
      if (!index.has(hash)) return
      revokeNow(hash)
      index.delete(hash)
      await be.remove(hash).catch(() => {})
      emit()
    },
    /** Deletes every record not in `keep`, except those put at or after `keepPutAfter` — a file
     *  picked meanwhile in an editor that is still open, or by another tab, and a food's picture the
     *  server does not have yet. */
    async retainOnly(
      keep: ReadonlySet<string>,
      { keepPutAfter = now() }: { keepPutAfter?: number } = {}
    ): Promise<number> {
      await ready()
      let removed = 0
      for (const [hash, r] of [...index]) {
        if (keep.has(hash) || (r.food && r.pending) || (r.putAt || 0) >= keepPutAfter) continue
        revokeNow(hash)
        index.delete(hash)
        await be.remove(hash).catch(() => {})
        removed++
      }
      if (removed) emit()
      return removed
    },
    async clearAll(): Promise<void> {
      await ready()
      for (const hash of [...cache.urls.keys()]) revokeNow(hash)
      index.clear()
      await be.clear().catch(() => {})
      emit()
    },
    async list(): Promise<MediaMeta[]> {
      await ready()
      return [...index.values()].map(r => ({ ...r }))
    },
    async usage(): Promise<{ bytes: number; count: number }> {
      await ready()
      let bytes = 0
      for (const r of index.values()) bytes += r.size || 0
      return { bytes, count: index.size }
    },
    async pendingHashes(): Promise<Set<string>> {
      await ready()
      return store.pendingNow()
    },
    /** The pending hashes as the index holds them right now — empty before it has loaded. For
     *  the sign-out check (lib/media-owed.ts), which cannot wait. */
    pendingNow(): Set<string> {
      return new Set([...index.values()].filter(r => r.pending).map(r => r.hash))
    },
    /** The rejected hashes, for Settings to say what the server would not take. */
    rejectedNow(): Set<string> {
      return new Set([...index.values()].filter(r => r.rejected).map(r => r.hash))
    }
  }
  return store
}
export type MediaStore = ReturnType<typeof createMediaStore>

const t0 = (v: unknown): number => (typeof v === 'number' ? v : 0)

let shared: MediaStore | null = null
/** The app's store: the phone's folder in the mobile build, IndexedDB everywhere else. Made on
 *  first use, so importing this module opens nothing. */
export function getMediaStore(): MediaStore {
  if (!shared) shared = createMediaStore(MOBILE ? fsBackend() : idbBackend())
  return shared
}
/** Whether anything in this session has used the store (the sync at start, the editor, a
 *  thumbnail) and so made and opened it. */
export const mediaStoreInUse = (): boolean => shared !== null
/** Tests only: swap the shared store (null makes a fresh one on next use). */
export function _setMediaStore(s: MediaStore | null): void {
  shared = s
}

/** The shared store under the name the rest of the app uses. A thin forwarder, so that importing
 *  it is free and a test can swap what it forwards to (_setMediaStore). */
export const mediaStore: MediaStore = new Proxy({} as MediaStore, {
  get(_, key) {
    const s = getMediaStore()
    const v: unknown = Reflect.get(s, key)

    return typeof v === 'function' ? (v.bind(s) as unknown) : v
  }
})
