// Health Connect on the Android app (#200): turning it on, and keeping it in step with the log.
// What gets written is worked out in lib/health-connect.ts; this file owns the native plugin
// (HealthConnectPlugin.java) and the phone's own record of what it wrote.
//
// It is a fact about this phone, not about the training log: kept in its own file in the app's
// data directory, never in S, so it does not sync to a server, ride in a backup, or switch on a
// second phone. Off until the user turns it on; nothing is asked of Health Connect before that.
//
// Since v1.4.3 it can also read two things back (#544, #127), each behind a switch of its own and
// off by default: the heart rate during a finished workout (for any watch that saves to the hub), and weigh-ins other apps saved there. Only while the app is open, only
// the workouts of the last day and the weigh-ins since the last read (30 days the first time), so
// no background or history permission is asked for. What it decides is in lib/health-read.ts.
//
// Sending everything in Health Connect to the server is not here but in lib/health-upload.ts, with a
// switch and permissions of its own.
//
// The web build never gets here (MOBILE is a build-time flag).
import { mergeHeartRate, mergeWeighIns, lacksHeartRate, addBodyComp, bodyCompRecords } from './health-read.ts'
import { addSleepHours } from './daily-form.ts'
import { mergeVitals } from './vitals.ts'
import { mergeHealthActivities } from './activities.ts'
import { waitingWalks, walksFromHealth, WALK_WAIT_MS, type Walk, type WalkNumbers } from './walks.ts'
import { MOBILE, isAndroid, readJsonFile, saveJsonFile } from './mobile.ts'
import { healthRecords, planSync, writtenIds, goneIds, deletedIn, type Deleted } from './health-connect.ts'
import { isOn } from '@forklift/core/modules'
import { exerciseNameFor } from '@forklift/core/i18n'
import { EXIDX } from '@forklift/core/exercises'
import { speedUnitOf } from '@forklift/core/speed'
import type { SessionRecord, Written } from './health-connect.ts'
import type { BodyStore } from './health-read.ts'
import type { VitalsRead, VitalsStore } from './vitals.ts'
import type { AppRouterInputs } from './trpc.ts'
import type { Exercise, State, Workout } from '@forklift/core/model'
import { dateBodyComp } from './body-fat.ts'
import { addDays, DAY_MS, dayOf } from '@forklift/core/time'
import { workoutTimes } from '@forklift/core/heart-zones'

type Maybe<T> = T | null | undefined
type GetState = () => Maybe<State>
/** The store's update: `fn` changes a draft of the profile. */
type Apply = (fn: (s: State) => void) => void
/** What went wrong with the last write or read. */
export type HealthError = 'permission' | 'unavailable' | 'failed'

/** The phone's own record of Health Connect (HEALTH_FILE): its switches and what it wrote. */
export interface HealthFile {
  on: boolean
  kcalAsked: boolean
  /** Record id to what was written for it (health-connect.ts planSync). */
  written: Record<string, Written | undefined>
  at: number
  error: HealthError | null
  readHr: boolean
  readWeight: boolean
  wHistory: boolean
  wCursor: number
  seen: Record<string, { id?: string | null; t: number } | undefined>
  hrTried: Record<string, number | undefined>
  readError: HealthError | null
  readBody: boolean
  /** Body composition an older version kept here; moved into the profile (readOnce). */
  body?: Partial<BodyStore> | undefined
  bCursor: number
  readVitals: boolean
  vitals: Partial<VitalsStore>
  readSport: boolean
  sCursor: number
  /** Last week's walks as they are in Health Connect, to ask about on Home (lib/walks.ts). */
  walks: Walk[]
  /** Whether a walk's calories may be read, and whether that was asked for. */
  walkNumbers: boolean
  walkAsked: boolean
  /** The last records the store refused or skipped, for a bug report. */
  refused?: string[]
  [key: string]: unknown
}

