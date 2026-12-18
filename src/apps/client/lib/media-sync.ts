/* Photos and videos of custom exercises and of logged workouts between this device and its server.
 *
 * ONE mechanism for every move between modes, keyed by content hash and safe to repeat: ask the
 * server which of the state's files it lacks (POST /api/media/missing), then send the ones this
 * device holds (PUT /api/media/{hash}). That covers, without a special case each:
 *  - a guest signing up or in (adoptProfile keeps the guest's exercises, their refs point at
 *    files in this browser's store, and they go up),
 *  - a phone in local mode being paired (the same, from the phone's folder),
 *  - a stash handed back after a forced sign-out (applyStash, then its files go up),
 *  - a backup imported from a zip (its files come in as pending),
 *  - the server having dropped a file after its grace period (any device that still has it
 *    sends it again),
 *  - a server without media: nothing is sent, the files stay here and pending, and Settings
 *    says they are waiting.
 * Downloads go the other way (fetchToStore): each is checked against its hash and its type before
 * it is kept, so a login page or a proxy's answer is never stored under a file's name.
 *
 * It also keeps the local store tidy (localMediaGc) and makes the plan's custom media local ahead
 * of time (startCustomMediaPrefetch), so a workout opened without a network still shows them.
 */
import { keptHashes, referencedFiles, uploadableFiles, MEDIA_MIMES } from '@forklift/core/media-refs'
import { sniffKind } from './media-sniff.ts'
import { sha256Hex } from './sha256.ts'
import { mediaStore as sharedStore } from './media-store.ts'
import { api, apiBlob, apiUpload } from './api.ts'
import { prefetchAllowed } from './prefetch-allowed.ts'
import {
  MB,
  BG_UPLOAD_METERED_MAX_MB,
  LOCAL_CACHE_MAX_MB,
  LOCAL_GC_GRACE_MS,
  limitsFrom,
  fmtMB
} from './media-limits.ts'
import { MOBILE, nativeLoad } from './mobile.ts'
import { registerMediaRunner, publishMediaStatus, pendingRefCount, loadPending } from './media-owed.ts'
import { t } from '@forklift/core/i18n'
import type { ApiError } from './api.ts'
import type { MediaFile } from '@forklift/core/media-refs'
import type { MediaStore, StoredMedia } from './media-store.ts'
import type { StoreApi } from 'zustand'
import type { StoreState } from '../store/useStore.ts'

/** The app store (store/useStore), handed in by start() so tests can give their own. */
export type AppStore = StoreApi<StoreState>
/** What fetchToStore checks a download against: the type and size the state says. */
interface Expect {
  mime?: unknown
  size?: unknown
}
interface SyncOpts {
  force?: boolean
  retryRejected?: boolean
}
interface Deps {
  media: MediaStore
  api: typeof api
  apiBlob: typeof apiBlob
  apiUpload: typeof apiUpload
  sha256: typeof sha256Hex
  allowed: () => boolean
  now: () => number
  toast: (msg: string) => unknown
  locks?: { request?: (name: string, fn: () => Promise<unknown>) => Promise<unknown> } | null
  storage?: Pick<Storage, 'getItem'> | null
  nativeLoad?: (() => Promise<unknown>) | null
  store?: AppStore | null
}
/** The server's count of the media space used. */
type Usage = { bytes?: number; [key: string]: unknown }
type Backoff = Map<string, { step: number; until: number }>
type ErrLike = (ApiError & { data?: Record<string, unknown> }) | null | undefined
const errOf = (e: unknown): ErrLike => e as ErrLike

const MIN = 60000
const DEDUPE_MS = 10 * MIN
const SETTLE_BUDGET_MS = 60000
const MISSING_CHUNK = 1000
const UPLOAD_BACKOFF = [1, 2, 5, 15, 60].map(m => m * MIN)
const MISSING_BACKOFF = [30000, 2 * MIN, 10 * MIN, 30 * MIN]
// How many of the latest workouts with photos or videos get their posters made local ahead of
// time: the history's first screens, a few KB each.
const RECENT_WORKOUT_POSTERS = 20
// Refusals that will not change by trying again: the file stays here, pending, and is not
// offered again until someone asks (the Settings row).
const REJECTED = new Set([
  'media-too-large',
  'media-type',
  'media-invalid',
  'media-too-long',
  'proxy-too-large',
  'hash-mismatch'
])
const PERSISTED_KEY = 'gym_state_v1'

