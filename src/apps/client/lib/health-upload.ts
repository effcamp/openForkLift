// Everything Health Connect lets ForkLift read, sent to the user's own server (issue #412,
// docs/HEALTH_DATA.md). Off until the switch in Settings, Integrations, Health Connect is turned on;
// only then are the permissions asked for. Apart from lib/health-sync.ts, whose switches read what the
// app itself shows: this one keeps nothing on the phone but its switch and its counts.
//
// One record type at a time (HealthExport.java has them, the small ones first), and for each:
//   - what changed since last time, deletions included (Health Connect's changes token);
//   - the history, a page at a time, newest first, until there is no older page. The token is taken
//     before the first page, so nothing falls between the two.
//   - for steps, the total of every day either of them touched, as Health Connect adds it up.
// How far that got is the type's cursor, and the server keeps it, written together with the records
// it is about. So a page is sent again after a cut-off and changes nothing, the next start goes on
// from the page the server has, and a server put back from a backup is sent what it lost.
//
// Only while the app is on screen: a pass stops between two pages when it leaves, and there is no
// background permission. Nothing of a record goes into a log, a report or the profile.
import * as z from 'zod/mini'
import { isOn } from '@forklift/core/modules'
import type { State } from '@forklift/core/model'
import { DAY_MS } from '@forklift/core/time'
import { isAndroid, MOBILE, readJsonFile, writeJsonFile } from './mobile.ts'
import { plugin } from './health-sync.ts'
import type { ExportedRecord, HealthPlugin } from './health-sync.ts'
import { parseAs } from './stored.ts'
import { trpcClient } from './trpc.ts'

export const UPLOAD_FILE = 'forklift-health-upload.json'

/** Why the last pass did not finish. Not reaching the server is no error: the next one goes on. */
export type UploadError = 'permission' | 'server' | 'server-old' | 'app-old' | 'failed'
/** This phone's own note of the switch (UPLOAD_FILE), never in the profile. */
export interface UploadFile {
  on: boolean
  /** The account it was turned on for: signed in as another one, it is off. */
  user: string | null
  /** This installation, to the server: an id made for this alone. */
  source: string | null
  /** When a pass last got to the end, what has been sent in all, and what the server refused or Health
   *  Connect could not hand over. */
  at: number
  sent: number
  refused: number
  /** Whether Health Connect gave the history too; null where it has no such permission. */
  history: boolean | null
  error: UploadError | null
}
/** What Settings shows: the file, and the record type being sent right now. */
export interface UploadStatus extends UploadFile {
  sending: string | null
}
const OFF: UploadFile = {
  on: false,
  user: null,
  source: null,
  at: 0,
  sent: 0,
  refused: 0,
  history: null,
  error: null
}
/** The signed-in account and the profile, as the store has them now. */
type Now = () => { S: State; user: { id: string } | null }

/** How far one record type has got. The server only keeps it. */
const cursorShape = z.object({
  v: z.literal(1),
  /** Health Connect's changes token, and when it was handed out or last moved on. */
  t: z.string(),
  at: z.number(),
  /** The history is still being read, and the page to read next (null: the newest). */
  w: z.boolean(),
  p: z.nullable(z.string()),
  /** It was read with the history permission. */
  h: z.boolean(),
  /** Steps: the first day whose total has to be worked out again. */
  d: z.optional(z.nullable(z.string()))
})
type Cursor = z.infer<typeof cursorShape>

/* The server takes 500 records and 5 MB a call (trpc/schemas.ts, server.ts MAX_BODY). A page is asked
   for by count and aims at PAGE_BYTES, since a record may hold one heartbeat or a day of them. */
const MAX_RECORDS = 500
const MAX_BYTES = 2_000_000
const PAGE_BYTES = 400_000
const FIRST_PAGE = 100
const MIN_PAGE = 10
// Without any change a token is moved on after a week, so opening the app now and then sends nothing.
const TOKEN_KEEP_MS = 7 * DAY_MS
// Health Connect forgets changes after about 30 days, and a token older than that is not always
// refused: it may just answer with what is left. So past this one the history is read again.
const TOKEN_LIFE_MS = 28 * DAY_MS
// After a finished pass, coming back to the app starts another one at most this often.
const EVERY_MS = 2 * 60e3
// Records refused one after another before it is the server's fault, not theirs.
const REFUSED_RUN = 10