/** The hub's answer to status(). */
interface HubStatus {
  status: string
  granted?: boolean
  calories?: boolean
  history?: boolean
}
interface PermissionAnswer {
  granted?: boolean
  calories?: boolean
  read?: Record<string, boolean | undefined>
}
/** A thrown plugin error carries a code. */
type CodedError = Maybe<{ code?: unknown }>
/** HealthConnectPlugin.java, as this file and lib/health-upload.ts call it. */
export interface HealthPlugin {
  status(): Promise<HubStatus>
  openSettings(): Promise<void>
  requestPermissions(o?: { read: string[]; write: string[] }): Promise<PermissionAnswer>
  write(o: {
    sessions: SessionRecord[]
    weights: SessionRecord[]
  }): Promise<{ skipped?: unknown; failed?: unknown } | null>
  remove(o: { sessions: string[]; weights: string[] }): Promise<unknown>
  // `origin`: only that app's. Without it all there are, and `origins` says from which.
  readHeartRate(o: {
    from: number
    to: number
    origin?: string
  }): Promise<{ samples?: unknown; origins?: unknown } | null>
  readWeights(o: { since: number }): Promise<{ records?: unknown } | null>
  readBody(o: { since: number }): Promise<{ records?: unknown } | null>
  readVitals(o: { from: string }): Promise<VitalsRead | null>
  readWorkouts(o: { since: number }): Promise<{ records?: unknown } | null>
  readWalk(o: { from: number; to: number; origin: string }): Promise<(WalkNumbers & { allowed?: boolean }) | null>
  // Everything, for the server (lib/health-upload.ts), a record type at a time.
  exportTypes(): Promise<{ types: string[]; history: boolean; historyKnown: boolean }>
  exportToken(o: { type: string }): Promise<{ token: string }>
  exportPage(o: { type: string; size: number; page?: string }): Promise<ExportedPage>
  exportChanges(o: { type: string; token: string }): Promise<ExportedChanges>
  exportSteps(o: { from: string; source: string }): Promise<ExportedSteps>
}
/** A record as Java writes it out (HealthExport.java) and health.upload takes it. */
export type ExportedRecord = AppRouterInputs['health']['upload']['records'][number]
export interface ExportedPage {
  records: ExportedRecord[]
  /** Records that are there but can't be read (HealthLenient.java). */
  skipped: number
  /** Where the next, older page starts; null after the last one. */
  page: string | null
  /** Steps only: the first local day these records are of. */
  oldestDay?: string
}
export type ExportedChanges =
  | { expired: true }
  | {
      expired: false
      records: ExportedRecord[]
      skipped: number
      deleted: string[]
      token: string
      more: boolean
      oldestDay?: string
    }
export interface ExportedSteps {
  records: ExportedRecord[]
  deleted: string[]
  next: string | null
}

export const HEALTH_FILE = 'opengym-health.json'
// How many ids of records the store refused are remembered (syncOnce, `refused`).
export const REFUSED_MAX = 50
const OFF: HealthFile = {
  on: false,
  kcalAsked: false,
  written: {},
  at: 0,
  error: null,
  readHr: false,
  readWeight: false,
  wHistory: false,
  wCursor: 0,
  seen: {},
  hrTried: {},
  readError: null,
  readBody: false,
  body: {},
  bCursor: 0,
  readVitals: false,
  vitals: {},
  readSport: false,
  sCursor: 0,
  walks: [],
  walkNumbers: false,
  walkAsked: false
}

// Wrapped in an object, as in rest-alert.ts: a Capacitor plugin proxy answers `then`, so a
// promise resolved with the bare proxy never settles.
let pluginP: Promise<{ HC: HealthPlugin } | null> | null = null
export const plugin = () =>
  pluginP ||
  (pluginP = (async () => {
    if (!(await isAndroid())) return null
    const { registerPlugin } = await import('@capacitor/core')
    return { HC: registerPlugin<HealthPlugin>('HealthConnect') }
  })().catch(() => null))

// The file's content, read once and then kept here: a save while it is off (the usual case) must
// not cost a file read, and every change to it goes through saveHealth anyway.
let cached: HealthFile | null = null
export async function loadHealth(): Promise<HealthFile> {
  if (cached) return cached
  const f = (await readJsonFile(HEALTH_FILE)) as Maybe<Partial<HealthFile>>
  // The map stored, or an empty one: the file is this app's own, but may be from an older version.
  const map = <T>(v: T): NonNullable<T> => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as NonNullable<T>
  cached =
    f && typeof f === 'object'
      ? {
          ...OFF,
          ...f,
          written: map(f.written),
          seen: map(f.seen),
          hrTried: map(f.hrTried),
          body: map(f.body),
          vitals: map(f.vitals),
          walks: Array.isArray(f.walks) ? f.walks : []
        }
      : { ...OFF }
  return cached
}
const saveHealth = (h: HealthFile) => {
  cached = h
  return saveJsonFile(HEALTH_FILE, h)
}

/** What the hub says about itself. */
export type HealthStatus = HubStatus