const hasSetMedia = (w: unknown): boolean => {
  const x = w as { entries?: { sets?: { media?: unknown }[] }[] } | null | undefined
  return (
    Array.isArray(x?.entries) &&
    x.entries.some(e => Array.isArray(e?.sets) && e.sets.some(s => Array.isArray(s?.media) && s.media.length))
  )
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const isNetwork = (e: ErrLike) => !e || e.status == null || e.code === 'timeout' || e.code === 'network'

const withDefaults = (deps: Partial<Deps>): Deps => ({
  media: sharedStore,
  // Reached through arrows, so a test that mocks lib/api.ts without these never trips over
  // them before a sync actually runs.
  api: (...a) => api(...a),
  apiBlob: (...a) => apiBlob(...a),
  apiUpload: (...a) => apiUpload(...a),
  sha256: sha256Hex,
  allowed: () => prefetchAllowed(),
  now: () => Date.now(),
  toast: (msg: string) => import('../store/useUI.ts').then(({ useUI }) => useUI.getState().toast(msg)).catch(() => {}),
  locks: globalThis.navigator?.locks as Deps['locks'],
  storage: (() => {
    try {
      return globalThis.localStorage
    } catch {
      return null
    }
  })(),
  // The phone's file mirror of the state (lib/mobile.ts), read by the local clean-up: on a
  // phone it is the durable copy and can be newer than localStorage (evicted WebView storage,
  // a write refused for room), so what it refers to is kept even if memory does not know it yet.
  nativeLoad: MOBILE ? () => nativeLoad() : null,
  ...deps
})

/** What one sync instance keeps between calls; its parts below all share it. */
interface Ctx {
  d: Deps
  store: AppStore | null
  lastRun: { refs: string; at: number; complete: boolean }
  retryNotBefore: number
  gcWaiting: boolean // a clean-up asked for before boot finished, run once it has
  quotaTold: boolean
  rejectTold: Set<string>
  upBackoff: Backoff // hash → { step, until }
  missBackoff: Backoff // hash → { step, until }
  fetching: Map<string, Promise<boolean>> // hash → the download in flight
  writing: Set<Promise<unknown>> // local store writes in flight (a download being kept)
  epoch: number
}

/* GHSA-699c-6p5r-q574. Every run, download and clean-up belongs to the account it started under
   (`ticket`). Another tab of this browser can sign out and in as someone else while one is still
   going: the session cookie is then the new account's, and an upload sent in the old one's name
   landed in the new one's folder. So each step after an await checks the ticket is still current
   before it touches the server or the local store, every request names the account it is meant
   for (the server refuses another with 409), and a sign-out's settle() ends the epoch, which
   calls off whatever it did not wait for. */
const accountOf = (c: Ctx) => c.store?.getState().user?.id ?? null
const ticketFor = (c: Ctx) => ({ uid: accountOf(c), epoch: c.epoch })
type Ticket = ReturnType<typeof ticketFor>
const current = (c: Ctx, tk: Ticket) => tk.epoch === c.epoch && tk.uid != null && accountOf(c) === tk.uid
const forAccount = (uid: unknown) => ({ 'X-ForkLift-Account': String(uid) })
const Gone = () => Object.assign(new Error('account changed'), { code: 'account-changed' })
const mismatch = (e: ErrLike) => e?.code === 'account-mismatch' || e?.data?.code === 'account-mismatch'
const coded = (code: string) => Object.assign(new Error(code), { code })

const bump = (c: Ctx, map: Backoff, hash: string, steps: readonly number[]) => {
  const cur = map.get(hash)
  const step = cur ? Math.min(cur.step + 1, steps.length - 1) : 0
  map.set(hash, { step, until: c.d.now() + (steps[step] as number) })
}
const active = (c: Ctx, map: Backoff, hash: string) => (map.get(hash)?.until || 0) > c.d.now()
const withLock = (c: Ctx, name: string, fn: () => Promise<unknown>) =>
  c.d.locks && typeof c.d.locks.request === 'function' ? c.d.locks.request(name, fn) : fn()

const publishPending = async (c: Ctx, extra: Record<string, unknown>) => {
  const S = c.store?.getState().S
  publishMediaStatus({ pending: S ? pendingRefCount(S) : 0, ...extra })
}

/* ---------------------------------------------------------------- the run: missing, then upload */

/** What a run counts as it goes through the missing files. */
interface Tally {
  deferred: number
  unavailable: number
  rejected: number
  skipped: number
  stopped: boolean
  added: number
}
interface RunCtx {
  tk: Ticket
  still: () => void
  headers: Record<string, string>
  force: boolean
  retryRejected: boolean
  capOf: (mime: string | undefined) => number
  tally: Tally
}

// The server's config with media on, asking for it if boot could not; null when there is none.
async function mediaConfig(st: StoreState, still: () => void) {
  // A boot without a network leaves the config unknown; ask again rather than decide on nothing.
  let cfg = st.config
  if (!cfg && typeof st.loadConfig === 'function') cfg = await st.loadConfig()
  still()
  return cfg?.media ? cfg : null
}

// The largest file of its kind this server takes.
function capFor(lim: ReturnType<typeof limitsFrom>) {
  return (mime: string | undefined): number => {
    const kind = mime ? MEDIA_MIMES[mime]?.kind : undefined
    return Math.round((kind === 'video' ? lim.videoMB : kind === 'gif' ? lim.gifMB : lim.imageMB) * MB)
  }
}

// Asks the server which of `refs` it lacks, in chunks; the usage it reports comes along.
async function askMissing(c: Ctx, refs: string[], { still, headers }: Pick<RunCtx, 'still' | 'headers'>) {
  const missing: string[] = []
  let usage: Usage | null = null
  for (let i = 0; i < refs.length; i += MISSING_CHUNK) {
    still()
    const r = await c.d.api<{ missing?: unknown; usage?: Usage | null }>('/api/media/missing', {
      method: 'POST',
      headers,
      body: JSON.stringify({ hashes: refs.slice(i, i + MISSING_CHUNK) })
    })
    still()
    if (Array.isArray(r?.missing)) missing.push(...(r.missing as string[]))
    if (r?.usage) usage = r.usage
  }
  return { missing, usage }
}

// The text of a refusal that trying again will not change.
function refusalText(code: string | undefined, e: ErrLike): string {
  if (code === 'media-type' || code === 'media-invalid')
    return t('That file type isn’t supported. Use a photo, a GIF, or an MP4, MOV or WebM video.')
  if (code === 'media-too-long') return t('That video is too long. Max {0} seconds.', Number(e?.data?.maxSec) || 60)
  return t('The server refused the file as too large.')
}

// Marks a file refused and says so, once per file.
async function refuse(c: Ctx, h: string, r: RunCtx, text: string) {
  await c.d.media.markRejected(h)
  r.tally.rejected++
  if (!c.rejectTold.has(h)) {
    c.rejectTold.add(h)
    c.d.toast(text)
  }
}

// Says once (until an upload gets through again) that the server's space is full.
function tellQuota(c: Ctx, e: ErrLike): void {
  if (c.quotaTold) return
  c.quotaTold = true
  c.d.toast(
    t(
      'Your photo and video space on the server is full ({0} of {1} MB).',
      fmtMB(Number(e?.data?.usedMB) || 0),
      fmtMB(Number(e?.data?.quotaMB) || 0)
    )
  )
}

// An upload that failed: true when the rest of the run stops with it.
async function uploadFailed(c: Ctx, h: string, r: RunCtx, caught: unknown): Promise<boolean> {
  const e = errOf(caught)
  const code = e?.code
  // The server says the session is someone else's now, or this device moved on: stop.
  if (code === 'account-changed' || mismatch(e) || !current(c, r.tk)) throw Gone()
  if (code === 'media-quota') {
    tellQuota(c, e)
    return true
  }
  if (e?.status === 429) {
    c.retryNotBefore = c.d.now() + (Number(e.retryAfter) || 60) * 1000
    return true
  }
  if (REJECTED.has(code ?? '') || e?.status === 413 || e?.status === 415) {
    await refuse(c, h, r, refusalText(code, e))
    return false
  }
  // No network, a stall, a server error, a full disk, a refused session: this one waits,
  // and so does the rest of the run — the next trigger (the network coming back, the next
  // sync) tries again.
  bump(c, c.upBackoff, h, UPLOAD_BACKOFF)
  return true
}

// Why a file the server lacks is not sent this run, counted; null when it is to be sent.
async function holdBack(c: Ctx, h: string, rec: StoredMedia | null, r: RunCtx): Promise<boolean> {
  const { tally } = r
  if (!rec) {
    tally.unavailable++
    return true
  } // nobody here has it: shown as missing until someone sends it
  if (rec.rejected && !r.retryRejected) {
    tally.rejected++
    return true
  }
  // Over this server's cap for its kind (a phone picked it under the defaults, or the caps
  // came down since): refused here, as the server would. Sent, a body more than twice the cap
  // can end in a reset rather than the 413, which reads as no network — backed off and
  // tried again for ever, and a forced run would stop at it every time.
  if ((rec.size as number) > r.capOf(rec.mime)) {
    await refuse(c, h, r, t('The server refused the file as too large.'))
    return true
  }
  if (!r.force && (rec.size as number) > BG_UPLOAD_METERED_MAX_MB * MB && !c.d.allowed()) {
    tally.deferred++
    return true
  } // big files wait for Wi-Fi
  if (!r.force && active(c, c.upBackoff, h)) {
    tally.skipped++
    return true
  }
  return false
}

// Sends one file the server lacks: true when the rest of the run stops.
async function uploadOne(c: Ctx, h: string, r: RunCtx): Promise<boolean> {
  r.still()
  const rec = await c.d.media.get(h)
  r.still()
  if (await holdBack(c, h, rec, r)) return false
  const file = rec as StoredMedia
  try {
    r.still()
    const res = await c.d.apiUpload('/api/media/' + h, file.blob, file.mime as string, { headers: r.headers })
    r.still()
    await c.d.media.markSynced(h)
    c.upBackoff.delete(h)
    c.quotaTold = false
    if (res && (res as { existed?: unknown }).existed === false) r.tally.added += file.size as number
    return false
  } catch (caught) {
    return uploadFailed(c, h, r, caught)
  }
}

interface Plan {
  cfg: NonNullable<StoreState['config']>
  refs: string[]
  key: string
  still: () => void
  headers: Record<string, string>
}

// What a run is to ask the server about, or null when there is nothing to do (signed out, no
// media on the server, nothing referenced, the same files asked about a moment ago, a 429).
async function planRun(c: Ctx, tk: Ticket, { force = false, retryRejected = false }: SyncOpts): Promise<Plan | null> {
  if (!c.store) return null
  const st = c.store.getState()
  if (!st.user) {
    await publishPending(c, { usage: null })
    return null
  }
  const still = () => {
    if (!current(c, tk)) throw Gone()
  }
  const headers = forAccount(tk.uid)
  const cfg = await mediaConfig(st, still)
  if (!cfg?.media) {
    await publishPending(c, { usage: null })
    return null
  }
  // A set's form video kept on its phone, or any set video on a server that does not keep
  // them (media.sets), is neither asked about nor sent (media-refs.ts uploadableFiles).
  const files = uploadableFiles(st.S, {
    sets: !!cfg.media.sets,
    sounds: !!cfg.media.sounds,
    avatar: !!cfg.media.avatar
  })
  const refs = files.map(f => f.hash)
  // Nothing referenced (a reset, everything deleted) forgets the last run: the same files coming
  // back from a backup within ten minutes are new to the server again, not a repeat of that run.
  if (!refs.length) {
    c.lastRun = { refs: '', at: 0, complete: false }
    await publishPending(c, { deferred: 0, rejected: 0, unavailable: 0 })
    return null
  }
  const key = refs.join(',')
  if (!force && c.lastRun.complete && c.lastRun.refs === key && c.d.now() - c.lastRun.at < DEDUPE_MS) return null
  if (!force && c.d.now() < c.retryNotBefore) return null
  if (retryRejected) {
    c.missBackoff.clear()
    c.rejectTold.clear()
  }
  return { cfg, refs, key, still, headers }
}

// askMissing, with a failure remembered (and a 429's wait kept); null when it failed.
async function missingOrWait(c: Ctx, tk: Ticket, plan: Plan) {
  try {
    return await askMissing(c, plan.refs, plan)
  } catch (caught) {
    const e = errOf(caught)
    if (e?.code === 'account-changed' || mismatch(e) || !current(c, tk)) throw Gone()
    c.lastRun = { refs: plan.key, at: c.d.now(), complete: false }
    if (e?.status === 429) c.retryNotBefore = c.d.now() + (Number(e.data?.retryAfter) || 60) * 1000
    return null
  }
}

async function runFor(c: Ctx, tk: Ticket, { force = false, retryRejected = false }: SyncOpts = {}) {
  const plan = await planRun(c, tk, { force, retryRejected })
  if (!plan) return
  const asked = await missingOrWait(c, tk, plan)
  if (!asked) return
  const { missing } = asked
  let { usage } = asked
  const { refs, key, still, headers } = plan
  const missingSet = new Set(missing)
  for (const h of refs) {
    if (missingSet.has(h)) continue
    c.missBackoff.delete(h) // the server has it: a device showing it as missing may ask again
    c.upBackoff.delete(h)
    still()
    await c.d.media.markSynced(h)
  }
  const tally: Tally = { deferred: 0, unavailable: 0, rejected: 0, skipped: 0, stopped: false, added: 0 }
  const r: RunCtx = { tk, still, headers, force, retryRejected, capOf: capFor(limitsFrom(plan.cfg)), tally }
  for (const h of missing) {
    if (await uploadOne(c, h, r)) {
      tally.stopped = true
      break
    }
  }
  const { deferred, rejected, unavailable } = tally
  c.lastRun = { refs: key, at: c.d.now(), complete: !tally.stopped && !deferred && !tally.skipped }
  if (usage && tally.added) usage = { ...usage, bytes: (usage.bytes || 0) + tally.added }
  await publishPending(c, { usage, deferred, rejected, unavailable })
}

/* ---------------------------------------------------------------- downloads */

// The rejection for a download the server did not answer with the file.
function downloadError(c: Ctx, hash: string, caught: unknown): Error {
  const e = errOf(caught)
  if (e?.status === 404) {
    bump(c, c.missBackoff, hash, MISSING_BACKOFF)
    return coded('missing')
  }
  if (e?.code === 'not-paired' || e?.status === 401) return coded('unavailable')
  if (isNetwork(e)) return coded('offline')
  return coded('integrity')
}

async function download(c: Ctx, tk: Ticket, hash: string, expect: Expect | null, force: boolean): Promise<boolean> {
  if (!force && active(c, c.missBackoff, hash)) throw coded('missing')
  const gone = () => coded('unavailable')
  if (!current(c, tk)) throw gone()
  let blob: Blob
  try {
    blob = await c.d.apiBlob('/api/media/' + hash, {
      expectSize: typeof expect?.size === 'number' ? expect.size : undefined
    })
  } catch (caught) {
    throw downloadError(c, hash, caught)
  }
  if (!current(c, tk)) throw gone()
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const sniffed = sniffKind(bytes.subarray(0, 64))
  const mime = sniffed?.mime
  if (!mime || !MEDIA_MIMES[mime] || (expect?.mime && mime !== expect.mime) || (await c.d.sha256(bytes)) !== hash) {
    throw coded('integrity')
  }
  // Signed out or in as someone else meanwhile: the file is not kept for them.
  if (!current(c, tk)) throw gone()
  const w = Promise.resolve(c.d.media.put(hash, new Blob([bytes], { type: mime }), { mime, pending: false }))
  c.writing.add(w)
  try {
    await w
  } finally {
    c.writing.delete(w)
  }
  c.missBackoff.delete(hash)
  return true
}

/* ---------------------------------------------------------------- the local clean-up */

// Every hash something still needs: memory, the saved copy, the stashes, the phone's mirror.
// Null when a stash or the mirror could not be read: then nothing is deleted.
async function liveHashes(c: Ctx, st: StoreState): Promise<Set<string> | null> {
  const live = keptHashes(st.S)
  try {
    const raw = c.d.storage?.getItem(PERSISTED_KEY)
    if (raw) for (const h of keptHashes(JSON.parse(raw) as unknown)) live.add(h)
  } catch {
    /* an unreadable copy keeps nothing extra */
  }
  try {
    if (typeof st.stashedMediaHashes === 'function') for (const h of await st.stashedMediaHashes()) live.add(h)
  } catch {
    return null
  } // the stash could not be read: delete nothing rather than guess
  // A second guard on a phone: the mirror is read even after boot, since a copy that failed
  // to reach localStorage lives only there and in memory, and memory may already have moved on.
  try {
    if (c.d.nativeLoad) {
      const saved = await c.d.nativeLoad()
      if (saved) for (const h of keptHashes(saved)) live.add(h)
    }
  } catch {
    return null
  } // the mirror could not be read: delete nothing rather than guess
  return live
}

type Listed = Awaited<ReturnType<MediaStore['list']>>[number]

// Signed in: evicts main files safely on the server, least recently shown first, until the
// store is under LOCAL_CACHE_MAX_MB.
async function evict(
  c: Ctx,
  st: StoreState,
  keep: (r: Listed) => boolean,
  held: (r: Listed) => boolean,
  cutoff: number,
  mine: () => boolean
) {
  const left = (await c.d.media.list()).filter(keep)
  let bytes = left.reduce((n, r) => n + (r.size || 0), 0)
  if (bytes <= LOCAL_CACHE_MAX_MB * MB) return
  const refs = referencedFiles(st.S)
  const posters = new Set(refs.filter(f => f.poster).map(f => f.hash))
  const inState = new Set(refs.map(f => f.hash))
  const candidates = left
    .filter(r => !r.pending && !posters.has(r.hash) && !held(r) && (r.putAt || 0) < cutoff)
    .sort((a, b) => Number(inState.has(a.hash)) - Number(inState.has(b.hash)) || (a.shownAt || 0) - (b.shownAt || 0))
  for (const r of candidates) {
    if (bytes <= LOCAL_CACHE_MAX_MB * MB || !mine()) break
    await c.d.media.remove(r.hash)
    bytes -= r.size || 0
  }
}

async function gcLocked(c: Ctx, tk: Ticket) {
  // Started under another account than the one signed in now: its idea of what is live is
  // not this one's, so nothing is deleted on it.
  const mine = () => tk.epoch === c.epoch && accountOf(c) === tk.uid
  if (!mine()) return
  if (!c.store) return
  const st = c.store.getState()
  const live = await liveHashes(c, st)
  if (!live) return
  // A file an open editor holds as its draft is live too, however long the editor has been open.
  const held = (r: { hash: string }) => typeof c.d.media.isHeld === 'function' && c.d.media.isHeld(r.hash)
  const cutoff = c.d.now() - LOCAL_GC_GRACE_MS
  const all = await c.d.media.list()
  for (const r of all) {
    if (!mine()) return
    if (!live.has(r.hash) && !held(r) && (r.putAt || 0) < cutoff) await c.d.media.remove(r.hash)
  }
  if (!st.user || !mine()) return
  await evict(c, st, r => live.has(r.hash) || held(r) || (r.putAt || 0) >= cutoff, held, cutoff, mine)
}

/* ---------------------------------------------------------------- prefetch */

// The files to have local ahead of time: the plan's and the session's custom media, and the
// posters of the latest workouts with photos or videos.
function prefetchWanted(st: StoreState): MediaFile[] {
  const S = st.S
  const ids = new Set<unknown>()
  ;(S?.routines || []).forEach(r =>
    (r?.ex || []).forEach(e => {
      if (e?.id) ids.add(e.id)
    })
  )
  ;(S?.active?.entries || []).forEach(en => {
    if (en?.id) ids.add(en.id)
  })
  const used = {
    customEx: (S?.customEx || []).filter(c => c && ids.has(c.id)),
    // Your own picture on a planned built-in exercise is what its card shows: fetched early too.
    exMedia: Object.fromEntries(
      Object.entries(S?.exMedia && typeof S.exMedia === 'object' ? S.exMedia : {}).filter(([id]) => ids.has(id))
    )
  }
  const withMedia = (Array.isArray(S?.workouts) ? S.workouts : []).filter(
    w => (Array.isArray(w?.media) && w.media.length) || hasSetMedia(w)
  )
  // Set videos count as workouts with media too; one kept on the phone that filmed it is never
  // asked for (uploadableFiles).
  const posters = uploadableFiles(
    { workouts: withMedia.slice(-RECENT_WORKOUT_POSTERS) },
    { sets: !!st.config?.media?.sets }
  ).filter(f => f.poster)
  return [...referencedFiles(used), ...posters]
}

// Whether a store update touched what the prefetch looks at.
const prefetchInputsSame = (a: StoreState['S'] | undefined, b: StoreState['S'] | undefined): boolean =>
  a?.routines === b?.routines &&
  a?.active === b?.active &&
  a?.customEx === b?.customEx &&
  a?.exMedia === b?.exMedia &&
  a?.workouts === b?.workouts

/**
 * One sync. `deps` are what it talks to — the app store (getState/subscribe), the local media
 * store, the transports — all injectable, which is how media-sync.test.js runs it.
 */
export function createMediaSync(deps: Partial<Deps> = {}) {
  const d = withDefaults(deps)
  const c: Ctx = {
    d,
    store: d.store || null,
    lastRun: { refs: '', at: 0, complete: false },
    retryNotBefore: 0,
    gcWaiting: false,
    quotaTold: false,
    rejectTold: new Set<string>(),
    upBackoff: new Map(),
    missBackoff: new Map(),
    fetching: new Map(),
    writing: new Set(),
    epoch: 0
  }
  let running: Promise<void> | null = null
  let again: SyncOpts | null = null

  async function run(opts: SyncOpts = {}) {
    const tk = ticketFor(c)
    try {
      await runFor(c, tk, opts)
    } catch (caught) {
      const e = errOf(caught)
      if (e?.code !== 'account-changed') throw e
      // Called off for another account: none of what it learnt is the next account's.
      c.lastRun = { refs: '', at: 0, complete: false }
    }
  }

  /** Makes the state's files and the server agree, once at a time (a second call while one runs
   *  is folded into one more run after it). `force` skips the 10-minute dedupe, the upload
   *  backoff and the wait for Wi-Fi; `retryRejected` also offers again what the server refused. */
  function syncMedia(opts: SyncOpts = {}): Promise<void> {
    if (running) {
      again = { force: !!(again?.force || opts.force), retryRejected: !!(again?.retryRejected || opts.retryRejected) }
      return running
    }
    running = (async () => {
      try {
        await withLock(c, 'opengym-media-sync', () => run(opts))
      } catch {
        /* best effort: the next trigger tries again */
      } finally {
        running = null
        if (again) {
          const a = again
          again = null
          syncMedia(a)
        }
      }
    })()
    return running
  }

  /** Before a sign-out decides: the run in flight, then one forced run, at most 60 s. Whatever is
   *  still going after that is called off (a new epoch), and a download being written to the
   *  local store is waited for, so nothing of this account lands after the sign-out cleared it. */
  async function settle() {
    if (running) await running.catch(() => {})
    await Promise.race([syncMedia({ force: true }), sleep(SETTLE_BUDGET_MS)])
    c.epoch++
    await Promise.allSettled([...c.writing])
  }

  /**
   * Downloads one file into the local store, checked: its sha256 must be its name and its
   * first bytes must be the type the state says (`expect.mime`), and an answer longer than the
   * state says (`expect.size`) is not even read. Resolves true once it is stored. Rejects with
   * code 'missing' (the server does not have it — the per-hash backoff then keeps devices from
   * asking every render), 'offline', 'integrity' or 'unavailable' (no server to ask). `force`
   * asks past that backoff — a tap on a tile that failed.
   */
  function fetchToStore(
    hash: string,
    expect: Expect | null = {},
    { force = false }: { force?: boolean } = {}
  ): Promise<boolean> {
    const inFlight = c.fetching.get(hash)
    if (inFlight) return inFlight
    const job = download(c, ticketFor(c), hash, expect, force)
    c.fetching.set(hash, job)
    job.catch(() => {}).finally(() => c.fetching.delete(hash))
    return job
  }
  /** Whether a download of `hash` would be tried now (not inside a 'missing' backoff). */
  const mayFetch = (hash: string): boolean => !active(c, c.missBackoff, hash)

  /**
   * Deletes the local files nothing needs any more. Live = what the state in memory references,
   * what the saved copy references (another tab may be on an older or newer one), what any stash
   * references, what an open editor holds as its draft (mediaStore.hold), and anything put in the
   * last hour (a draft abandoned without closing, or another tab's). Signed in, the store is then kept under LOCAL_CACHE_MAX_MB by evicting main files
   * that are safely on the server, least recently shown first; posters the state references and
   * pending files are never evicted, and a guest's or a local phone's referenced files are never
   * evicted at all — for them this is the only copy.
   *
   * Not before boot has finished (`ready`): until then the state in memory can be the one
   * localStorage held while the copy boot is about to restore — the phone's file mirror, the
   * server's pull — refers to files memory does not know yet, and on a phone in local mode those
   * files are the only copy. A call that comes too early is remembered and runs once `ready`
   * flips (start). Resolves false when it did not run.
   */
  async function localMediaGc(): Promise<boolean> {
    if (!c.store) return false
    if (!c.store.getState().ready) {
      c.gcWaiting = true
      return false
    }
    c.gcWaiting = false
    const tk = ticketFor(c)
    await withLock(c, 'opengym-media', () => gcLocked(c, tk))
    return true
  }

  /**
   * Makes the posters and files of every custom exercise in the plan and in the session in
   * progress local, so they show without a network — and the posters of the photos and videos
   * of the most recent workouts that have some (RECENT_WORKOUT_POSTERS), so the history's
   * thumbnails do too; their main files come down when one is opened. Signed in only (nothing to
   * fetch from otherwise), and only on a connection that is not metered (prefetchAllowed).
   */
  function startCustomMediaPrefetch({ delay = 8000 }: { delay?: number } = {}): () => void {
    if (!c.store) return () => {}
    // Read each time, as the store can be swapped (_setStore); it is set from here on.
    const app = () => c.store as AppStore
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    const runPrefetch = async () => {
      timer = undefined
      const st = app().getState()
      if (busy || !st.user || !st.config?.media || !d.allowed()) return
      busy = true
      try {
        for (const f of prefetchWanted(app().getState())) {
          if (!d.allowed()) break
          if ((await d.media.has(f.hash)) || !mayFetch(f.hash)) continue
          try {
            await fetchToStore(f.hash, f)
          } catch (caught) {
            const e = errOf(caught)
            if (e?.code === 'offline' || e?.code === 'unavailable') break
          }
        }
      } finally {
        busy = false
      }
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void runPrefetch(), delay)
    }
    let seen = app().getState().S
    const unsub = app().subscribe(s => {
      if (prefetchInputsSame(s.S, seen)) return
      seen = s.S
      schedule()
    })
    globalThis.addEventListener?.('online', schedule)
    schedule()
    return () => {
      unsub()
      clearTimeout(timer)
      globalThis.removeEventListener?.('online', schedule)
    }
  }

  /**
   * Wires it all to the app store: a run 2 s after the referenced files change, a sync lands
   * (sync.lastSynced moves) or the account changes; a forced one when the network comes back;
   * the local clean-up once the app is idle and 10 s after the references change — both only
   * once boot has finished, and one asked for before that runs when it does. The references
   * are compared as a joined string, because every update clones the state and S.customEx is a
   * new array each time.
   */
  function start(appStore: AppStore): () => void {
    c.store = appStore
    loadPending()
    registerMediaRunner({ settle })
    let timer: ReturnType<typeof setTimeout> | undefined
    let pendingForce = false
    const schedule = (ms: number, force = false) => {
      pendingForce = pendingForce || force
      clearTimeout(timer)
      timer = setTimeout(() => {
        const f = pendingForce
        pendingForce = false
        timer = undefined
        void syncMedia({ force: f })
      }, ms)
    }
    let gcTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleGc = (ms: number) => {
      clearTimeout(gcTimer)
      gcTimer = setTimeout(() => {
        gcTimer = undefined
        localMediaGc().catch(() => {})
      }, ms)
    }
    const refsKey = (S: unknown) => [...keptHashes(S)].sort().join(',')
    let prev = appStore.getState()
    let prevRefs = refsKey(prev.S)
    const unsub = appStore.subscribe(s => {
      const refs = s.S === prev.S ? prevRefs : refsKey(s.S)
      const moved = refs !== prevRefs
      if (moved || s.sync?.lastSynced !== prev.sync?.lastSynced || s.user?.id !== prev.user?.id) schedule(2000)
      if (moved) scheduleGc(10000)
      // Boot has restored the state: a clean-up that was asked for before now sees the real copy.
      if (s.ready && !prev.ready && c.gcWaiting) scheduleGc(2000)
      prev = s
      prevRefs = refs
    })
    const online = () => schedule(500, true)
    globalThis.addEventListener?.('online', online)
    const idle = (cb: () => void) =>
      typeof globalThis.requestIdleCallback === 'function'
        ? globalThis.requestIdleCallback(cb, { timeout: 30000 })
        : setTimeout(cb, 5000)
    idle(() => localMediaGc().catch(() => {}))
    schedule(3000)
    const stopPrefetch = startCustomMediaPrefetch()
    // (`idle` hands back a handle nobody needs.)
    return () => {
      unsub()
      stopPrefetch()
      clearTimeout(timer)
      clearTimeout(gcTimer)
      globalThis.removeEventListener?.('online', online)
    }
  }

  return {
    syncMedia,
    settle,
    fetchToStore,
    mayFetch,
    localMediaGc,
    startCustomMediaPrefetch,
    start,
    _setStore: (s: AppStore | null) => {
      c.store = s
    }
  }
}

// The app's own instance, made on first use so importing this module costs nothing.
let shared: ReturnType<typeof createMediaSync> | null = null
const inst = () => shared || (shared = createMediaSync())
export const startMediaSync = (appStore: AppStore): (() => void) => inst().start(appStore)
export const syncMedia = (opts?: SyncOpts): Promise<void> => inst().syncMedia(opts)
export const fetchToStore = (hash: string, expect?: Expect | null, opts?: { force?: boolean }): Promise<boolean> =>
  inst().fetchToStore(hash, expect, opts)
export const mayFetch = (hash: string): boolean => inst().mayFetch(hash)
export const localMediaGc = (): Promise<boolean> => inst().localMediaGc()