let cached: UploadFile | null = null
let sending: string | null = null
export async function loadUpload(): Promise<UploadStatus> {
  if (!cached) {
    const f = (await readJsonFile(UPLOAD_FILE)) as Partial<UploadFile> | null
    cached = f && typeof f === 'object' ? { ...OFF, ...f } : { ...OFF }
  }
  return { ...cached, sending }
}
const listeners = new Set<(s: UploadStatus) => void>()
/** Called with the new status whenever it changes, for Settings. */
export function onUploadChange(cb: (s: UploadStatus) => void): () => boolean {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
// `keep`: also in the file, not only shown.
async function change(patch: Partial<UploadFile>, keep = true): Promise<UploadStatus> {
  cached = { ...(cached ?? OFF), ...patch }
  const s = { ...cached, sending }
  for (const cb of listeners) cb(s)
  if (keep) await writeJsonFile(UPLOAD_FILE, cached)
  return s
}

/** Whether it is on for the account signed in now. */
export const uploadOn = (f: UploadFile | null | undefined, user: { id: string } | null | undefined): boolean =>
  !!f?.on && !!user && f.user === user.id

/* ------------------------------------------------------------------------------ one pass -- */

const STOP = new Error('stopped')
interface Refusal {
  status?: number
  code?: string
}
const refusal = (e: unknown): Refusal => (e && typeof e === 'object' ? e : {})
/** A failure of the server or the way to it; the rest are Health Connect's. */
class ServerError extends Error {
  readonly why: UploadError | null
  /** It took the call and refused what was in it: the other record types may still go. */
  readonly refused: boolean
  constructor(e: unknown) {
    super('server')
    const { status, code } = refusal(e)
    this.refused = status === 400 || status === 413
    // Nothing answered, no server any more, or signed out: the rest of the app says so already.
    if (!status || status === 401) this.why = null
    else if (code === 'app-old') this.why = 'app-old'
    // No such call there: a server from before this.
    else this.why = code === 'server-old' || status === 404 ? 'server-old' : 'server'
  }
}

interface Pass {
  HC: HealthPlugin
  source: string
  history: boolean
  /** Throws STOP once it may not go on: switched off, signed out, or off the screen. */
  check: () => void
  refusedInRow: number
}

// The types whose history was started over since the app started.
const restarted = new Set<string>()

const bytesOf = (records: ExportedRecord[]) => records.reduce((n, r) => n + JSON.stringify(r).length, 0)

/** `records` in parts the server takes. */
export function parts(records: ExportedRecord[]): ExportedRecord[][] {
  let last: ExportedRecord[] = []
  const out = [last]
  let bytes = 0
  for (const r of records) {
    const n = JSON.stringify(r).length
    if (last.length && (last.length >= MAX_RECORDS || bytes + n > MAX_BYTES)) {
      last = []
      out.push(last)
      bytes = 0
    }
    last.push(r)
    bytes += n
  }
  return out
}

/** One record type, from where the server says it is (`held`) to the end. */
async function sendType(r: Pass, type: string, held: string | null): Promise<void> {
  r.refusedInRow = 0
  // A batch the server had already, or another run got in between: from its cursor, once more.
  for (let tries = 0; ; tries++) {
    try {
      await sendFrom(r, type, held)
      return
    } catch (e) {
      if (!(e instanceof Moved) || tries >= 5) throw e
      held = e.cursor
    }
  }
}
/** The server holds another cursor than the one a batch went on from. */
class Moved extends Error {
  readonly cursor: string | null
  constructor(cursor: string | null) {
    super('moved')
    this.cursor = cursor
  }
}

const earlier = (a: string | null | undefined, b: string | null | undefined) => (a && b ? (a < b ? a : b) : a || b)

async function sendFrom(r: Pass, type: string, start: string | null): Promise<void> {
  const { HC } = r
  let held = start
  const call = async (records: ExportedRecord[], deleted: string[], to: string) => {
    r.check()
    let res
    try {
      res = await trpcClient.health.upload.mutate(
        { source: r.source, stream: type, from: held, to, records, deleted },
        { context: { alone: true, gzip: true } }
      )
    } catch (e) {
      const { status } = refusal(e)
      if ((status === 400 || status === 413) && records.length) return false
      throw new ServerError(e)
    }
    if (!res.applied) throw new Moved(res.cursor)
    held = to
    return true
  }
  // Sends a page in parts the server takes; a part it refuses, in halves, until the record it won't have
  // is alone. The cursor moves on to `next` with the last of them, so a page cut off is sent again. It
  // does not when the server took none of them: that is more likely its fault than all of theirs.
  const send = async (
    at: Cursor,
    next: Cursor,
    { records, deleted = [], skipped = 0 }: { records: ExportedRecord[]; deleted?: string[]; skipped?: number }
  ) => {
    const todo = parts(records).toReversed()
    let refused = 0
    for (let part = todo.pop(); part; part = todo.pop()) {
      const last = !todo.length
      if (await call(part, last ? deleted : [], JSON.stringify(last ? next : at))) {
        if (part.length) r.refusedInRow = 0
      } else if (part.length > 1) {
        const half = part.length >> 1
        todo.push(part.slice(half), part.slice(0, half))
      } else {
        refused++
        if (++r.refusedInRow >= REFUSED_RUN || refused === records.length) throw new ServerError({ status: 400 })
        // The cursor still has to move, and the deletions to go.
        if (last) todo.push([])
      }
    }
    const f = cached ?? OFF
    if (records.length || skipped)
      await change({ sent: f.sent + records.length - refused, refused: f.refused + refused + skipped })
  }
  const fresh = async (): Promise<Cursor> => ({
    v: 1,
    t: (await HC.exportToken({ type })).token,
    at: Date.now(),
    w: true,
    p: null,
    h: r.history
  })

  const known = parseAs(cursorShape, held)
  let c = known ?? (await fresh())
  if (known) {
    // The history was allowed since: all of it, from the newest page again.
    if (r.history && !c.h) c = { ...c, w: true, p: null, h: true }
    c = await sendChanges(r, type, c, send, fresh)
  }

  let size = FIRST_PAGE
  while (c.w) {
    r.check()
    let res
    try {
      res = await HC.exportPage({ type, size, ...(c.p ? { page: c.p } : {}) })
    } catch (e) {
      const { code } = refusal(e)
      // A page Health Connect no longer knows: from the newest one again. Once: before
      // Android 14 a record its library won't read is refused the same way, every time.
      if (code === 'argument' && c.p && !restarted.has(type)) {
        restarted.add(type)
        c = { ...c, p: null }
        // Too much in one page, perhaps: once more with a small one.
      } else if (code === 'failed' && size > MIN_PAGE) size = MIN_PAGE
      else throw e
      continue
    }
    if (res.page && res.page === c.p) throw new Error('the same page again')
    const next: Cursor = { ...c, p: res.page, w: !!res.page, d: earlier(c.d, res.oldestDay) }
    await send(c, next, res)
    c = next
    if (res.records.length)
      size = Math.min(
        MAX_RECORDS,
        Math.max(MIN_PAGE, Math.floor((res.records.length * PAGE_BYTES) / bytesOf(res.records)))
      )
  }

  while (c.d) {
    r.check()
    const res = await HC.exportSteps({ from: c.d, source: r.source })
    const next: Cursor = { ...c, d: res.next }
    await send(c, next, res)
    c = next
  }
}

/** What changed since the cursor's token. A token that ran out starts the history over: the server
 *  has most of it, and takes it as it is. */
async function sendChanges(
  r: Pass,
  type: string,
  c: Cursor,
  send: (
    at: Cursor,
    next: Cursor,
    what: { records: ExportedRecord[]; deleted: string[]; skipped: number }
  ) => Promise<void>,
  fresh: () => Promise<Cursor>
): Promise<Cursor> {
  for (;;) {
    r.check()
    let res
    try {
      const old = Date.now() - c.at > TOKEN_LIFE_MS
      res = old ? { expired: true as const } : await r.HC.exportChanges({ type, token: c.t })
    } catch (e) {
      // Refused, not run out: Health Connect was reset, or the permission taken away and given
      // back. Not one handed out today, or a fault would read the whole history at every start.
      if (refusal(e).code !== 'argument' || Date.now() - c.at < DAY_MS) throw e
      res = { expired: true as const }
    }
    if (res.expired) return { ...(await fresh()), d: c.d }
    // Not newer than its oldest change still to come, or a cut-off here would hide how old it is.
    const next: Cursor = { ...c, t: res.token, at: res.more ? c.at : Date.now(), d: earlier(c.d, res.oldestDay) }
    if (res.records.length || res.deleted.length || res.skipped || Date.now() - c.at > TOKEN_KEEP_MS) {
      await send(c, next, res)
      c = next
    } else c = { ...next, at: c.at }
    if (!res.more) return c
  }
}

let nowRef: Now | null = null
let running: Promise<void> | null = null
let again = false
let doneAt = 0

const onScreen = () => document.visibilityState !== 'hidden'
function mayRun(): boolean {
  if (!nowRef) return false
  const { S, user } = nowRef()
  return uploadOn(cached, user) && isOn(S, 'health') && onScreen()
}

/** Every type that may be read, one after another. Answers what went wrong on the way, if anything. */
async function sendAll(HC: HealthPlugin, source: string): Promise<UploadError | null> {
  const may = await HC.exportTypes()
  await change({ history: may.historyKnown ? may.history : null }, false)
  if (!may.types.length) return 'permission'
  let held: Record<string, string>
  try {
    held = await trpcClient.health.cursors.query({ source }, { context: { alone: true } })
  } catch (e) {
    throw new ServerError(e)
  }
  const check = () => {
    if (!mayRun()) throw STOP
  }
  const r: Pass = { HC, source, history: may.history, refusedInRow: 0, check }
  let error: UploadError | null = null
  for (const type of may.types) {
    check()
    sending = type
    await change({}, false)
    try {
      await sendType(r, type, held[type] ?? null)
    } catch (e) {
      if (e === STOP || (e instanceof ServerError && !e.refused)) throw e
      // Health Connect would not give this one (it also refuses when asked too often), or the server
      // not take it: the others may still go, and this one goes on next time.
      error = e instanceof ServerError ? 'server' : 'failed'
    }
  }
  return error
}

async function pass(): Promise<void> {
  const p = await plugin()
  const source = cached?.source
  if (!p || !source || !mayRun()) return
  let error: UploadError | null = null
  let stopped = false
  try {
    error = await sendAll(p.HC, source)
    stopped = !!error
  } catch (e) {
    stopped = true
    if (e !== STOP) error = e instanceof ServerError ? e.why : 'failed'
  }
  sending = null
  if (!stopped) doneAt = Date.now()
  // The switch may have been turned off meanwhile: only what this pass knows.
  await change({ ...(stopped ? {} : { at: doneAt }), error })
}

/** Starts a pass, or has the running one followed by another. A no-op while it is off. */
export function uploadHealth(): Promise<void> {
  if (!MOBILE || !mayRun()) return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      await pass()
    } while (again && mayRun())
  })().finally(() => {
    running = null
  })
  return running
}