/** { status: 'available' | 'update' | 'missing' | 'unsupported', granted } */
export async function healthStatus(): Promise<HealthStatus> {
  if (!MOBILE) return { status: 'unsupported', granted: false }
  try {
    const p = await plugin()
    if (!p) return { status: 'unsupported', granted: false }
    return await p.HC.status()
  } catch {
    return { status: 'unsupported', granted: false }
  }
}

/** Health Connect's own screen for what apps wrote, or its store page where it is missing. */
export async function openHealthConnect() {
  const p = await plugin()
  if (p) await p.HC.openSettings()
}

const nameOf = (e: Pick<Exercise, 'id'> & { n?: string }) => (EXIDX[e.id] ? exerciseNameFor(EXIDX[e.id]) : e.n || e.id)

// One sync at a time. A change that comes in while one runs is not lost: the running one is
// followed by a single further pass with the newest state.
let running: Promise<HealthFile> | null = null
let again: Maybe<State> = null
const listeners = new Set<(h: HealthFile) => void>()
/** Called with the file's new content after every sync, for the Settings row. */
export function onHealthChange(cb: (h: HealthFile) => void): () => boolean {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const told = (h: HealthFile) => {
  listeners.forEach(cb => {
    try {
      cb(h)
    } catch {
      /* a closed screen */
    }
  })
}

/**
 * Writes what changed since the last sync and removes what was deleted from ForkLift. A no-op
 * while it is off. Resolves with the file's content afterwards; `error` is 'permission' when
 * Health Connect refused (the user took the permission back), 'unavailable' when it is gone.
 */
export function syncHealth(S: Maybe<State>): Promise<HealthFile | null> {
  if (!MOBILE) return Promise.resolve(null)
  // Not read yet: initHealthSync reads it at launch and syncs then, which covers a save made
  // before that; the save path itself never waits on the file.
  if (!cached || !cached.on) return Promise.resolve(cached)
  // The Health area, where a build lacks it (core/modules.ts): the sync pauses. Nothing is
  // disconnected; the next save writes everything that changed meanwhile (planSync compares).
  if (S && !isOn(S, 'health')) return Promise.resolve(cached)
  if (running) {
    again = S
    return running
  }
  again = null
  running = (async () => {
    let h = await loadHealth()
    let next: Maybe<State> = S
    while (next) {
      if (h.on) h = await syncOnce(next, h)
      // A state that came in meanwhile, taken only now: cleared before a pass, it would lose a
      // change made while the pass was starting.
      next = again
      again = null
    }
    return h
  })().finally(() => {
    running = null
  })
  return running
}

// Whether the hub lets ForkLift write active energy (#724). Someone who turned Health on before
// v1.4.5 never saw that permission: asked once, while the app is on screen, then never again.
async function kcalAllowed(p: { HC: HealthPlugin }, h: HealthFile): Promise<{ kcal: boolean; h: HealthFile }> {
  const st = await p.HC.status().catch(() => null)
  if (st?.calories === true) return { kcal: true, h }
  const onScreen = typeof document === 'undefined' || document.visibilityState !== 'hidden'
  if (st?.calories !== false || !st.granted || h.kcalAsked || !onScreen) return { kcal: false, h }
  const res = await p.HC.requestPermissions({ read: [], write: ['calories'] }).catch(() => null)
  const out = { ...h, kcalAsked: true }
  await saveHealth(out)
  return { kcal: res?.calories === true, h: out }
}

// What a failed call to Health Connect is remembered as.
function errorOf(err: unknown): HealthError {
  const e = err as CodedError
  return e?.code === 'permission' ? 'permission' : e?.code === 'unavailable' ? 'unavailable' : 'failed'
}

// Nothing to write, but the last attempt failed: clear it once Health Connect says yes again.
async function clearError(p: HealthPluginOf, h: HealthFile): Promise<HealthFile> {
  const st = await p.HC.status().catch(() => null)
  if (!(st?.status === 'available' && st.granted)) return h
  const out = { ...h, error: null }
  await saveHealth(out)
  told(out)
  return out
}

// Each record is written on its own (v1.4.5): one the store refused (`failed`) or the native
// side found invalid (`skipped`) never fails the rest, and is kept as written like them, so
// it is not tried again at every sync and every launch; it is once it changes in the log
// (a new fingerprint). Remembered, the last few, for a bug report.
function refusedIds(res: Maybe<{ skipped?: unknown; failed?: unknown }>): string[] {
  return [
    ...(Array.isArray(res?.skipped) ? (res.skipped as unknown[]) : []),
    ...(Array.isArray(res?.failed) ? (res.failed as unknown[]) : [])
  ].filter((id): id is string => typeof id === 'string' && !!id)
}

async function syncOnce(S: State, h: HealthFile): Promise<HealthFile> {
  const p = await plugin()
  if (!p) return h
  const allowed = await kcalAllowed(p, h)
  h = allowed.h
  const plan = planSync(
    healthRecords(S, { nameOf, speedUnit: speedUnitOf(S), kcal: allowed.kcal, segments: true }),
    h.written,
    goneIds(S, deletedNow(S))
  )
  const nothing =
    !plan.sessions.length && !plan.weights.length && !plan.remove.sessions.length && !plan.remove.weights.length
  if (nothing) return h.error ? clearError(p, h) : h
  let out: HealthFile = { ...h }
  try {
    if (plan.sessions.length || plan.weights.length) {
      const res = await p.HC.write({ sessions: plan.sessions, weights: plan.weights })
      const refused = refusedIds(res)
      if (refused.length)
        out.refused = [...new Set([...(Array.isArray(h.refused) ? h.refused : []), ...refused])].slice(-REFUSED_MAX)
      // Written but not yet removed: kept as written, so a failed remove is tried again.
      const kept = Object.fromEntries(Object.entries(h.written).filter(([id]) => !plan.written?.[id]))
      out.written = { ...kept, ...plan.written }
    }
    // planSync always fills it in.
    const written: Record<string, Written | undefined> = plan.written!
    if (plan.remove.sessions.length || plan.remove.weights.length) await p.HC.remove(plan.remove)
    out = { ...out, written, at: Date.now(), error: null }
  } catch (err) {
    out.error = errorOf(err)
  }
  await saveHealth(out)
  told(out)
  return out
}

/**
 * Turning it on: asks for the two write permissions, then writes the whole log once. Resolves
 * with { ok, reason } — reason 'denied' when the user did not grant both, or the status when
 * Health Connect is not there to ask.
 */
export async function enableHealth(
  S: Maybe<State>
): Promise<{ ok: boolean; reason: string | null; health?: HealthFile | null }> {
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const st: HubStatus = await p.HC.status().catch(() => ({ status: 'unsupported' }))
  if (st.status !== 'available') return { ok: false, reason: st.status }
  const granted = st.granted || (await p.HC.requestPermissions().catch(() => ({ granted: false }))).granted
  if (!granted) return { ok: false, reason: 'denied' }
  const h = await loadHealth()
  // The default ask includes active energy (optional: refusing it keeps the rest on).
  await saveHealth({ ...h, on: true, error: null, kcalAsked: true })
  const after = await syncHealth(S)
  return { ok: !after?.error, reason: after?.error || null, health: after }
}

/**
 * Turning it off stops the writing. With `removeWritten`, what ForkLift wrote is taken out of
 * Health Connect too; without it, it stays there as the user's own data. Rejects when the
 * removal fails, and then stays on, so nothing is left behind that the phone forgot it wrote.
 */
export async function disableHealth({ removeWritten = false }: { removeWritten?: boolean } = {}): Promise<HealthFile> {
  if (running) await running.catch(() => {})
  const h = await loadHealth()
  if (removeWritten) {
    const ids = writtenIds(h.written)
    if (ids.sessions.length || ids.weights.length) {
      const p = await plugin()
      if (!p) throw new Error('unavailable')
      await p.HC.remove(ids)
    }
  }
  const out = { ...h, on: false, error: null, written: removeWritten ? {} : h.written }
  await saveHealth(out)
  told(out)
  return out
}

// Back in the foreground: a change synced from another device while the phone was away, or a
// permission the user granted again in Health Connect's own settings, is picked up then.
let started = false
// What was deleted of the profile as the sync knows it (store/profile/records.ts deletedOf), given at launch.
let deletedRef: (() => Deleted) | null = null
/** What was deleted of this profile, for whatever brings something in. */
export const deletedNow = (S: Partial<State>): Deleted => deletedIn(S, deletedRef?.())

export function initHealthSync(
  getState: GetState,
  apply: Apply | null = null,
  getDeleted: (() => Deleted) | null = null
): void {
  if (!MOBILE || started) return
  started = true
  applyRef = apply
  deletedRef = getDeleted
  import('@capacitor/app')
    .then(({ App }) => {
      void App.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) return
        syncHealth(getState()).catch(() => {})
        readHealth(getState, { force: true }).catch(() => {})
      })
    })
    .catch(() => {})
  // Once at launch, for a workout finished just before the app was closed. Reading the file here
  // also settles whether it is on, which the saves wait for (syncHealth).
  setTimeout(
    () =>
      void loadHealth()
        .then(() => {
          readHealth(getState, { force: true }).catch(() => {})
          return syncHealth(getState())
        })
        .catch(() => {}),
    3000
  )
}

/* ------------------------------------------------------------------ reading back (v1.4.3) -- */

// How long after a workout its heart rate is still looked for: Garmin and Fitbit hand theirs to
// the hub when the watch next syncs, which can be hours later.
export const HR_WINDOW_MS = DAY_MS
// Between two reads of the same thing, at most this often while the app is in use, and this often
// when it comes back to the foreground.
const READ_EVERY_MS = 10 * 60e3
const RESUME_EVERY_MS = 2 * 60e3
// The first read of weigh-ins goes this far back (what Health Connect gives without the history
// permission); later ones from the newest seen, minus a margin for a scale that syncs late.
export const WEIGHT_FIRST_MS = 30 * DAY_MS
// With Health Connect's history permission (Android, idea from #801) the first read goes back a
// year instead, so a scale's weigh-ins from before ForkLift arrive too. Asked for with the weight;
// refused, the read simply stays at 30 days.
export const WEIGHT_HISTORY_MS = 365 * DAY_MS
const WEIGHT_MARGIN_MS = 2 * DAY_MS
const SEEN_KEEP_MS = 60 * DAY_MS

// What a reading brought in here says about where it came from (a profile may hold 'ah', Apple Health).
const src = 'hc'

// The store's update, given at launch (initHealthSync): a read result goes into the log the way any
// other change does, so it is saved, stamped and synced.
let applyRef: Apply | null = null
let readRunning: Promise<HealthFile | null> | null = null
let lastWeightRead = 0
let lastBodyRead = 0
let lastVitalsRead = 0
let lastSportRead = 0