/** Turns it on: asks for every read permission and the history, then starts sending. */
export async function enableUpload(): Promise<{ ok: boolean; reason: string | null }> {
  const user = nowRef?.().user
  if (!user) return { ok: false, reason: 'signed-out' }
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  await p.HC.requestPermissions({ read: ['all', 'history'], write: [] }).catch(() => null)
  const may = await p.HC.exportTypes().catch(() => null)
  if (!may?.types.length) return { ok: false, reason: 'denied' }
  const f = await loadUpload()
  await change({
    on: true,
    user: user.id,
    source: f.source ?? crypto.randomUUID(),
    error: null,
    history: may.historyKnown ? may.history : null,
    ...(f.user === user.id ? {} : { at: 0, sent: 0, refused: 0 })
  })
  doneAt = 0
  void uploadHealth()
  return { ok: true, reason: null }
}

/** Turns it off: nothing more is read or sent. What the server has stays there. */
export async function disableUpload(): Promise<UploadStatus> {
  await loadUpload()
  return change({ on: false, error: null })
}

let started = false
export function initHealthUpload(now: Now): void {
  if (!MOBILE || started) return
  started = true
  nowRef = now
  const back = () => {
    if (Date.now() - doneAt >= EVERY_MS) void uploadHealth()
  }
  // After the start has settled (the sign-in, the profile's own sync), and whenever it is back on screen.
  setTimeout(() => {
    void (async () => {
      if (!(await isAndroid())) return
      await loadUpload()
      document.addEventListener('visibilitychange', () => {
        if (onScreen()) back()
      })
      back()
    })()
  }, 5000)
}