// The hub's names for what the body-composition switch reads.
export const BODY_READS = ['bodyFat', 'leanMass', 'boneMass', 'bodyWater', 'bmr']
// Vitals (v1.4.5, lib/vitals.ts): sleep, resting heart rate, heart rate variability and steps, one
// switch for the four, each its own permission in the store's dialog.
export const VITAL_READS = ['sleep', 'restingHeartRate', 'hrv', 'steps']
// Sport (v1.4.5, gm-hooks, lib/activities.ts): other apps' workouts (a run from Strava or the watch,
// a padel match) as activities. One permission: the store's exercise sessions / workouts.
export const SPORT_READS = ['exercise']
// What a watch measured of a walk (lib/walks.ts), asked for on the walk's card and not before.
const WALK_READS = ['totalCalories', 'activeCalories', 'distance']
const readKey = (kind: string) =>
  kind === 'hr'
    ? 'readHr'
    : kind === 'body'
      ? 'readBody'
      : kind === 'vitals'
        ? 'readVitals'
        : kind === 'sport'
          ? 'readSport'
          : 'readWeight'
const anyRead = (h: Maybe<HealthFile>) =>
  !!(h && (h.readHr || h.readWeight || h.readBody || h.readVitals || h.readSport))

/**
 * Turns one of the reads on (`kind`: 'hr' | 'weight' | 'body' | 'vitals' | 'sport'): asks for that read permission
 * only, then reads once. Resolves with { ok, reason }; reason 'denied' when it was not granted.
 */
// The permission each kind of read asks for, and the reads it needs when more than that one.
const PERM_OF: Record<string, string | undefined> = {
  hr: 'heartRate',
  body: 'body',
  vitals: 'vitals',
  sport: 'exercise'
}
const READS_OF: Record<string, string[] | undefined> = { body: BODY_READS, vitals: VITAL_READS, sport: SPORT_READS }

export async function enableRead(
  kind: string,
  getState: GetState | null | undefined,
  { apply = null }: { apply?: Apply | null } = {}
): Promise<{ ok: boolean; reason: string | null; health?: HealthFile | null }> {
  const p = await plugin()
  if (!p) return { ok: false, reason: 'unsupported' }
  const st: HubStatus = await p.HC.status().catch(() => ({ status: 'unsupported' }))
  if (st.status !== 'available') return { ok: false, reason: st.status }
  const perm = PERM_OF[kind] ?? 'weight'
  // The history permission only where this Health Connect has it (status says so).
  const history = kind === 'weight' && st.history === true
  const read = READS_OF[kind] ?? (history ? [perm, 'history'] : [perm])
  const res = await p.HC.requestPermissions({ read, write: [] }).catch(() => null)
  const ok = res && res.read?.[perm] !== false // body composition: any one of them
  if (!ok) return { ok: false, reason: 'denied' }
  // A pass that runs writes the file as it knew it.
  if (readRunning) await readRunning.catch(() => {})
  const h = await loadHealth()
  const out: HealthFile = { ...h, [readKey(kind)]: true, readError: null }
  if (kind === 'weight') out.wHistory = history && res.read?.history === true
  await saveHealth(out)
  told(out)
  if (getState) await readHealth(getState, { force: true, apply }).catch(() => {})
  return { ok: true, reason: null, health: cached }
}

/**
 * Asks for the calories and the distance of walks, once, and reads them for the walks that wait. A walk
 * can be added without; refused, the card doesn't offer it again.
 */
export async function askWalkNumbers(getState: GetState): Promise<void> {
  const p = await plugin()
  if (!p) return
  await p.HC.requestPermissions({ read: WALK_READS, write: [] })
  if (readRunning) await readRunning.catch(() => {})
  const h = { ...(await loadHealth()), walkAsked: true }
  await saveHealth(h)
  told(h)
  lastSportRead = 0
  await readHealth(getState, { force: true })
}

/** Turns a read off. What it already brought in stays in the log, as the user's data. */
export async function disableRead(kind: string): Promise<HealthFile> {
  if (readRunning) await readRunning.catch(() => {})
  const h = await loadHealth()
  const out: HealthFile = kind === 'hr' ? { ...h, readHr: false, hrTried: {} } : { ...h, [readKey(kind)]: false }
  if (kind === 'sport') out.walks = []
  if (!anyRead(out)) out.readError = null
  await saveHealth(out)
  told(out)
  return out
}

/**
 * One read pass: the heart rate of every workout finished in the last day that still lacks some,
 * and the weigh-ins since the last read. A no-op while both switches are off; never runs twice at
 * once; reads the same thing at most every ten minutes (two after coming back to the foreground,
 * `force`). The log changes only when something new came in.
 */
export function readHealth(
  getState: GetState,
  { force = false, now = Date.now(), apply = null }: { force?: boolean; now?: number; apply?: Apply | null } = {}
): Promise<HealthFile | null> {
  if (!MOBILE || !cached || !anyRead(cached)) return Promise.resolve(cached)
  if (!isOn(getState?.(), 'health')) return Promise.resolve(cached) // paused with the Health module
  if (readRunning) return readRunning
  readRunning = readOnce(getState, force, now, apply || applyRef).finally(() => {
    readRunning = null
  })
  return readRunning
}

type HealthPluginOf = NonNullable<Awaited<ReturnType<typeof plugin>>>

/** One read pass's working state: the file being filled in, and the first error. */
interface ReadPass {
  p: HealthPluginOf
  h: HealthFile
  now: number
  force: boolean
  every: number
  getState: GetState
  applyFn: Apply | null
  error: HealthError | null
  /** `decide` runs on a copy first: an update that changes nothing would still stamp and push. */
  apply: (decide: (s: State) => unknown, fn?: (s: State) => unknown) => boolean
  fail: (err: unknown) => void
}

// Whether a read of this kind is due: READ_EVERY_MS apart, RESUME_EVERY_MS after coming back (`force`).
const due = (r: ReadPass, last: number) => (r.force ? r.now - last >= RESUME_EVERY_MS : r.now - last >= READ_EVERY_MS)

async function readOnce(
  getState: GetState,
  force: boolean,
  now: number,
  applyFn: Apply | null
): Promise<HealthFile | null> {
  const p = await plugin()
  if (!p) return cached
  const was = await loadHealth()
  const r: ReadPass = {
    p,
    h: { ...was },
    now,
    force,
    every: force ? RESUME_EVERY_MS : READ_EVERY_MS,
    getState,
    applyFn,
    error: null,
    apply: (decide, fn = decide) => {
      const probe = JSON.parse(JSON.stringify(getState() || {})) as State
      if (!decide(probe)) return false
      if (applyFn)
        applyFn(s => {
          fn(s)
        })
      return true
    },
    fail: err => {
      r.error = errorOf(err)
    }
  }
  const h = r.h
  if (h.readHr) await readHeartRates(r)
  if (h.readWeight && due(r, lastWeightRead)) await readWeighIns(r)
  moveBodyComp(r)
  if (h.readBody && due(r, lastBodyRead)) await readBodyComp(r)
  if (h.readVitals && due(r, lastVitalsRead)) await readVitalsDays(r)
  if (h.readSport && due(r, lastSportRead)) await readSport(r)
  const error = r.error
  h.readError = error
  // A pass runs on every save, a set tick included: one that found nothing new writes no file.
  if (Object.keys(h).some(k => h[k] !== was[k] && JSON.stringify(h[k]) !== JSON.stringify(was[k]))) {
    await saveHealth(h)
    told(h)
  }
  return h
}

// A workout finished in the last day, with no heart rate yet or only what an earlier read put there.
function wantsHeartRate(w: Maybe<Workout>, now: number): w is Workout {
  const end = Number(w?.end),
    start = Number(w?.start)
  if (!w?.id || !(start > 0) || !(end > start) || now - end > HR_WINDOW_MS || end > now) return false
  return lacksHeartRate(w) || (w.hr as Maybe<{ src?: string }>)?.src === src
}

// The heart rate of every workout finished in the last day that still lacks some.
async function readHeartRates(r: ReadPass) {
  const { h, now, p } = r
  const S = r.getState()
  const tried: Record<string, number | undefined> = {}
  for (const [wid, at] of Object.entries(h.hrTried || {})) if (now - Number(at) < HR_WINDOW_MS * 2) tried[wid] = at
  for (const w of S?.workouts || []) {
    if (!wantsHeartRate(w, now) || (tried[w.id] && now - Number(tried[w.id]) < r.every)) continue
    const { start, end } = workoutTimes(w) ?? { start: Number(w.start), end: Number(w.end) }
    try {
      const res = await p.HC.readHeartRate({ from: start, to: end + 5 * 60e3 })
      tried[w.id] = now
      const samples = Array.isArray(res?.samples) ? res.samples : []
      if (samples.length) r.apply(s => mergeHeartRate(s, w.id, samples, src))
    } catch (e) {
      r.fail(e)
      break
    }
  }
  h.hrTried = tried
}

const newestOf = (records: unknown[], key: 't' | 'start') =>
  records.reduce<number>((m, rec) => Math.max(m, Number((rec as Maybe<Record<string, unknown>>)?.[key]) || 0), 0)

// The weigh-ins since the last read.
async function readWeighIns(r: ReadPass) {
  const { h, now, p } = r
  const sinceFor = (back: number) => (h.wCursor > 0 ? Math.max(h.wCursor - WEIGHT_MARGIN_MS, now - back) : now - back)
  try {
    let res
    try {
      res = await p.HC.readWeights({ since: sinceFor(h.wHistory ? WEIGHT_HISTORY_MS : WEIGHT_FIRST_MS) })
    } catch (e) {
      // The history permission taken back in Health Connect's settings: the 30 days still read.
      if (!(h.wHistory && (e as CodedError)?.code === 'permission')) throw e
      h.wHistory = false
      res = await p.HC.readWeights({ since: sinceFor(WEIGHT_FIRST_MS) })
    }
    lastWeightRead = now
    const records: unknown[] = Array.isArray(res?.records) ? res.records : []
    // The memo is filled in on the copy that decides; the store's update replays the same merge.
    const seen = { ...(h.seen || {}) }
    const before = { ...seen }
    if (records.length)
      r.apply(
        probe => mergeWeighIns(probe, records, { src, seen, deleted: deletedNow(probe) }).length > 0,
        s => {
          mergeWeighIns(s, records, { src, seen: { ...before }, deleted: deletedNow(s) })
        }
      )
    for (const [d, v] of Object.entries(seen)) if (now - Number(v?.t) > SEEN_KEEP_MS) delete seen[d]
    h.seen = seen
    const newest = newestOf(records, 't')
    if (newest > h.wCursor) h.wCursor = newest
  } catch (e) {
    r.fail(e)
  }
}

// Body composition goes into the profile (S.bodyComp, lib/health-read.ts addBodyComp), so it syncs.
// What an older version kept in this phone's file moves into the profile once, and readings an
// older version kept without their day get it once.
function moveBodyComp(r: ReadPass) {
  const { h, now, applyFn } = r
  if (h.body && applyFn) {
    const old = bodyCompRecords(h.body)
    if (old.length)
      r.apply(
        probe => addBodyComp(probe, old, { src, now, deleted: deletedNow(probe) }).length > 0,
        s => {
          addBodyComp(s, old, { src, now, deleted: deletedNow(s) })
          dateBodyComp(s, now)
        }
      )
    // Only once the profile holds every one of them: a profile not loaded yet keeps the file's copy.
    const S = r.getState()
    if (S && !addBodyComp(JSON.parse(JSON.stringify(S)) as State, old, { src, now, deleted: deletedNow(S) }).length)
      h.body = undefined // seen as a change below; dropped when the file is written
  }
  if (applyFn) r.apply(s => dateBodyComp(s, now) > 0)
}

// From the newest reading seen, with the same margin as weigh-ins; the first read as far back as
// they go.
async function readBodyComp(r: ReadPass) {
  const { h, now, p } = r
  try {
    const since =
      h.bCursor > 0
        ? Math.max(h.bCursor - WEIGHT_MARGIN_MS, now - WEIGHT_HISTORY_MS)
        : now - (h.wHistory ? WEIGHT_HISTORY_MS : WEIGHT_FIRST_MS)
    const res = await p.HC.readBody({ since })
    lastBodyRead = now
    const records: unknown[] = Array.isArray(res?.records) ? res.records : []
    if (records.length)
      r.apply(
        probe => addBodyComp(probe, records, { src, now, deleted: deletedNow(probe) }).length > 0,
        s => {
          addBodyComp(s, records, { src, now, deleted: deletedNow(s) })
          dateBodyComp(s, now)
        }
      )
    const newest = newestOf(records, 't')
    if (newest > h.bCursor) h.bCursor = newest
  } catch (e) {
    if (!r.error) r.fail(e)
  }
}

// Vitals: the last two days again (today's steps are still growing, last night's sleep may have
// synced late from a watch), the month before the first time. Into this phone's file only, but for the hours slept before a day
// with a check-in.
async function readVitalsDays(r: ReadPass) {
  const { h, now, p } = r
  try {
    const known = Object.keys(h.vitals?.days || {}).length > 0
    const from = addDays(dayOf(now), known ? -2 : -30)
    const res = await p.HC.readVitals({ from })
    lastVitalsRead = now
    const before = h.vitals
    const vitals = mergeVitals(before, res || {}, { from, today: dayOf(now) })
    h.vitals = vitals
    // Last night's hours go beside the check-in's answers, also when it was answered before the watch sent them.
    // It changes nothing in place, so a look needs no copy of the whole log.
    const fill = (s: State) => addSleepHours(s, before, vitals, now)
    if (fill({ ...r.getState() } as State)) r.applyFn?.(s => void fill(s))
  } catch (e) {
    if (!r.error) r.fail(e)
  }
}

// Sport: other apps' workouts since the newest seen (minus a margin for a watch that syncs late),
// the last 30 days the first time. Into the log as activities (lib/activities.ts), so they sync,
// count for the streak when asked and show in the calendar; ForkLift's own are skipped there. Walks only
// wait on Home for an answer (lib/walks.ts): the whole last week is read each time, so that one the watch app
// changed or deleted since is not asked about as it was.
async function readSport(r: ReadPass) {
  const { h, now, p } = r
  try {
    const since = h.sCursor > 0 ? Math.max(h.sCursor - WEIGHT_MARGIN_MS, now - WEIGHT_FIRST_MS) : now - WEIGHT_FIRST_MS
    const res = await p.HC.readWorkouts({ since: Math.min(since, now - WALK_WAIT_MS) })
    lastSportRead = now
    const records: unknown[] = Array.isArray(res?.records) ? res.records : []
    if (records.length)
      r.apply(
        probe => mergeHealthActivities(probe, records, { src, now }).length > 0,
        s => {
          mergeHealthActivities(s, records, { src, now })
        }
      )
    const newest = newestOf(records, 'start')
    if (newest > h.sCursor) h.sCursor = newest
    h.walks = await withNumbers(r, walksFromHealth(records, now))
  } catch (e) {
    if (!r.error) r.fail(e)
  }
}

// The walks with what the watch measured. A watch app may save the walk first and its minutes later, so they are read again
// until the walk is a day old, and for as long as nobody allowed it. An answered one keeps them for an Undo.
async function withNumbers(r: ReadPass, walks: Walk[]): Promise<Walk[]> {
  const { h, now, p } = r
  const waiting = new Set(waitingWalks(r.getState() ?? {}, walks, now))
  const out: Walk[] = []
  for (const w of walks) {
    const had = h.walks.find(x => x.start === w.start && x.end === w.end && x.origin === w.origin)
    const isDone = !waiting.has(w) || (h.walkNumbers && Number(had?.read) > w.end + DAY_MS)
    // A walk works without them.
    const res = isDone ? null : await p.HC.readWalk({ from: w.start, to: w.end, origin: w.origin }).catch(() => null)
    if (!res) {
      out.push({ ...had, ...w })
      continue
    }
    const { allowed = false, ...numbers } = res
    h.walkNumbers = allowed
    out.push({ ...w, ...numbers, ...(allowed ? { read: now } : {}) })
  }
  return out
}
