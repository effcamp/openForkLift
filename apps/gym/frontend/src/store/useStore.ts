import { create } from 'zustand'
import * as z from 'zod/mini'
import { setRemoteAuth } from '../lib/api.ts'
import { orRest, trpcClient } from '../lib/trpc.ts'
import { localTZ } from '../lib/format.ts'
import { t } from '../lib/i18n.ts'
import { registerCustom, healCustomEx } from '../lib/exercises.ts'
import { syncGymInventory } from '../lib/gym-inventory.ts'
import { DEMO, DEMO_SEEDED } from '../lib/demo.ts'
import { rememberDefaultLang } from '../lib/default-lang.ts'
import { stateJson } from '../lib/state-json.ts'
import {
  MOBILE,
  initReminderSync,
  nativeLoad,
  nativeSave,
  onAppActive,
  readJsonFile,
  syncReminder,
  writeAutoBackup,
  writeJsonFile
} from '../lib/mobile.ts'
import { initHealthSync, syncHealth, readHealth } from '../lib/health-sync.ts'
import { refillIfComplete } from '../lib/rotation.ts'
import { liftLegacy } from '../lib/sync-legacy.ts'
import {
  mergeStates,
  localExtras,
  stampChange,
  highestStamp,
  stampRestore,
  stampReplace,
  inUnitOf,
  keepReset,
  resetIdsOf,
  mergeResetIds,
  entryKey
} from '../lib/sync-merge.ts'
import { convertStateUnit } from '../lib/units.ts'
import { pendingRefCount, settleMedia, loadPending } from '../lib/media-owed.ts'
import { keptHashes } from '../lib/media-refs.ts'
import { mediaStore, mediaStoreInUse } from '../lib/media-store.ts'
import { syncFingerprint } from '../lib/sync-changes.ts'
import {
  applyPulled,
  applyResults,
  clockOffset,
  countPending,
  fromRecords,
  knownAfterMending,
  knownBesideUnread,
  knownForReplace,
  patchRecords,
  pendingChanges,
  sentBeforeMending
} from '../lib/record-sync.ts'
import { saveWorkoutEdit, deleteEditedWorkout } from '../lib/session-edit.ts'
import { appBase } from '../lib/app-base.ts'
import { loadRemote, forgetRemote, connect, normalizeServerUrl, adoptDeviceToken } from '../lib/remote.ts'
import { loadCfAccess, reloadCfAccess } from '../lib/cf-access.ts'
import { RTL_LANGS } from '../lib/i18n-core.ts'
import { DEFAULT_TEMPLATE_ID } from '../lib/structuralBalanceTemplates.ts'

import { WC_DEFAULT } from '../lib/workout-controls.ts'
import { sanitizeAccent, NEW_ACCENT } from '../lib/accent.ts'
import { checkProfile, checkRecords, type Broken } from '../lib/saved-data.ts'
import { dropSetAside, listSetAside, saveUnsaved, setAside, setAsideText, type Source } from '../lib/set-aside.ts'
import { parseAs, readStored } from '../lib/stored.ts'
import { registerExerciseAliases } from '../lib/exercise-aliases.ts'
import { pushSupported, disablePush } from '../lib/push.ts'
import type { ApiError } from '../lib/api.ts'
import type { Change, Known, SyncedRecord } from '../lib/record-sync.ts'
import { pullPage, pushBatch } from '../lib/sync-transport.ts'
import type { PullAnswer } from '../lib/sync-transport.ts'
import type { Doc, LocalExtras } from '../lib/sync-merge.ts'
import type { Pairing } from '../lib/remote.ts'
import type { State, Workout } from '../types/model.ts'

/** The account signed in on this device. */
export interface User {
  id: string
  name?: string
  [key: string]: unknown
}
/** The connection as the screens show it (statusOf ranks the flags). */
export type SyncStatus = 'local' | 'auth' | 'offline' | 'error' | 'held' | 'pending' | 'ok'
/** What the last failed request said: its HTTP status (0 without an answer) and a code. */
export interface SyncError {
  status: number
  code: string
}
/** The store's `sync`: see statusOf in the store for every field. */
export interface Sync {
  status: SyncStatus
  offline: boolean
  pending: boolean
  auth: boolean
  held: boolean
  lastError: SyncError | null
  lastSynced: number
  server: string | null
}
/** The instance's public config (GET /api/config). */
export interface Config {
  signed_in?: boolean
  default_lang?: unknown
  /** Whether the server stores the API tokens (lib/api-tokens.ts). */
  api_tokens?: unknown
  /** Which kinds of photos and videos the server keeps (lib/media-sync.ts). */
  media?: { workouts?: boolean; avatar?: boolean; [key: string]: unknown } | null
  [key: string]: unknown
}
/** What unsyncedChanges answers: anything owed, how many changes (null when unknown), how many photos and videos. */
export interface Unsynced {
  owed: boolean
  count: number | null
  media?: number
}
/** What signing out or disconnecting answers (signOut). */
export interface LeaveResult {
  owed: boolean
  count?: number | null
  media?: number
  stashed?: boolean
}
/** What an adoption did (adoptProfile); `stale` when another sign-in overtook it. */
export interface AdoptResult {
  adopted: boolean
  added: boolean
  merged?: boolean
  stale?: boolean
}
/** The question about this device's own entries at a sign-in: true adds them to the profile. */
export type AskDeviceData = (extras: LocalExtras) => unknown
/** importConflict's answer: what a backup import would delete, and the server copy it read. */
export interface ImportConflict {
  workouts: number
  state: Doc
  rev: number | null
  known?: Known
  local?: boolean
  device?: boolean
}
/** A copy kept on this device for an account (keptChanges). */
export interface KeptCopy {
  server: string | null
  uid: string
  name: string
  at: number
}

/** The profile store: the copy (`S`), the account, the connection, and what changes them. */
export interface StoreState {
  S: State
  user: User | null
  ready: boolean
  sync: Sync
  config: Config | null
  needsMobileOnboarding: boolean
  onboardingAgain: boolean
  permSteps: boolean
  tourSandbox: boolean
  keptRev: number
  asideRev: number
  setAsideList: () => ReturnType<typeof listSetAside>
  dropAside: () => void
  finishPermSteps: () => void
  enterTourSandbox: (mut?: (S: State) => void) => void
  leaveTourSandbox: () => void
  saveNow: () => Promise<void>
  update: (mut: (S: State) => void, push?: boolean) => void
  saveHistoryEdit: () => Workout | undefined | null
  discardHistoryEdit: () => void
  deleteHistoryEdit: () => boolean
  setUnit: (to: 'kg' | 'lb', opts?: { convert?: boolean }) => Promise<void> | null
  resetEverything: () => Promise<void>
  importConflict: (backup: Partial<State> | null | undefined) => Promise<ImportConflict | null>
  importBackup: (backup: Partial<State>, opts?: { mergeWith?: ImportConflict | null }) => void
  replaceState: (S: State, push?: boolean, opts?: { known?: Known }) => void
  autoBackupNow: () => void
  isGuest: () => boolean
  setGuest: (v: boolean) => void
  loadConfig: () => Promise<Config | null>
  refreshConfig: () => Promise<Config | null>
  setUser: (u: User | null, opts?: { adopt?: boolean | { alwaysAsk?: boolean } }) => void
  pushState: () => Promise<void>
  pullState: () => Promise<void>
  syncNow: () => Promise<Sync>
  unsyncedChanges: () => Unsynced
  keptChanges: () => Promise<KeptCopy[]>
  keptState: (server: string | null | undefined, uid: string) => Promise<State | null>
  dropKept: (server: string | null | undefined, uid: string) => Promise<boolean>
  stashedMediaHashes: () => Promise<Set<string>>
  adoptProfile: (ask?: AskDeviceData | null, opts?: { alwaysAsk?: boolean }) => Promise<AdoptResult>
  resumeAdoption: (ask?: AskDeviceData | null) => Promise<AdoptResult | null>
  signOut: (opts?: { force?: boolean }) => Promise<LeaveResult>
  connectToServer: (
    url: string,
    password: string,
    ask?: AskDeviceData | null,
    opts?: { name?: string }
  ) => Promise<void>
  afterConnect: (user: unknown, url: string, ask?: AskDeviceData | null) => Promise<void>
  disconnectServer: (opts?: { force?: boolean }) => Promise<LeaveResult>
  signOutAll: (opts?: { force?: boolean }) => Promise<LeaveResult>
  resetDemo: () => Promise<void>
  boot: () => Promise<void>
}

/** Where a copy stands with the server: the revision it descends from, and whether it owes a change. */
interface SyncBase {
  rev: number
  ts: number
  wid?: string
}
interface Meta {
  base: SyncBase | null
  owed: boolean
}
/** Per-record sync, for this account on this server (RECORDS_KEY). */
interface Recs {
  owner: string | null
  server: string
  cursor: number
  known: Known
  inflight: Change[] | null
}
/** A copy kept aside for an account (STASH_KEY). */
interface Stash extends KeptCopy {
  state: State
  adopt?: boolean
}
type Stashes = Record<string, Stash | undefined>
/** A sign-in's open question (ADOPT_KEY); `pre` the names of what the copy held when it began. */
interface AdoptMark {
  uid: string
  rejoined: boolean
  alwaysAsk: boolean
  pre?: Record<string, string[]>
}
/** The server's whole profile (serverDoc). */
interface ServerDoc {
  state: Doc | null
  rev: number
  known: Known
  take: () => void
}
/** A copy read loosely, as storage, a backup or the server hands it over: the store's shape once DEF is under it. */
const asState = (d: Doc | Record<string, unknown>): State => d as State
/** A key's JSON (null when it is missing; throws on what is not JSON). */
const parseStored = <T = unknown>(key: string): T | null => JSON.parse(localStorage.getItem(key) as string) as T | null
// The shapes of the smaller keys. One that does not fit reads as missing (lib/stored.ts).
const userShape = z.looseObject({ id: z.string() })
const adoptShape = z.looseObject({ uid: z.string() })
const syncShape = z.looseObject({ rev: z.number() })
const recsShape = z.looseObject({
  server: z.string(),
  cursor: z.number(),
  known: z.record(z.string(), z.looseObject({ v: z.number(), h: z.string() })),
  inflight: z.optional(z.nullable(z.array(z.looseObject({ opId: z.string(), kind: z.string(), id: z.string() }))))
})
const stashShape = z.looseObject({ uid: z.string(), state: z.looseObject({}) })

const KEY = 'gym_state_v1'
// Where the saved copy stands with the server: the revision it descends from, and its own `_ts`
// at that moment. `rev` goes back to the server as `baseRev` on every push, so a write over a
// document this device never saw is refused (409) instead of dropping another device's work;
// `ts` tells a pull whether anything changed here since. Each tab keeps its own in memory (`meta`
// in the store); this marker is written beside the saved copy for whichever tab loads it next.
// See pushState/pullState.
const SYNC_KEY = 'gym_sync'
const RECORDS_KEY = 'gym_records' // per-record sync: { owner, server, cursor, known, inflight } (lib/record-sync.ts)
// The server's clock minus this device's, as the last sync measured it (lib/record-sync.ts clockOffset).
const CLOCK_KEY = 'gym_clock_offset'
// Which write of the saved copy this is: a tab finds another tab's write by it (persist, joinSaved).
const WID_KEY = 'gym_state_wid'
// Whose copy that write was: the owner (gym_owner) the writing tab held, '' for a guest's. A tab
// joins only a copy written under the owner it holds itself (joinSaved, syncFromSaved).
const WID_OWNER_KEY = 'gym_state_owner'
const DIRTY_KEY = 'gym_dirty' // the saved copy owes the server a change
// An owed copy an older app (v1.3.9) left behind: its first sync stamps what it changed
// (lib/sync-legacy.ts), holding the fingerprint that app last agreed on with the server.
const LEGACY_KEY = 'gym_legacy_owed'
const SYNCED_AT_KEY = 'gym_synced_at' // when this device and the server last held the same copy
const SYNCED_FP_KEY = 'gym_synced_fp' // a fingerprint of that copy (lib/sync-changes.ts)
// Changes a forced sign-out or disconnect kept on this device, by server and account, until it
// reaches that server as that account again. On a phone also a file beside the state mirror.
const STASH_KEY = 'gym_stash'
const STASH_FILE = 'opengym-stash.json'
// A browser sign-out whose request never reached the server. The session cookie is HttpOnly, so
// only the server's answer to /api/logout takes it out of the browser; until that answer comes,
// boot sends the logout again instead of asking /api/me, which would sign the browser straight
// back in without the password. Any sign-in replaces the cookie and clears the mark.
const LOGOUT_OWED_KEY = 'gym_logout_owed'
// A sign-in (or a phone's pairing) whose question about this device's own entries has not been
// answered yet (adoptProfile): { uid, rejoined, alwaysAsk }. Until it is, nothing syncs — the copy
// on this device may still be a guest's, and a pull or push in that window used to send it over the
// account's profile (QA, v1.3.9: a phone's one workout replaced the twelve on the server while the
// question was open). Kept in storage so an app killed with the question open asks it again on
// the next start instead of pushing the copy it still holds.
const ADOPT_KEY = 'gym_adopt'
// In a request of its own: what else is being asked must not share a sign-out's fate.
const ALONE = { context: { alone: true } }
const askLogout = () =>
  orRest(trpcClient.auth.logout.mutate(undefined, ALONE), '/api/logout', { method: 'POST', body: '{}' })
// Who is signed in. Typed loosely: whatever answers instead of the server must not sign anyone in.
const askMe = (): Promise<{ user?: User | null; deviceToken?: unknown }> => trpcClient.auth.me.query()
// Reads the mark with no argument, sets or clears it with one. Storage that cannot be read owes nothing.
function logoutOwed(on?: boolean): boolean {
  try {
    if (on === undefined) return localStorage.getItem(LOGOUT_OWED_KEY) === '1'
    if (on) localStorage.setItem(LOGOUT_OWED_KEY, '1')
    else localStorage.removeItem(LOGOUT_OWED_KEY)
  } catch {
    /* private mode with storage blocked */
  }
  return false
}
// Mobile build: whose copy the file mirror (lib/mobile.ts, opengym-state.json) holds, and which
// one — { owner, ts }, written after it (saveMirror). A device fact, so never inside S.
const MIRROR_OWNER_FILE = 'opengym-state-owner.json'
const CHECK_MIN_MS = 3000 // rev checks closer together than this are the same event (focus + visibility)
const POLL_MS = 30000 // while the app is open and signed in, ask the server for its revision this often
const AUTO_BACKUP_SOON_MS = 2000 // several photos picked at once make one backup
// Whether `next` has a workout photo or video that `prev` had on none of its workouts.
const workoutMediaHashes = (S: Partial<State> | null | undefined): string[] =>
  (Array.isArray(S?.workouts) ? S.workouts : []).flatMap(w =>
    Array.isArray(w?.media)
      ? (w.media as ({ hash?: unknown } | null)[])
          .map(m => m?.hash)
          .filter((h): h is string => typeof h === 'string' && !!h)
      : []
  )
const gainedWorkoutMedia = (prev: State, next: State) => {
  const had = new Set(workoutMediaHashes(prev))
  return workoutMediaHashes(next).some(h => !had.has(h))
}
/** The settings every loaded copy starts from: a saved copy goes over it (Object.assign). */
export const DEF = {
  unit: 'kg',
  // Accessories. Main lifts follow lib/rest-defaults.ts compoundRest until `compoundRestSec` is set.
  restSec: 90,
  restPauseSec: 15,
  sound: true,
  soundOnSilent: false,
  vibrateOnSilent: false,
  timerFlash: false,
  timedSetOvertime: false,
  keepAwake: true,
  lang: 'en',
  // accent: the old iOS green on purpose. A loaded copy that never picked one (saved before accents,
  // a server document, a backup) keeps the green it always had; a new profile starts on the
  // brand's green instead (freshState, lib/accent.ts NEW_ACCENT).
  theme: 'dark',
  accent: 'lime',
  body: 'male',
  targetW: null,
  // The weekly-rate corridor on the body-weight card (#759, lib/bodyweight.ts rateCorridor).
  rateGoal: null,
  bodyweight: [],
  routines: [],
  week: {},
  dayPlan: {},
  // A note per day off (#261): { [iso]: { tag, text, _ts } } (lib/day-notes.ts). A noted day is
  // excused from the missed-day nudge; each day merges on its own stamp (lib/sync-merge.ts).
  dayNotes: {},
  // The daily-form check-in before a workout (v1.4.5): { [iso]: { sleep, energy, sore, stress, lighter, _ts } }
  // (lib/daily-form.ts), merged per day like dayNotes. `dailyForm` is its switch: undefined until
  // asked once, then true or false.
  dayForm: {},
  // Body measurements (#82, #699): one check-in per day; canonical cm, kg or % according to
  // the field's unit (lib/measurements.ts); merged like weigh-ins (lib/sync-merge.ts).
  measurements: [],
  measurementEnabled: null,
  customMeasurements: [],
  // Lengths in 'cm' or 'in' (#932), whatever the weight unit; null goes with it (lb → in).
  measureUnit: null,
  queue: null, // a planner's floating week (lib/queue.ts) — via the API, or by this rotation feature (below)
  // The in-app rotation's reusable definition — { id, sequence, label } (lib/rotation.ts). Never
  // a live queue: it only ever feeds `queue`, and `queue.rotationId` says the pass is managed here.
  rotation: null,
  // null | 'week' | 'rotation' — which of the two scheduling screens Home/Plan show. A live
  // queue always wins regardless of this (scheduleModeOf, lib/rotation.ts): the flag exists only
  // to keep Rotation selected, and the weekday grid hidden, from the moment it's chosen in
  // Settings/Plan through to the first routine being added — there's no queue yet to derive it from.
  scheduleMode: null,
  // Programmes (#159, lib/programmes.ts): { [id]: programme }, merged per programme, and the one
  // running ({ id, startedOn, pausedOn?, cycle, bump, saved }) or null. Starting one writes its
  // schedule into `week` or `rotation` above, so everything that reads those follows it.
  programmes: {},
  programme: null,
  exWeights: {},
  workouts: [],
  active: null,
  customEx: [],
  gifSize: 'full',
  // Stats activity heatmap metric. Profiles without this key continue to open on time.
  heatmapMetric: 'time',
  // Settings → Units → "Count warm-ups in volume" (#719): off keeps volume to work sets.
  volumeWarmups: false,
  // Settings → Units → "Count body weight in bodyweight lifts" (#794): off keeps a pull-up at its belt.
  volumeBodyweight: false,
  // The workout list folds a finished exercise into one line (Settings → Workout; #241). The
  // workout's ⋯ menu can flip it for the running session (s.active.collapseCompleted).
  collapseCompleted: false,
  // How the Library, the exercise picker and the muscle explorer show exercises — 'list' (rows
  // with a small thumbnail) or 'cards' (a grid of pictures with the name underneath). Switched
  // by the button in those headers (ExerciseViewToggle); older profiles overlay onto the list.
  exerciseView: 'list',
  // Which controls the workout screen shows besides the sets themselves. The default is the
  // lean layout: one "more" button per exercise and a menu on each set number. Every switch
  // brings one of the old always-visible button groups back (Settings → During a workout).
  wc: { ...WC_DEFAULT },
  // One-time hints already shown to this profile, synced so each shows once per person rather
  // than once per device: { swipeSets: true } after the first swipe-on-sets nudge (Workout.jsx).
  hints: {},
  // effort: which per-set effort scale is logged — 'none' | 'rir' | 'rpe'. null, not 'none', so
  // that a profile which never chose (loaded state is overlaid on DEF, on every path: local,
  // server pull, backup import) still falls back to the `showRir` boolean this replaced and
  // keeps the column it had. See effortOf.
  // nudge/tone: the missed-workout nudge (lib/nudge.ts), opt-in, rides on the reminder.
  reminder: { on: false, time: '08:00', tz: null, nudge: false, tone: 'friendly' },
  effort: null,
  autoBackup: false,
  // Equipment profiles (issue: filter Library/picker/routines by what you actually own —
  // e.g. "Home" vs "Gym" — building on the session-only equipment filter from issue #6).
  // Since 1.4.4 (#808) each profile is a gym and also keeps that gym's plates, dumbbells, bars and
  // machine stacks; the top-level plates/dumbbells/barDefaults/stackWeights below are the active
  // gym's copy, and `invGym` (absent until there is a profile) names the gym that copy belongs to.
  // How the two are kept in step, and why: lib/gym-inventory.ts.
  equipProfiles: [],
  activeEquipId: null,
  equipFilterOn: false,
  // Standing per-exercise notes, keyed by exercise id: the gym-specific facts that are true
  // every time you do the movement ("seat 4, pin 7"). Distinct from a routine's `note`, which
  // belongs to one exercise in one plan, and from a session note, which belongs to one day.
  exNotes: {},
  exAliases: {},
  exShownName: {},
  // Favourite exercise ids (issue #6) — sorted to the top of the picker/Library. Personal, so
  // it syncs with the profile but is never part of a shared plan bundle (lib/favourites.ts).
  favEx: [],
  // First day of the week as a getDay() index — 1 Monday, 0 Sunday. Monday is the default so
  // every profile written before this setting existed keeps the week it has been looking at.
  // See lib/format.ts: nothing reads this field directly, everything goes through the helpers.
  weekStart: 1,
  // Decimals on displayed weights: 1 by default, 2 for anyone loading quarter plates or
  // microplates (issue #139). Display only — nothing is stored or rounded differently.
  wdec: 1,
  // Cardio speed shown in 'kmh' or 'mph'. null follows the weight unit (lb reads mph). Display
  // only as well: every speed is stored in km/h (lib/speed.ts).
  speedUnit: null,
  // Per-exercise bar weight overrides, keyed by exercise id, in the profile unit (see
  // lib/bar.ts). Personal equipment, so it syncs with the account but never travels in a
  // shared plan. Logged weights stay the total — this only feeds the plate math.
  barWeights: {},
  // Your bars, per unit: { kg: { 'olympic barbell': 15, … }, lb: { … } } (lib/bar.ts
  // ownBarDefault). What every exercise of that bar type without its own barWeights entry
  // starts from. Not in DEF on purpose: absent means the built-in bars, and a plain setting
  // like restSec for the sync (stamped as a whole in `edited`).
  // Plate inventory, per unit: { lb: { 45: 1, 35: 1, …, _ts }, kg: { … } } — pairs of each size
  // you own (lib/plates.ts), stamped with when the list was last changed so a sync keeps the
  // later one (lib/sync-merge.ts). Kept per unit: a 45 lb plate is not a 20.4 kg one, so a unit
  // switch shows the other unit's inventory instead of converting this one. Absent for a unit,
  // or a list with no sizes = the standard set, plenty of each. Display only, like barWeights.
  plates: {},
  // How an exercise is plate-loaded when the equipment does not say, keyed by exercise id:
  // { kind: 'pairs' | 'single' | 'none' | null, _ts } (lib/plates.ts loadKindFor). A plate-loaded
  // leg press is 'single'; a barbell you never load plates on is 'none'. Absent or null = derived
  // from the equipment. Stamped like the plate list, for the same reason.
  loadKind: {},
  // What a dumbbell or kettlebell weight means, keyed by exercise id: { mode: 'each' | 'total' |
  // null, _ts } (lib/dumbbells.ts). Absent or null = as entered, counted once, which is how every
  // set was read before the choice existed. A routine slot can say its own (cfg.dbLoad).
  dbLoad: {},
  // The dumbbells you own, per unit: { kg: { weights: [3, 6, 8, …], _ts }, lb: { … } }
  // (lib/dumbbells.ts). Single bells, lightest first. Kept per unit and stamped like the plates;
  // absent or empty = no list, and dumbbell lifts step by their increment as before.
  dumbbells: {},
  // A machine's own weight stack, keyed by exercise id: { unit, weights: [5, 11.3, 18.1, …], _ts }
  // (lib/dumbbells.ts, issue #688). Absent or empty = the increment decides, as before.
  stackWeights: {},
  // An exercise's own weight unit, keyed by exercise id: { unit: 'kg' | 'lb' | null, _ts }
  // (lib/ex-unit.ts, issue #657). Shown and typed in that unit, still stored in the profile's.
  // Absent or null = the profile's unit. Stamped like dbLoad.
  exUnit: {},
  // Main lift or accessory, keyed by exercise id: { kind: 'main' | 'accessory' | null, _ts }
  // (lib/lift-kind.ts). Absent or null = its name decides. Stamped like dbLoad.
  liftKind: {},
  // Gym check-in cards (see views/CheckIn.tsx). Each is a membership
  // code shown as a QR/barcode at the gym's turnstile — added by typing it, importing a photo
  // of the card, or scanning it. We only ever keep the code's VALUE, never a photo: the image
  // is regenerated from `value` every time it's shown (lib/qr.ts). `fmt` is the barcode symbology
  // ('qrcode' | 'ean13' | 'code128' | … — lower-cased BarcodeFormat) so it renders as the same
  // kind of code the gym issued. Just data, so it syncs and backs up like everything else.
  //   [{ id, label, value, fmt }]
  gymCards: [],
  // The card the check-in screen last settled on, so it reopens where you left it (handy when
  // you have more than one gym). Holds a gymCards id, or null before any card exists / is chosen;
  // a stale id (card since removed) is simply ignored by the view.
  lastGymCardId: null,
  // Whether the check-in feature is on at all (Settings toggle). Off hides the Home
  // card and the /checkin route; the saved gymCards stay so turning it back on restores them.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  checkIn: true,
  // Whether the body-weight summary card is shown on Home. Off only hides that card: existing
  // entries, Stats and imports keep working.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  showWeightCard: true,
  // The connection banner at the top (components/SyncBanner.tsx, #369/#330). Off hides it; a
  // stuck sync then shows as a dot on Home instead. Defaults on; an older profile without the
  // key reads as on (`!== false`).
  connStatus: true,
  // The quiet line a device with no server shows ("On this phone only…", "Guest mode…", #454).
  // That is a choice, not a fault, so its × hides it for good; a real problem still shows the bar.
  // Defaults on; an older profile without the key reads as on (`!== false`).
  connLocal: true,
  // Where a planned session's reps come from (Settings → During a workout, lib/session-start.ts):
  // 'plan' opens at the routine's own sets × reps and lets history and progression decide the
  // weight; 'last' carries the reps over from the last session, the way it always worked before,
  // and the weight too for an exercise with progression off (nothing else decides it).
  // Absent reads as 'plan' too, which is what the MCP bridge sees on a raw state file.
  startFrom: 'plan',
  // Warm-ups that build themselves from the work weight (Settings → Workout, lib/warmup-ramp.ts):
  // 'off', 'compounds' or 'all'. Absent reads as off, the way every plan worked before.
  warmupAuto: 'off',
  // Where "last time" is read from (Settings → During a workout, lib/history.ts lastAcrossRoutines,
  // #770): 'routine' is the routine's own last session of the exercise, as it has been since #216;
  // 'any' is its newest session in any workout. Absent reads as 'routine'.
  lastFrom: 'routine',
  // The rule of a reps exercise whose routine sets none (Settings → Fine-tuning, lib/progression.ts
  // profileRule). Absent reads as 'linear' too, the way the app always behaved.
  progDefault: 'linear',
  // Per-language choice for translated exercise names: whether the original English name is
  // shown in parentheses next to the translation. Map { '<lang>': boolean }; a missing key
  // (any profile written before this setting existed) reads as shown.
  enParens: {},
  // Per-language choice for translated exercise names: whether the translation is replaced
  // entirely by the original English name. Independent of enParens and keyed by the same base
  // language, so e.g. Italian can keep its parens while German pins names to English. Map
  // { '<lang>': boolean }; a missing key reads as off (translation shown as usual).
  enOnly: {},
  // What the line under an exercise holds today's rows against (#173, views/Workout.tsx): 'last'
  // is the last time in that routine, 'best' the best set of the exercise ever logged. Tapping
  // the line switches it. Absent reads as 'last', the line as it always was.
  logRef: 'last',
  // Structural Balance (views/StructuralBalance.tsx): which built-in ratio template is active,
  // and per-role exercise overrides keyed by `${templateId}:${roleId}` — see
  // lib/structuralBalance.ts's overrideKey(). An override (`{ id, _ts }`, `id: null` once
  // cleared) replaces that role's curated exercise-id whitelist with a single user-chosen
  // exercise id; the stamp is what lets a sync keep the choice made last (lib/sync-merge.ts).
  balanceTemplate: DEFAULT_TEMPLATE_ID,
  balanceOverrides: {}
} satisfies Partial<State> & Record<string, unknown>
const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T

// The draft an update() hands its producer: a copy of the state in which each top-level field is
// copied (deep, as clone does) the first time the producer reads or writes it, and every field it
// never touched stays the very object the previous state holds. A ticked set touches `active` and
// little else, so it no longer copies the whole history (a full clone of a 400-workout profile was
// most of the ~200 ms each tick took). The untouched fields are the old state's own objects, which
// nothing mutates (every change goes through a draft like this one), and keeping them means that
// what reads them by identity — the stamps (sync-merge stampChange), the watch's ready sessions,
// a component's selector — sees them as unchanged, which they are. `done()` turns the fields still
// untouched into plain values; until then reading one copies it, as clone() would have.
export function draftOf<T extends object>(prev: T): { S: T; done(): T } {
  const S = {} as Record<string, unknown>
  const old = prev as Record<string, unknown>
  const plain = (k: string, value: unknown) =>
    Object.defineProperty(S, k, { value, writable: true, enumerable: true, configurable: true })
  for (const k of Object.keys(prev)) {
    const v = old[k]
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue
    if (v === null || typeof v !== 'object') {
      S[k] = typeof v === 'number' && !Number.isFinite(v) ? null : v
      continue
    }
    Object.defineProperty(S, k, {
      enumerable: true,
      configurable: true,
      get() {
        const c = clone(v)
        plain(k, c)
        return c
      },
      set(x: unknown) {
        plain(k, x)
      }
    })
  }
  return {
    S: S as T,
    done() {
      for (const k of Object.keys(S)) if (Object.getOwnPropertyDescriptor(S, k)?.get) plain(k, old[k])
      return S as T
    }
  }
}

// First run on a device whose language renders right-to-left starts in that language
// rather than English; the boot script in index.html mirrors this check for the
// pre-paint direction. The choice is persisted like any other setting once the user
// picks a language.
const detectedLang = () => {
  try {
    const base = (navigator.language || '').toLowerCase().split('-')[0]
    if (base && RTL_LANGS.has(base)) return base
  } catch {
    /* ignore */
  }
  return 'en'
}

// A copy started from nothing on this device. `langAuto` marks its language as one nobody has
// picked yet, so the instance's DEFAULT_LANG or the browser's language may set it
// (lib/default-lang.ts, #303); picking one in Settings clears it. DEF does not carry the mark:
// merged under a saved copy it would claim that every existing profile never chose.
export function freshState(): State {
  const s = asState(clone(DEF))
  s.lang = detectedLang()
  s.langAuto = true
  // Exercise animations: Small (v1.3.11), a thumbnail beside the exercise name that a tap opens,
  // so the first set is on screen without scrolling. DEF stays 'full' for a profile saved before.
  s.gifSize = 'mini'
  // The brand's green (1.4.5). DEF stays on the old green, so only a copy made here gets this.
  s.accent = NEW_ACCENT
  return s
}

// A copy that starts over on this device: Reset everything, or another account signing in here.
// It is a new profile like freshState's (weigh-in off, small animations), but in the language
// already on screen, and still marked as never picked when it never was.
export function restartedState(cur: Partial<State> | null | undefined): State {
  const s = freshState()
  if (cur?.lang) {
    s.lang = cur.lang
    s.langAuto = cur.langAuto === true
  }
  return s
}

const ownerNow = () => {
  try {
    return localStorage.getItem('gym_owner') || ''
  } catch {
    return ''
  }
}
// How many pieces the start set aside, said once the app is up (tellSetAside).
let asideAtStart = 0

// The saved copy as this device can read it (lib/saved-data.ts): a record that cannot be read is
// mended or left out, and kept as it was (lib/set-aside.ts).
function loadState(): State {
  let raw: string | null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    return freshState()
  }
  let saved: unknown = null
  try {
    saved = JSON.parse(raw ?? 'null')
  } catch {
    /* cut short, or not ours: kept as text below */
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    if (raw && raw !== 'null' && setAsideText(raw, ownerNow(), KEY)) asideAtStart++
    forgetRecords()
    return freshState()
  }
  const { state, broken } = checkProfile(saved as Record<string, unknown>)
  const s = asState(sanitizeAccent(Object.assign(clone(DEF), state)))
  if (!state.lang) s.lang = detectedLang()
  if (broken.length) asideAtStart += setAside(broken, 'device', ownerNow())
  return mendRecords(s, broken)
}
// With no copy to go by, what the server was known to hold says nothing about this one: compared
// with an empty copy, every record of it would go out as a deletion. Without it the next sync is a
// first pull, the server's records winning. A batch on its way may be the last of its edits.
function forgetRecords() {
  try {
    const sent = (readStored(recsShape, RECORDS_KEY) as Recs | null)?.inflight?.filter(c => !c.deleted) ?? []
    const lost = sent.map(c => ({ key: c.kind + ':' + c.id, data: c.data, why: 'not sent', lost: true, gone: true }))
    if (lost.length) asideAtStart += setAside(lost, 'device', ownerNow())
    localStorage.removeItem(RECORDS_KEY)
    localStorage.removeItem(SYNC_KEY)
  } catch {
    /* storage blocked: nothing syncs from it either */
  }
}
// The saved copy and what the sync knows, in step with the copy as it was mended. The records go
// first: stopped in between, the next start mends the same copy again and deletes nothing. The
// whole profile is pulled once, so that a record the server has in order comes back from there; and
// on every start while there is one this app could not read, since an update may have learned to.
function mendRecords(mended: State, broken: Broken[]): State {
  let S = mended
  try {
    const held = localStorage.getItem(RECORDS_KEY)
    const r = parseAs(recsShape, held) as Recs | null
    if (held && !r) forgetRecords()
    else if (r && r.owner === ownerNow() && (broken.length || Object.values(r.known).some(k => k.unread))) {
      const sent = sentBeforeMending(broken, r.inflight).filter(
        c =>
          !checkRecords([{ kind: c.kind, id: c.id, ord: null, data: c.data, deleted: false, version: 0, seq: 0 }])
            .broken.length
      )
      if (sent.length) S = asState(patchRecords(S, sent, r.known))
      const restored = new Set(sent.map(c => c.kind + ':' + c.id))
      const known = broken.length ? knownAfterMending(S, r.known, broken, r.inflight, restored) : r.known
      localStorage.setItem(RECORDS_KEY, JSON.stringify({ ...r, known, cursor: 0 }))
    }
    if (broken.length) {
      const was = localStorage.getItem(KEY)
      localStorage.setItem(KEY, stateJson(S))
      // A smaller copy may have made the room. If not, the copy as it was is the only place the
      // originals are kept: it stays there until the next change is saved (tellSetAside says so).
      if (!saveUnsaved() && was) localStorage.setItem(KEY, was)
    }
  } catch {
    /* storage refused: the copy in memory is the mended one, and the next save tries again */
  }
  return S
}

// Whether a copy holds anything of its own worth keeping over another: workouts, routines,
// weigh-ins and custom exercises. A custom exercise is all a new guest may have made — with its
// photo or video, which the server counts as unreferenced until the state that names it lands —
// so a profile created from such a copy takes it at once, like one holding a workout.
const hasData = (st: Partial<State>): boolean =>
  !!(
    (st.workouts || []).length ||
    (st.routines || []).length ||
    (st.bodyweight || []).length ||
    (st.customEx || []).length ||
    ((st.measurements as unknown[] | undefined) || []).length ||
    Object.values(st.exAliases || {}).some(v => Array.isArray(v) && v.length)
  )

// What moves a running workout (persist): it starts or ends, an exercise or a set comes or goes, a
// set or one side of it is ticked. Weights, reps and the rest of what is typed are left out.
const workoutShape = (a: Workout | null | undefined) =>
  a
    ? JSON.stringify([
        a.id,
        a.start,
        (a.entries || []).map(e => [e.id, (e.sets || []).map(x => [!!x.done, !!x.sides?.L?.done, !!x.sides?.R?.done])])
      ])
    : null

export const useStore = create<StoreState>()((set, get) => {
  type Timer = ReturnType<typeof setTimeout>
  const stopTimer = (tm: Timer | null) => {
    if (tm != null) clearTimeout(tm)
  }
  let pushTm: Timer | null = null
  let saveTm: Timer | null = null
  let toldTooLarge = false
  let toldNoRoom = false // the save itself was refused — said once per streak, like the above
  let pushing: Promise<void> | null = null // the PUT in flight, so a second push waits for it instead of racing it
  let pushAgain = false // a push asked for while one was in flight — run once more after it
  let pulling: Promise<void> | null = null // the GET in flight, so two resume signals make one request
  let configFetch: Promise<Config | null> | null = null // the /api/config in flight, so two callers make one request
  let pushPending = false // a change made before boot's pull — pushed once boot is through
  let forceNext = false // the next push replaces the server copy outright (reset)
  // A backup import's replace: pushed against the revision the import's check read (importRead),
  // so a change another device synced while the confirm was open is merged in, not wiped.
  let replaceRev: { known: Known } | null = null
  let importRead: { uid: string | undefined; state: Doc | null; rev: number; known: Known } | null = null // what importConflict last read: { uid, state, rev }
  let lastCheck = 0
  let pollTm: Timer | null = null
  let offlineChanges = false // a push failed for lack of network — the next one that lands says so
  let backupTm: Timer | null = null // phone: the auto-backup after workout media changed, on its debounce
  let adoptHold = false // a sign-in's adoption has not decided yet: no pull, no push (ADOPT_KEY)
  let adopting: Promise<AdoptResult> | null = null // the adoptProfile in flight
  let rejoined = false // the account signing in is the one this copy already belongs to (setUser)
  let pairedBase: string | null = null // mobile build: the address of the paired server, while there is one
  let fpOf: State | null = null // the copy the stored fingerprint was last taken of (confirmed)
  let keeping: Promise<void> | null = null // phone: the file write of what keepForPrevious set aside, until it lands
  let mirrorQ: Promise<void> = Promise.resolve() // phone: the file mirror's writes, one after the other (saveMirror)
  // The write of the saved copy this tab last read or made, and whose copy it was (joinSaved).
  let seenWid = (() => {
    try {
      return localStorage.getItem(WID_KEY)
    } catch {
      return null
    }
  })()
  // The tour's practice workout (components/Tour.jsx): while it runs the store shows a copy with a
  // sample session in it, and nothing of that copy is written anywhere: not to storage, not to the
  // phone's file, not to the server. `real` is the copy it stands in for, untouched, and comes back
  // as it was. Syncing waits meanwhile (a pull landing in the copy would be lost with it).
  let sandbox: { real: State; owesPush: boolean } | null = null // { real, owesPush }
  const live = () => (sandbox ? sandbox.real : get().S)
  let seenOwner = (() => {
    try {
      return localStorage.getItem('gym_owner')
    } catch {
      return null
    }
  })()
  // Another tab signed in or out under this one (the gym_owner storage event below): what this
  // tab holds is no copy of the new owner's, so it writes nothing until it has taken that owner's
  // saved copy as it is (takeSaved).
  let handedOver = false
  const staleUid = 'device-tab-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  // A copy that owes the server a change and was never written with a write id was last saved by
  // an app from before this one (v1.3.9), which stamped none of its settings, plan days or notes.
  // Noted now, before this app's first save writes a write id beside it.
  try {
    if (
      !seenWid &&
      seenOwner &&
      localStorage.getItem(DIRTY_KEY) === '1' &&
      localStorage.getItem(KEY) &&
      !localStorage.getItem(LEGACY_KEY)
    ) {
      let fp = null
      try {
        fp = parseStored(SYNCED_FP_KEY)
      } catch {
        /* no fingerprint: the copy is kept aside instead */
      }
      localStorage.setItem(LEGACY_KEY, JSON.stringify({ fp, owner: seenOwner }))
    }
  } catch {
    /* storage refused: the first sync merges it as before */
  }
  // Said once, with where to find it (components/SetAside.tsx).
  const tellSetAside = (n: number) => {
    if (!n) return
    set({ asideRev: get().asideRev + 1 })
    import('./useUI.ts')
      .then(({ useUI }) =>
        useUI
          .getState()
          .toast(
            saveUnsaved()
              ? t('Some saved data could not be read. The original is kept in Settings, Data & backup.')
              : t(
                  'Some saved data could not be read, and there is no room to keep it. Save it now in Settings, Data & backup.'
                )
          )
      )
      .catch(() => {})
  }
  // A copy from outside this store (the phone's file, a kept copy), as the app can read it.
  const readable = <S extends object>(doc: S, from: Source): S => {
    const { state, broken } = checkProfile(doc)
    if (broken.length) tellSetAside(setAside(broken, from, ownerNow()))
    return state
  }
  const readableRecords = (got: SyncedRecord[]): SyncedRecord[] => {
    const { records, broken } = checkRecords(got)
    if (broken.length) tellSetAside(setAside(broken, 'server', get().user?.id || ''))
    return records
  }
  const readLegacy = () => {
    try {
      return parseStored<{ fp: unknown; owner: string | null }>(LEGACY_KEY) || null
    } catch {
      return null
    }
  }
  const clearLegacy = () => {
    try {
      localStorage.removeItem(LEGACY_KEY)
    } catch {
      /* the next sync tries again */
    }
  }

  const readAdopt = () => {
    try {
      return readStored(adoptShape, ADOPT_KEY) as AdoptMark | null
    } catch {
      return null
    }
  }
  const writeAdopt = (v: AdoptMark | null) => {
    try {
      if (v) localStorage.setItem(ADOPT_KEY, JSON.stringify(v))
      else localStorage.removeItem(ADOPT_KEY)
    } catch {
      /* the hold in memory still stands */
    }
  }
  // The adoption owed by the account signed in now, if there is one.
  const adoptOwed = () => {
    const m = readAdopt()
    const u = get()?.user
    return m && u && m.uid === u.id ? m : null
  }
  // Sync held or not, and the screens told (`sync.held`, status 'held').
  const setHold = (on: boolean) => {
    adoptHold = on
    if (get()?.sync) setSync({ held: on })
  }
  // The question is answered: sync as usual from here.
  const releaseAdopt = () => {
    setHold(false)
    writeAdopt(null)
  }
  const readStoredSync = () => {
    try {
      return readStored(syncShape, SYNC_KEY) as SyncBase | null
    } catch {
      return null
    }
  }
  const storedOwed = () => {
    try {
      return localStorage.getItem(DIRTY_KEY) === '1'
    } catch {
      return false
    }
  }

  /* Where the copy in memory stands with the server: the revision it descends from (`base`, as
     { rev, ts }) and whether it owes the server a change (`owed`). Both belong to the copy, per
     tab. The marker and the dirty flag in localStorage are shared by every tab of the browser:
     a tab left open used to quote the revision ANOTHER tab had just synced, so the server saw a
     current baseRev, took the stale copy without a 409, and the workout logged in the other tab
     was gone (#283); and a tab that owed nothing read another tab's failed push as its own,
     merged where it should have adopted, and brought back what the other tab had just deleted.
     Every copy this store puts in place records where it stands; storage is only where a copy
     loaded fresh (a new tab, a reload) learns it, which is why persist writes them beside it.
     A copy set on the store directly, not through persist, has nothing recorded yet: it takes
     what storage says the first time it is asked, and keeps that. */
  const meta = new WeakMap<State, Meta>()
  const metaOf = (S: State = get().S): Meta => {
    let m = meta.get(S)
    if (!m) {
      m = { base: readStoredSync(), owed: storedOwed() }
      meta.set(S, m)
    }
    return m
  }
  // The saved copy is not the one in memory: its last write was refused (storage full). The
  // marker and the dirty flag then must not describe the copy in memory, or a restart loads the
  // older saved copy as one in step with a newer revision, calls it synced, and its next push
  // (a conditional one that matches) deletes from the server everything it received meanwhile.
  // Until a write lands again the marker is left out (a restart merges, its first-sync path) and
  // the copy stays owed.
  let storeLag = false
  const saveMarker = (base: SyncBase | null) => {
    try {
      if (!base || storeLag) {
        localStorage.removeItem(SYNC_KEY)
        return
      }
      const v = JSON.stringify(base)
      // Unchanged, it is not written again: other tabs react to this key moving (see below).
      if (localStorage.getItem(SYNC_KEY) !== v) localStorage.setItem(SYNC_KEY, v)
    } catch {
      /* storage refused — the copy in memory still knows */
    }
  }
  const saveOwed = (owed: boolean) => {
    try {
      if (owed || storeLag) localStorage.setItem(DIRTY_KEY, '1')
      else localStorage.removeItem(DIRTY_KEY)
    } catch {
      /* as above */
    }
  }
  // `wid`: the write id of the server's document at that revision (api/server.js PUT /api/data):
  // the same `rev` after the server went back in time names a different document.
  const writeSync = (rev: number, ts: number | undefined, wid?: unknown) => {
    const base: SyncBase = { rev, ts: ts || 0, ...(typeof wid === 'string' ? { wid } : {}) }
    meta.set(get().S, { ...metaOf(), base })
    saveMarker(base)
  }
  const dropSync = () => {
    meta.set(get().S, { ...metaOf(), base: null })
    saveMarker(null)
  }
  const markOwed = (owed: boolean) => {
    meta.set(get().S, { ...metaOf(), owed })
    saveOwed(owed)
  }
  // Whether anything here is still on its way to the server: a push that failed, one waiting in
  // the debounce or in flight, a change made while boot was pulling, or a copy changed since the
  // copy that differs from what this device last agreed with the server about.
  // A copy that never synced records here (one an older version kept) owes whatever it holds.
  const recsSynced = (r: Recs) => !!(r.cursor || Object.keys(r.known).length)
  const localChanged = () => {
    if (!get()?.user) return false
    const r = loadRecs()
    return recsSynced(r) ? countPending(get().S, r.known) > 0 : hasData(get().S)
  }
  // A sign-in whose question is still open (adoptHold, e.g. its GET failed) holds a copy that has
  // reached no server yet: with any data in it, it is owed, so a sign-out asks and keeps it aside
  // instead of wiping the guest's history and what was logged during the hold.
  const owesOwn = () => metaOf().owed || pushPending || pushTm !== null || !!pushing || localChanged()
  const owes = () => owesOwn() || (adoptHold && hasData(get().S))

  /* The connection as the screens show it (components/SyncBanner.tsx, Settings). The flags are set
     where each outcome is known; `status` is derived from them here, once, so no screen has to
     rank them:
       'local'   no server: an unpaired phone, a guest, nobody signed in
       'auth'    the server refuses this device (a 401), or the phone has lost its pairing
       'offline' the server could not be reached at all (no network, DNS, a timeout)
       'error'   it answered with a failure: 5xx, 403, 413, a page that is not ForkLift's
       'held'    signed in, but the question about this device's own entries is still open
       'pending' reachable, and a change is still waiting to reach it
       'ok'      this device holds what the server holds
     `pending`: a change is owed and the last attempt did not land. `lastSynced`: when this device
     and the server last held the same copy. `lastError`: { status, code } of the failure behind
     'auth', 'offline' or 'error' (status 0 without an HTTP answer). `server`: the base URL this
     device syncs with, or null on a phone that has none. */
  // 'held': a sign-in's question about this device's own entries is still open (adoptProfile), and
  // nothing syncs until it is answered — said after a failed connection, which is why it is held.
  const statusOf = (x: Omit<Sync, 'status'>, user: User | null): SyncStatus =>
    x.auth
      ? 'auth'
      : !user
        ? 'local'
        : x.offline
          ? 'offline'
          : x.lastError
            ? 'error'
            : x.held
              ? 'held'
              : x.pending
                ? 'pending'
                : 'ok'
  const sameError = (a: SyncError | null | undefined, b: SyncError | null | undefined) =>
    a && b ? a.status === b.status && a.code === b.code : a === b
  const setSync = (patch: Partial<Sync>) => {
    const cur = get().sync
    const next: Sync = { ...cur, ...patch }
    next.status = statusOf(next, get().user)
    const was = cur as unknown as Record<string, unknown>,
      now = next as unknown as Record<string, unknown>
    if (Object.keys(now).some(k => (k === 'lastError' ? !sameError(next.lastError, cur.lastError) : now[k] !== was[k])))
      set({ sync: next })
  }
  const isNetworkError = (e: unknown) => !!e && (e as Partial<ApiError>).status == null // fetch itself failed, or gave up: no response at all
  // Cloudflare Access saying no is not the server refusing this device: the pairing is fine (#1529).
  const refused = (e: Partial<ApiError> | null | undefined) =>
    (e?.status === 401 && e?.code !== 'cf-access') || e?.code === 'not-paired'
  // The server answered: whatever was wrong with the connection is over.
  const reached = (extra = {}) => setSync({ offline: false, auth: false, lastError: null, ...extra })
  // What a failed request says about the connection. A refused token and a phone without a
  // pairing are the same thing to the person holding it — the device has to be paired or signed
  // in again, and nothing on it is lost meanwhile.
  const failed = (e0: unknown, extra: Partial<Sync> = {}) => {
    const e = e0 as Partial<ApiError> | null | undefined
    const lastError: SyncError = {
      status: e?.status ?? 0,
      code: e?.code || (e?.status === 401 ? 'auth' : isNetworkError(e) ? 'network' : 'http')
    }
    if (refused(e)) setSync({ auth: true, offline: false, lastError, ...extra })
    else if (isNetworkError(e)) setSync({ offline: true, lastError, ...extra })
    else setSync({ offline: false, lastError, ...extra })
  }
  // This device and the server hold the same copy: a push landed, a pull adopted, or a check found
  // that nothing moved on either side. The fingerprint is what signing out counts changes against.
  const confirmed = (S: State) => {
    const at = Date.now()
    try {
      localStorage.setItem(SYNCED_AT_KEY, String(at))
      if (fpOf !== S) {
        localStorage.setItem(SYNCED_FP_KEY, JSON.stringify(syncFingerprint(S)))
        fpOf = S
      }
    } catch {
      /* storage refused — only the count is lost */
    }
    reached({ pending: false, lastSynced: at })
  }

  // The server this device syncs with: the paired address on a phone, the page's own origin and
  // subpath (#238) in a browser. null on a phone without one — local mode, or a pairing lost
  // under an earlier version, which kept no address.
  const serverBase = () => {
    if (MOBILE) return pairedBase
    try {
      return location.origin && location.origin !== 'null' ? location.origin + appBase().replace(/\/$/, '') : null
    } catch {
      return null
    }
  }

  /* GHSA-656w-p99j-x8hf. A request to the server belongs to the account and the server it was
     made for. One started for account A and answered after this device moved on (another
     account signed in, the session ended, another tab signed out, the phone paired elsewhere)
     used to land in whatever the store held by then: A's revision written as B's, A's server
     copy merged into B's and pushed again under B's session. So every sync request takes the
     session it starts in (`syncSession`) and every step after an await checks it is still the
     current one (`isCurrent`) before it touches the copy, the marker, the status or the stashes,
     or sends anything more; a stale answer is dropped. A new session (`newSession`) also drops
     the timers and the requests in flight the next account must not wait on or inherit. What A
     still owed is not lost by this: an account switch keeps it aside for A first
     (keepForPrevious), and a copy that stays A's (a session that ended) still owes it. */
  /** The account and server a sync request was made for (GHSA-656w-p99j-x8hf). */
  type Session = { uid: string | null; server: string | null }
  let syncSession: Session = { uid: null, server: null }
  // The requests in flight belong to the session that is over: nobody waits on them any more.
  const openSession = () => {
    syncSession = { uid: get()?.user?.id ?? null, server: serverBase() }
    pushing = null
    pushAgain = false
    pulling = null
    adopting = null
  }
  // The session of the account and server this device syncs with now. Every way to another
  // account starts one on its own (newSession: setUser, the owner changing in another tab, a new
  // pairing); one that changed the account some other way is caught here, the first time anyone
  // asks. Only what was in flight is let go then: what was armed since is the new account's.
  const currentSession = () => {
    if (syncSession.uid !== (get()?.user?.id ?? null) || syncSession.server !== serverBase()) openSession()
    return syncSession
  }
  const isCurrent = (tok: Session) => tok === currentSession()
  // Another account, or another server: what was armed for the previous one goes too.
  const newSession = () => {
    openSession()
    stopTimer(pushTm)
    pushTm = null
    pushPending = false
    forceNext = false
    replaceRev = null
    importRead = null
    lastCheck = 0
  }
  // The address a phone syncs with changed: what was in flight was for the previous server.
  const setPairedBase = (base: string | null) => {
    if (base === pairedBase) return
    pairedBase = base
    newSession()
  }

  initReminderSync(() => get().S)
  // What it reads back from the health hub (heart rate, weigh-ins) goes in as any change does.
  initHealthSync(
    () => get().S,
    fn => get().update(fn)
  )

  // Mobile build: the file mirror, and beside it whose copy it is and which one (its `_ts`) —
  // restoreFromMirror takes the file back only for that account, and only while the two agree,
  // so a mirror write that failed, or a kill between the two writes, leaves a file that is never
  // taken. One write at a time, each of the copy in the store when its turn comes: a slow write
  // can never land after a later one.
  const saveMirror = () =>
    (mirrorQ = mirrorQ
      .then(async () => {
        const S = live()
        let owner = null
        try {
          owner = localStorage.getItem('gym_owner')
        } catch {
          /* unknown — the file is then nobody's */
        }
        await nativeSave(S)
        await writeJsonFile(MIRROR_OWNER_FILE, { owner, ts: S._ts || 0 })
      })
      .catch(() => {}))
  // Mobile build: mirror the state into a file in the app's data directory (survives WebView
  // storage eviction) and keep the native reminder schedule in step with the weekly plan.
  // `now` skips the wait and returns the write, for a copy that replaced the last one wholesale.
  const nativePersist = (now = false) => {
    stopTimer(saveTm)
    saveTm = null
    const write = () => {
      saveTm = null
      void syncReminder(live())
      syncHealth(live()).catch(() => {})
      readHealth(live).catch(() => {})
      return saveMirror()
    }
    if (now) return write()
    saveTm = setTimeout(() => void write(), 800)
    return null
  }

  // `_ts` is when this device last changed the data; the entry stamps the merges of two copies
  // read (lib/sync-merge.ts) build on it. A copy merely adopted from the server or the file mirror
  // keeps the stamp it came with: re-stamping a read would make an unchanged copy look newer than
  // a real change made on another device. A change is never stamped
  // before the revision it builds on: that stamp came from the clock of whichever device wrote
  // it, and with this clock behind, the change looked older than its own base — unchanged — and
  // a pull replaced it with the server's copy.
  /* Two tabs of one browser share the saved copy, and each writes its own copy over it whole. A
     change one tab saved and had not pushed (offline, the server down, a guest who never pushes)
     was gone as soon as the other tab saved anything, or the closed tab's finished workout was:
     no trace in storage, on the server or in the count of changes owed. And a second tab's pull
     wrote its `active: null` over the workout running in the first. So every write of the saved
     copy carries a write id (WID_KEY). A tab that finds another tab's write there joins that copy
     into its own first, the way two devices merge (joinSaved), and a tab told of one by the
     browser (the storage event below) takes it into memory straight away. The running workout
     belongs to the browser, not the tab: it is the saved copy's unless this change touched it. */
  const sameCopy = (a: State, b: State) => JSON.stringify({ ...a, _ts: 0 }) === JSON.stringify({ ...b, _ts: 0 })
  const readWid = () => {
    try {
      return localStorage.getItem(WID_KEY)
    } catch {
      return null
    }
  }
  const readOwner = () => {
    try {
      return localStorage.getItem('gym_owner')
    } catch {
      return null
    }
  }
  // The owner the saved copy was written under; null for a copy saved before this was recorded.
  const readWidOwner = () => {
    try {
      return localStorage.getItem(WID_OWNER_KEY)
    } catch {
      return null
    }
  }
  // The saved copy is the one this tab may join: written under the owner this tab holds. QA
  // 2026-10-06: a sign-out (or another account signing in) wrote its wiped copy while the owner
  // key still named the previous account, a second tab joined its whole in-memory copy into it,
  // and the next guest, or the next profile created there, got the previous account's history.
  const savedIsMine = () => {
    if (readOwner() !== seenOwner) return false
    const tag = readWidOwner()
    return tag === null || tag === (seenOwner || '')
  }
  const readSaved = () => {
    try {
      const raw = localStorage.getItem(KEY)
      return raw ? asState(Object.assign(clone(DEF), JSON.parse(raw) as Record<string, unknown>)) : null
    } catch {
      return null
    }
  }
  // Another tab's copy joined into `mine`; `touched` when this change set the running workout.
  const joinTabs = (mine: State, theirs: State, touched: boolean) => {
    const merged = asState(Object.assign(clone(DEF), mergeStates(mine, theirs)))
    merged.active = touched ? carryActive(mine, merged) : carryActive(theirs, merged)
    return merged
  }
  // `S` with what another tab saved since this one last read or wrote the copy; null when there is
  // nothing to join (the same write, no saved copy, or a copy another account's sign-in replaced).
  const joinSaved = (S: State, prev: State | undefined) => {
    if (readWid() === seenWid || !savedIsMine()) return null
    const theirs = readSaved()
    if (!theirs) return null
    const touched = JSON.stringify(prev?.active ?? null) !== JSON.stringify(S?.active ?? null)
    const merged = joinTabs(S, theirs, touched)
    return sameCopy(merged, S) ? null : merged
  }

  // A tab whose owner changed under it (another tab signed in or out) does not write: its copy is
  // not the new owner's, and written, it went into that owner's copy, settings and all, and on to
  // the server (QA 2026-10-06). Once the new owner's copy is saved it takes that copy as it is.
  // What it was asked to save was made on the empty copy it holds meanwhile, never on the previous
  // owner's: that small change is kept aside, as "Keep profile as is" keeps a device's copy.
  const refuseStale = (S: State) => {
    if (!handedOver) return false
    takeSaved()
    stopTimer(pushTm)
    pushTm = null
    if (hasData(S)) keepAside(S, t('This device, before signing in'), staleUid).catch(() => {})
    return true
  }
  const persist = (S: State, push = true, stamp = true) => {
    if (sandbox) {
      set({ S })
      return
    }
    if (refuseStale(S)) return
    const { base, owed } = metaOf() // the copy being replaced; the new one stands where it stood
    const joined = joinSaved(S, get()?.S)
    if (joined) S = joined
    // A join holds another tab's changes, which this copy then owes the server too.
    if (stamp || joined) S._ts = Math.max(Date.now(), (base?.ts || 0) + 1, Number(S._ts) || 0)
    // Every copy that enters the store — an edit, a pull, an adoption, a restored backup — has its
    // custom exercises marked as such (#378): one stored without the flag by an older plan import
    // goes out with it on the next push, without a stamp of its own (healCustomEx).
    S.customEx = healCustomEx(S.customEx)
    registerCustom(S.customEx)
    registerExerciseAliases(S.exAliases, S.exShownName)
    // A refused write used to take the change with it — Finish looked like it simply did
    // nothing. The copy is kept in memory either way and marked as owed to the server, so a
    // signed-in device still gets it there; and it is said out loud once, because a change that
    // is not on the device is the one thing the screen cannot show on its own.
    let saved = true
    try {
      // The marker goes first: a tab that loads the copy in between gets an older base than the
      // copy's, which costs one merge at worst — never a newer one, which would lose data.
      saveMarker(base)
      localStorage.setItem(KEY, stateJson(S))
      localStorage.setItem(WID_OWNER_KEY, seenOwner || '')
      const wid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
      localStorage.setItem(WID_KEY, wid)
      seenWid = wid
      seenOwner = readOwner()
      toldNoRoom = false
      if (storeLag) {
        storeLag = false
        saveMarker(base)
      } // the saved copy is this one again
    } catch {
      saved = false
      storeLag = true
      try {
        localStorage.removeItem(SYNC_KEY)
      } catch {
        /* nothing to take back */
      }
      if (!toldNoRoom) {
        toldNoRoom = true
        import('./useUI.ts')
          .then(({ useUI }) =>
            useUI
              .getState()
              .toast(
                t(
                  'This device is out of storage: the change is not saved on it. Signed in, it still goes to the server.'
                )
              )
          )
          .catch(() => {})
      }
    }
    meta.set(S, { base, owed: owed || !saved || (!!joined && storedOwed()) })
    if (!saved) saveOwed(true)
    // The running workout moved (a set ticked, added or removed, a workout started or finished): on
    // a phone it goes to the file at once rather than after the usual wait. localStorage alone is
    // not enough there: the WebView writes it to disk on its own schedule, and an app killed within
    // that moment (or iOS ending it in the background before the page's timers run again) lost the
    // last set. A value typed into a set is not a move: it waits like any change (#1089).
    const workoutMoved = MOBILE && workoutShape(get()?.S?.active) !== workoutShape(S.active)
    set({ S })
    // A copy that replaces the last one wholesale and keeps an older stamp — adopted from the
    // server — goes to the file at once. Until it does, the file holds the copy it replaced,
    // which looks newer, and a start in between would take that one back (restoreFromMirror).
    if (MOBILE) void nativePersist(!stamp || workoutMoved)
    if (push) lastEditAt = serverNow()
    if (push && get().user) {
      // Before boot has pulled, the copy in hand may be older than the server's: a push now
      // would carry it with a stale (or no) baseRev. It waits for finishBoot.
      if (!get().ready) {
        pushPending = true
        return
      }
      stopTimer(pushTm)
      pushTm = setTimeout(() => void get().pushState(), 1500)
    }
  }
  // Boot's last step: from here on changes push, and one made during boot goes now.
  const finishBoot = (extra: Partial<StoreState> = {}) => {
    set({ ready: true, ...extra })
    tellSetAside(asideAtStart)
    asideAtStart = 0
    if (pushPending && get().user) {
      stopTimer(pushTm)
      pushTm = setTimeout(() => void get().pushState(), 1500)
    }
    pushPending = false
  }

  // A signed-in device shows what the server has. Coming back — to the tab, the window, the app,
  // the network — and every half minute while open, it asks the server for its revision (one
  // small GET) and fetches the document only when the number moved; a change still owed to the
  // server is pushed on the same occasion. A phone that sat in a pocket all afternoon and a
  // desktop tab left open all week used to show, and then push, whatever they last had.
  // The phone's timezone, on the profile (S.tz) and on the reminders that keep their own: the
  // server and the MCP work out "today" and a reminder's time in it (#92), so it must follow the
  // phone. Stamped on every load and on every return to the app, so a trip needs no visit to
  // Settings. Nothing changes, and nothing syncs, while the zone stays the same.
  const restampTz = () => {
    const tz = localTZ()
    const S = get().S
    type Reminder = { on?: boolean; tz?: string; [key: string]: unknown }
    const stale = (r: unknown): r is Reminder => !!(r as Reminder | null)?.on && (r as Reminder).tz !== tz
    if (S.tz === tz && !stale(S.reminder) && !stale(S.checkinReminder)) return
    get().update(s => {
      s.tz = tz
      if (stale(s.reminder)) s.reminder = { ...s.reminder, tz }
      if (stale(s.checkinReminder)) s.checkinReminder = { ...s.checkinReminder, tz }
    })
  }

  const checkRev = async (force = false) => {
    if (sandbox) return
    if (!get().user || !get().ready || document.visibilityState === 'hidden') return
    // Back in the app: a trip may have moved the phone's zone. (The first stamp is the load's.)
    if (!adoptHold && get().S.tz) restampTz()
    if (!force && Date.now() - lastCheck < CHECK_MIN_MS) return
    lastCheck = Date.now()
    // A sign-in still deciding what becomes of this copy: no check of its own. One whose adoption
    // never ran or did not get through (no server, a pairing that failed on the way to it) runs it
    // here, question and all; one already running is left to answer.
    if (adoptHold) {
      if (!adopting && adoptOwed()) void get().resumeAdoption()
      return
    }
    if (pulling) return pulling
    return get().pullState() // records: the pull itself is the small check
  }
  const schedulePoll = () => {
    stopTimer(pollTm)
    pollTm = setTimeout(() => {
      void checkRev()
      schedulePoll()
    }, POLL_MS)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkRev()
  })
  window.addEventListener('focus', () => checkRev())
  window.addEventListener('pageshow', e => {
    if (e.persisted) void checkRev()
  })
  window.addEventListener('online', () => checkRev(true)) // also retries a push that failed offline
  // Back in the app: a Cloudflare Access token the last start could not read (a locked iPhone that
  // started the app in the background, #1529) is read again before the check goes out.
  onAppActive(() => {
    void reloadCfAccess()
      .catch(() => false)
      .then(() => checkRev())
  })
  schedulePoll()

  // Both copies changed: keep both sides' entries, let the newer copy decide the rest
  // (lib/sync-merge.ts), and remember the server's revision so the push that follows is
  // conditional on exactly the document that was merged. The merged copy is stamped — it is a
  // real change this device now holds — while `ts` in the base stays old, so a pull that
  // happens before the push lands still sees it as unsent.
  const mergeInto = (local: State, remote: Doc, rev: number | null | undefined) => {
    const ts = metaOf().base?.ts || 0
    // The first merge of an older app's owed copy: what that app changed besides its lists is
    // stamped so the merge keeps it (lib/sync-legacy.ts). When that cannot be told, the copy as
    // it was is kept aside before the merge, to be saved from Settings, so nothing is lost.
    const legacy = readLegacy()
    if (legacy && legacy.owner === get().user?.id) {
      const lifted = liftLegacy(
        local,
        remote,
        legacy.fp,
        Math.max(Date.now(), highestStamp(local) + 1, highestStamp(remote) + 1)
      )
      if (!lifted.resolved) void keepAside(local, t('This device, before the update'))
      local = asState(Object.assign(clone(DEF), lifted.state))
    }
    if (legacy) clearLegacy()
    const merged = asState(Object.assign(clone(DEF), mergeStates<Doc>(local, remote)))
    merged.active = carryActive(local, merged)
    // A pass of this app's rotation that the merge left complete (each copy finished a session of
    // it, or one copy's refill lost to the other's older queue) starts its next pass here, as the
    // finish that completed it would have (lib/rotation.ts).
    if (refillIfComplete(merged))
      merged.edited = { ...(merged.edited || {}), queue: Math.max(Date.now(), highestStamp(merged) + 1) }
    persist(merged, false)
    if (rev == null) dropSync()
    else writeSync(rev, ts, remote?._wid)
  }
  // The workout running on this device, carried from its copy into the one replacing it — in that
  // copy's unit: a merge or a pull can bring the other device's switch to lb along, and a session
  // left in kg would then log kg numbers under an lb label. A switch that only changed the label
  // (`unitSet.convert === false`) relabels the session as it relabels the history (inUnitOf).
  const carryActive = (
    from: Partial<State> | Doc | null | undefined,
    to: Partial<State> | Doc | null | undefined
  ): Workout | null => {
    const a = from?.active || null
    const fu = from?.unit || 'kg',
      tu = to?.unit || 'kg'
    return !a || fu === tu ? (a as Workout | null) : (inUnitOf({ unit: fu, active: a }, to).active as Workout | null)
  }
  // Take the server's copy as this device's own, timestamp and all (see persist).
  const adopt = (next: State, rev: number) => {
    persist(next, false, false)
    writeSync(rev, next._ts, next._wid)
    markOwed(false)
  }

  /* Per-record sync (root docs/WAVE3.md), on when the server says `records` in /api/config: the
     copy goes to the server as the records that changed (lib/record-sync.ts), and the server's
     changes come back as records, instead of the whole document both ways. What this device last
     agreed with the server about each record (`known`), the cursor of the last pull and a batch
     sent without an answer yet (`inflight`, sent again as it is, so the server answers it once)
     are kept in localStorage, for this account on this server. */
  let recs: Recs | null = null
  let lastEditAt = 0
  // An edit's time on the server's clock: this device's, corrected by the offset the last sync
  // answer measured, and kept so an edit made offline after a restart is corrected too (#92).
  let clockSkew = (() => {
    try {
      return Number(localStorage.getItem(CLOCK_KEY)) || 0
    } catch {
      return 0
    }
  })()
  const serverNow = () => Date.now() + clockSkew
  // One call of the sync (lib/sync-transport.ts), and the server's clock read off its answer.
  const timed = async <T extends { now?: unknown }>(call: () => Promise<T>): Promise<T> => {
    const sent = Date.now()
    const res = await call()
    const off = clockOffset(res?.now, sent, Date.now())
    if (off !== null) {
      clockSkew = off
      try {
        localStorage.setItem(CLOCK_KEY, String(off))
      } catch {
        /* kept for this run only */
      }
    }
    return res
  }
  // Read from storage every time: another tab of this browser syncs the same copy and moves it on.
  // Only while storage refuses the last save is the copy in memory the one that counts.
  let recsUnsaved = false
  const loadRecs = (): Recs => {
    const owner = get().user?.id || null,
      server = serverBase() || ''
    const mine = (r: Recs | null): r is Recs => !!r && r.owner === owner && r.server === server && !!r.known
    if (recsUnsaved && mine(recs)) return recs
    let saved: Recs | null = null
    try {
      saved = parseStored<Recs>(RECORDS_KEY)
    } catch {
      /* none */
    }
    const next: Recs = mine(saved) ? saved : { owner, server, cursor: 0, known: {}, inflight: null }
    // The same object while the account and server stay: a push or pull holding it sees what the
    // others it runs into (takeRecords, a count) read and write.
    if (recs && recs.owner === owner && recs.server === server) {
      const r = recs as unknown as Record<string, unknown>
      for (const k of Object.keys(r)) delete r[k]
      Object.assign(recs, next)
    } else recs = next
    return recs
  }
  // Never ahead of the saved copy: with the copy's last save refused (storage full), a restart
  // would load the older copy as agreeing with records it never took in, and push their deletion.
  // Without the marker a restart starts over as a first pull, the server's records winning.
  const saveRecs = () => {
    try {
      if (storeLag) {
        localStorage.removeItem(RECORDS_KEY)
        recsUnsaved = true
        return
      }
      localStorage.setItem(RECORDS_KEY, JSON.stringify(recs))
      recsUnsaved = false
    } catch {
      recsUnsaved = true /* kept in memory; the next save tries again */
    }
  }
  const newOpId = () =>
    globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
  const takeRecords = (out: { S: Doc; known: Known; changed: boolean }) => {
    recs!.known = out.known
    if (!out.changed) return
    const next = asState(Object.assign(clone(DEF), out.S))
    next.active = carryActive(get().S, next)
    // A pass of this app's rotation that the records coming in left complete (each device finished
    // a session of it) starts its next pass here, as the finish that completed it would have
    // (lib/rotation.ts), and that goes to the server like any change.
    const refill = refillIfComplete(next)
    if (refill) next.edited = { ...(next.edited || {}), queue: Math.max(Date.now(), highestStamp(next) + 1) }
    persist(next, refill, refill)
  }
  // A unit switch that converts, made on another device: this copy's numbers go over to the new
  // unit before the records are taken in, so what it logged in the old unit is not read under the
  // new label (55 kg shown as 55 lb). The records that converts differ from the server's and go up.
  const inPulledUnit = (S: State, got: SyncedRecord[]): State => {
    const last = (id: string) => {
      let x: SyncedRecord | null = null
      for (const r of got) if (r.kind === 'setting' && r.id === id && !r.deleted) x = r
      return x
    }
    const to = last('unit')?.data as 'kg' | 'lb' | undefined
    const set = last('unitSet')?.data as { convert?: boolean; at?: number } | undefined
    if (!to || to === (S.unit || 'kg') || !set?.convert || (set.at || 0) <= (S.unitSet?.at || 0)) return S
    return convertStateUnit(S, to)
  }
  // Records written on the server since the last pull, taken into this copy. False when the answer
  // came for an account or a server this device has left.
  const pullRecords = async (tok: Session) => {
    const r = loadRecs()
    // The first pull on this device for this account: the server's records win, and what only
    // this copy has goes up after.
    const adopt = !r.cursor && !Object.keys(r.known).length
    const got: SyncedRecord[] = []
    let since = r.cursor,
      res: PullAnswer
    do {
      res = await timed(() => pullPage(since))
      if (!isCurrent(tok)) return false
      got.push(...(res.records || []))
      since = res.cursor
    } while (res.more)
    lastCheck = Date.now()
    reached()
    if (got.length) {
      const base = inPulledUnit(get().S, got)
      const out = applyPulled(base, r.known, readableRecords(got), { adopt })
      takeRecords(base === get().S ? out : { ...out, changed: true })
    }
    r.cursor = since
    saveRecs()
    return true
  }
  // The server's whole profile, from every record it holds: { state (null when it has none),
  // rev (the cursor), known, take }. take() makes it what this device last agreed with the
  // server, so the next push sends exactly how this copy differs from it (deletions included).
  // null when the answer came for an account or a server this device has left.
  const serverDoc = async (tok: Session): Promise<ServerDoc | null> => {
    const got: SyncedRecord[] = []
    let since = 0,
      res: PullAnswer
    do {
      res = await timed(() => pullPage(since))
      if (!isCurrent(tok)) return null
      got.push(...(res.records || []))
      since = res.cursor
    } while (res.more)
    const { S, known } = fromRecords(readableRecords(got))
    const take = () => {
      const r = loadRecs()
      r.known = known
      r.cursor = since
      saveRecs()
    }
    return { state: S, rev: since, known, take }
  }
  const recordPush = async (tok: Session) => {
    const r = loadRecs()
    // A replace (a reset, a backup import, a sign-in that keeps this device's copy): what this
    // copy differs by is counted against the server's profile, so what it left out is deleted
    // there too. A backup import counts against the profile its check read (importConflict): a
    // record another device wrote since stays.
    const force = forceNext,
      asReplace = replaceRev
    forceNext = false
    replaceRev = null
    try {
      if (force) {
        const d = await serverDoc(tok)
        if (!d) return
        d.take()
        r.known = knownForReplace(r.known)
        saveRecs()
      } else if (asReplace?.known) {
        r.known = knownForReplace(asReplace.known)
        saveRecs()
      }
      if (!r.cursor && !Object.keys(r.known).length && !r.inflight && !(await pullRecords(tok))) return
      // Each pass settles what it sent, so this ends; the cap only stops a bug from looping.
      for (let pass = 0; pass < 200; pass++) {
        const batch = r.inflight || pendingChanges(get().S, r.known, lastEditAt || serverNow(), newOpId).slice(0, 500)
        if (!batch.length) break
        r.inflight = batch
        saveRecs()
        const res = await timed(() => pushBatch(batch))
        if (!isCurrent(tok)) return
        if (!Array.isArray(res?.results) || res.results.length !== batch.length)
          throw new Error('The server did not answer every change.')
        const kept = res.results.map(x => (x.status === 'kept' ? { ...x, record: readableRecords([x.record])[0]! } : x))
        takeRecords(applyResults(get().S, r.known, batch, kept))
        r.inflight = null
        saveRecs()
      }
      markOwed(false)
      toldTooLarge = false
      confirmed(get().S)
      if (offlineChanges) {
        offlineChanges = false
        import('./useUI.ts')
          .then(({ useUI }) => useUI.getState().toast(t('Back online and synced with the server.')))
          .catch(() => {})
      }
    } catch (e) {
      if (!isCurrent(tok)) return
      markOwed(true)
      if (isNetworkError(e)) offlineChanges = true
      failed(e, { pending: true })
      if ((e as Partial<ApiError>).status === 413 && !toldTooLarge) {
        toldTooLarge = true
        import('./useUI.ts')
          .then(({ useUI }) =>
            useUI
              .getState()
              .toast(
                t('Sync failed: the server refused the upload as too large. Your changes have not reached the server.')
              )
          )
          .catch(() => {})
      }
    }
  }
  const recordPull = async (tok: Session) => {
    if (!(await pullRecords(tok))) return
    if (countPending(get().S, loadRecs().known)) await get().pushState()
    else {
      markOwed(false)
      confirmed(get().S)
    }
  }

  const doPush = (tok: Session) => recordPush(tok)

  // A setting changed right before switching away/closing the tab must not get lost mid-debounce
  // (e.g. setting the reminder time then immediately backgrounding to test it). On mobile the
  // same applies to the file mirror — backgrounding is often the last thing before the OS
  // kills the app.
  const flush = () => {
    if (MOBILE && saveTm) void nativePersist(true)
    if (pushTm) {
      stopTimer(pushTm)
      pushTm = null
      void get().pushState()
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  window.addEventListener('pagehide', flush) // Safari kills the home-screen app without a visibilitychange at times
  // The phone app: Capacitor's own "going to the background" too, in case the WebView's
  // visibilitychange comes late or not at all before iOS suspends the page.
  document.addEventListener('pause', flush)

  // The owner check in setUser only runs in the tab that signs in. Another tab of the same
  // browser still holding the previous profile, or a guest's copy, would keep writing it over the
  // shared copy and push it under the new session's cookie, or join it into the new owner's copy
  // the moment that one is saved (QA 2026-10-06: a guest tab left open put its workout, routine
  // and default settings into the account after "Keep profile as is"). So any tab whose owner
  // changes under it drops what it holds, signed in or not, and takes the new owner's copy as it
  // is once that is saved (takeSaved); until then it writes nothing (refuseStale). Whoever signs in
  // there passes the same check. The owner key goes first on both a sign-in and a sign-out, so
  // this runs before the new owner's copy reaches this tab.
  window.addEventListener('storage', e => {
    if (e.key !== 'gym_owner') return
    const owner = readOwner()
    if (owner === seenOwner) return
    if (sandbox) get().leaveTourSandbox()
    stopTimer(pushTm)
    pushTm = null
    // A guest's workout running here went along with the sign-in in the other tab (it joined this
    // browser's saved copy first, setUser), and this tab shows it again once that tab is done
    // (followSignIn). Said, so a workout that leaves the screen mid-set is not taken for lost; only
    // where the workout is on screen (a tab on Stats never showed it), and it goes on right here.
    if (!seenOwner && owner && get().S.active && /^#\/workout(?:[/?]|$)/.test(location.hash || '')) {
      import('./useUI.ts')
        .then(({ useUI }) =>
          useUI.getState().toast(t('Signed in from another tab. Your workout came along, keep going here.'))
        )
        .catch(() => {})
    }
    const S = restartedState(get().S)
    meta.set(S, { base: null, owed: false })
    seenWid = readWid()
    seenOwner = owner
    handedOver = true
    const user = get().user
    set({ ...(user && user.id !== owner ? { user: null } : {}), S })
    // The copy in memory is no longer the one the requests in flight were made for.
    newSession()
    takeSaved()
  })
  // Another tab of this browser synced. Its saved copy joins this one's (syncFromSaved), and what
  // it agreed with the server is read from storage at each push and pull (loadRecs), so a tab
  // signed in has nothing to do here; one that is not may now follow the other's sign-in.
  window.addEventListener('storage', e => {
    if (e.key !== RECORDS_KEY || !e.newValue) return
    if (!get().user) followSignIn()
  })

  // Another tab saved: its copy joins this one's at once, so this tab shows it and never writes
  // over it. When the saved copy holds everything this tab has, this tab takes it as it is, with
  // where it stands with the server (its marker and dirty flag); otherwise the join is saved and
  // pushed like any change.
  // A tab the owner changed under takes the new owner's saved copy as it is, with where it stands
  // with the server: it has no changes of its own to join, only the previous owner's copy, or a
  // guest's, which must not go into it.
  const takeSaved = () => {
    if (!handedOver) return false
    // Only a copy known to be written under the new owner: one saved before the owner was
    // recorded beside it is most likely the guest's copy the sign-in is still asking about.
    if (readOwner() !== seenOwner || readWidOwner() !== (seenOwner || '')) return false
    const theirs = readSaved()
    if (!theirs) return false
    const S = sanitizeAccent(theirs)
    seenWid = readWid()
    handedOver = false
    meta.set(S, { base: readStoredSync(), owed: storedOwed() })
    registerCustom(S.customEx)
    registerExerciseAliases(S.exAliases, S.exShownName)
    set({ S })
    followSignIn()
    return true
  }
  // A tab signed out, or a guest's, whose browser another tab signed in: once that sign-in is
  // settled (its question answered, its copy saved under the account and in step with a revision),
  // this tab is signed in too, as a tab opened now would be. The session cookie is the browser's.
  // A guest's workout carried into the account shows here again.
  const followSignIn = () => {
    if (get()?.user || handedOver) return false
    const owner = readOwner()
    if (!owner || owner !== seenOwner || readWidOwner() !== owner || readWid() !== seenWid) return false
    let u = null
    try {
      u = readStored(userShape, 'gym_user')
    } catch {
      return false
    }
    if (!u || u.id !== owner) return false
    const m = readAdopt()
    if (m && m.uid === owner) return false
    // In step with the server: the account's records were pulled or pushed at least once.
    let rec = null
    try {
      rec = parseStored<Recs>(RECORDS_KEY)
    } catch {
      return false
    }
    if (!rec || rec.owner !== owner || (!rec.cursor && !Object.keys(rec.known || {}).length)) return false
    set({ user: u })
    newSession()
    setSync({ held: false })
    return true
  }
  // The answered sign-in's copy saved under its account once, whatever the answer did: an answer
  // that changed nothing here ("Add them" with nothing to add, a profile with no copy yet) wrote
  // no save, and another tab waited on one (takeSaved).
  const claimSaved = () => {
    const u = get().user
    if (u && readOwner() === u.id && readWidOwner() !== u.id) persist(get().S, false, false)
  }
  const syncFromSaved = () => {
    if (sandbox) return
    if (handedOver) {
      takeSaved()
      return
    }
    const wid = readWid()
    if (wid === seenWid || !savedIsMine()) return
    const theirs = readSaved()
    if (!theirs) return
    const mine = get().S
    const merged = joinTabs(mine, theirs, false)
    seenWid = wid
    if (sameCopy(merged, mine)) return
    if (sameCopy(merged, theirs)) {
      merged._ts = Math.max(Number(theirs._ts) || 0, Number(mine._ts) || 0)
      meta.set(merged, { base: readStoredSync(), owed: storedOwed() })
      registerCustom(merged.customEx)
      registerExerciseAliases(merged.exAliases, merged.exShownName)
      set({ S: merged })
      return
    }
    persist(merged, true)
  }
  window.addEventListener('storage', e => {
    if (e.key !== WID_KEY || !e.newValue || e.newValue === seenWid) return
    syncFromSaved()
  })

  // Before a sign-out decides anything: the pull on its way has landed, and every push asked
  // for — including one queued behind the push in flight — has run. Then the photos and videos
  // still waiting get one more try (lib/media-owed.ts, at most a minute): they are owed exactly
  // like a change is.
  const settle = async () => {
    syncFromSaved() // what another tab of this browser saved and has not sent counts too
    if (pulling) await pulling
    await get().pushState() // never throws — an owed copy stays owed when it does not land
    while (pushing) await pushing
    await settleMedia(get().S)
  }

  // Forget where this device stood with the server — a different account, a sign-out. The copy
  // that replaces it descends from no revision and owes nothing.
  const forgetSync = () => {
    meta.set(get().S, { base: null, owed: false })
    offlineChanges = false // a push the previous account owed is not this one's to announce
    try {
      for (const k of [SYNC_KEY, DIRTY_KEY, SYNCED_AT_KEY, SYNCED_FP_KEY, RECORDS_KEY]) localStorage.removeItem(k)
    } catch {
      /* nothing to keep */
    }
    fpOf = null
    recs = null
  }

  // Everything a sign-out leaves behind on this device, whichever way it was triggered. The owner
  // goes before the wiped copy is written: another tab must learn that the copy is nobody's before
  // it sees the new copy, or it joins its own copy of the account into it (QA 2026-10-06).
  const clearLocalSession = () => {
    const hadMedia = keptHashes(get().S).size > 0
    get().setUser(null)
    localStorage.removeItem('gym_guest')
    forgetSync()
    releaseAdopt() // the copy it was about is gone
    localStorage.removeItem(KEY)
    localStorage.removeItem('gym_owner_name')
    localStorage.removeItem('gym_owner')
    seenOwner = null // a guest's tab now: it joins what other signed-out tabs save (as setUser)
    handedOver = false
    // Signed out, this device is nobody's: the sign-in screen is in the instance's language.
    persist(freshState(), false)
    setSync({ offline: false, auth: false, lastError: null, pending: false, lastSynced: 0 })
    // On a phone the file is wiped with it, now rather than after the usual wait: a start in
    // between would open in local mode on the signed-out account's data, since that boot takes
    // the file whenever storage holds nothing.
    const wiped = MOBILE ? nativePersist(true) : null
    // The account's photos and videos go with its copy (a shared device keeps nothing of it),
    // except the ones a stash still refers to — whatever was pending is in a stash by now
    // (signOut refuses otherwise) and comes back with it. A file picked from here on is kept.
    // After the state file, which is the one write a sign-out must not be kept waiting for. Also
    // when the copy refers to no media any more: a photo removed in the last hour, or one whose
    // exercise was deleted, is still in the store until the local clean-up's grace has passed,
    // and on a shared device it must not outlast the sign-out. The app's sync opens the store at
    // start (lib/media-sync.ts), so there this always runs; only a store nothing has opened is
    // left alone, since nothing can have been put into it.
    if (hadMedia || mediaStoreInUse()) {
      const since = Date.now()
      Promise.resolve(wiped)
        .then(() => readStashes())
        .then(all =>
          mediaStore.retainOnly(new Set(Object.values(all).flatMap(e => [...keptHashes(e?.state)])), {
            keepPutAfter: since
          })
        )
        .catch(() => {})
    }
    return wiped
  }

  /* The changes a forced sign-out or disconnect keeps, so that no change is ever lost silently.
     Keyed by server and account — '' for the server of a phone whose pairing was lost with its
     address — in localStorage and, on a phone, in a file beside the state mirror, since the
     sign-out wipes the rest. */
  const stashKey = (server: string | null | undefined, uid: string) => (server || '') + '|' + uid
  const storedStashes = (): Stashes => {
    let raw: string | null = null
    try {
      raw = localStorage.getItem(STASH_KEY)
      const all = JSON.parse(raw ?? 'null') as unknown
      return all && typeof all === 'object' ? wholeStashes(all as Stashes) : {}
    } catch {
      // Not JSON: the next write would take its place, so it is kept as text first.
      if (raw && setAsideText(raw, ownerNow(), STASH_KEY)) tellSetAside(1)
      return {}
    }
  }
  // A kept copy without an account or a profile in it cannot be given back to anyone.
  const wholeStashes = (all: Stashes): Stashes => {
    const bad = Object.entries(all).filter(([, e]) => !z.safeParse(stashShape, e).success)
    if (!bad.length) return all
    const lost = bad.map(([key, data]) => ({ key: 'kept:' + key, data, why: 'value: object', lost: true, gone: true }))
    tellSetAside(setAside(lost, 'kept', ownerNow()))
    const keys = new Set(bad.map(([key]) => key))
    return Object.fromEntries(Object.entries(all).filter(([key]) => !keys.has(key)))
  }
  const readStashes = async (): Promise<Stashes> => {
    let all = storedStashes()
    if (MOBILE) {
      const f = await readJsonFile(STASH_FILE)
      if (f && typeof f === 'object') all = { ...all, ...wholeStashes(f as Stashes) }
    }
    return all
  }
  // True when at least one durable copy of the stashes was written.
  const writeStashes = async (all: Stashes) => {
    const empty = !Object.keys(all).length
    let ok = false
    try {
      if (empty) localStorage.removeItem(STASH_KEY)
      else localStorage.setItem(STASH_KEY, JSON.stringify(all))
      ok = true
    } catch {
      /* full */
    }
    if (MOBILE) {
      await writeJsonFile(STASH_FILE, all)
      const back = await readJsonFile(STASH_FILE)
      ok = ok || (!!back && Object.keys(back).length === Object.keys(all).length)
    }
    set({ keptRev: get().keptRev + 1 })
    return ok || empty
  }
  // A different account signing in on a copy whose session ended without a sign-out (it expired,
  // was revoked, the server no longer knows the account) — or on a live one that still owes it or
  // runs a workout: the copy goes, as it always has — it
  // must not be pushed into the new account — but it is kept aside first, the way a forced
  // sign-out keeps what it owed, for when that account comes back. Not only what it owed: a copy
  // in step with a server that has since lost the account (rebuilt, the account deleted, the data
  // directory gone) is the last one there is, and a workout running here never reached any server.
  // A proper sign-out clears the owner first, so a shared device keeps nothing after one. Written
  // to localStorage right here, since setUser wipes the copy straight after; on a phone the file
  // follows, and pairing waits for it (`keeping`) before it goes on. Kept changes can be saved as a
  // backup file from Settings (keptState), to import into another profile.
  const keepForPrevious = (uid: string, wasHeld = false) => {
    syncFromSaved()
    const S = get().S
    if (!hasData(S) && !S.active && !pendingRefCount(S)) return
    // Still signed in (an account switch on a live session): its server has the copy, so only
    // what it owes and a running workout are kept, as before.
    // A copy still held for that account's sign-in question (an adoption another sign-in cut
    // short) is kept too, marked like stashOwed marks one, to be asked about again.
    const live = get().user?.id === uid
    const held = live && wasHeld && hasData(S)
    if (live && !held && !(owesOwn() && hasData(S)) && !pendingRefCount(S) && !S.active) return
    const server = serverBase()
    const key = stashKey(server, uid)
    const all = storedStashes()
    const prev = all[key]?.state
    const state = prev ? mergeStates(S, prev) : clone(S)
    state.active = carryActive(S, state) || carryActive(prev, state) || null
    // The name comes from beside the owner when the account is no longer signed in here (its
    // session ended), so the screens say whose changes these are rather than an id.
    let name = get().user?.id === uid ? get().user!.name || '' : ''
    if (!name) {
      try {
        name = localStorage.getItem('gym_owner_name') || ''
      } catch {
        /* the id then */
      }
    }
    const entry: Stash = {
      server: server || null,
      uid,
      name,
      at: Date.now(),
      state,
      ...(held || all[key]?.adopt ? { adopt: true } : {})
    }
    all[key] = entry
    // A second full copy beside the first may not fit (a profile near the size limit): the copy
    // in storage is wiped next anyway, so it makes the room.
    const v = JSON.stringify(all)
    try {
      localStorage.setItem(STASH_KEY, v)
    } catch {
      try {
        localStorage.removeItem(KEY)
        localStorage.setItem(STASH_KEY, v)
      } catch {
        /* still full — the file may still take it */
      }
    }
    set({ keptRev: get().keptRev + 1 })
    if (MOBILE)
      keeping = readStashes()
        .then(f => writeStashes({ ...f, [key]: entry }))
        .then(
          () => {},
          () => {}
        )
  }
  // What a sign-out or disconnect answers when something is owed: how many changes, and how many
  // photos or videos, when there are any.
  const owedResult = (left: Unsynced, extra: Partial<LeaveResult> = {}): LeaveResult => ({
    owed: true,
    count: left.count,
    ...(left.media ? { media: left.media } : {}),
    ...extra
  })
  const stashOwed = async () => {
    const user = get().user
    if (!user) return true
    const all = await readStashes()
    const server = serverBase()
    const key = stashKey(server, user.id)
    const prev = all[key]?.state
    const state = prev ? mergeStates(get().S, prev) : clone(get().S)
    // Each running workout in the kept copy's unit (carryActive), never a kg session under lb.
    state.active = carryActive(get().S, state) || carryActive(prev, state) || null
    // Kept while a sign-in's question was open: a copy that was never this account's, added back
    // like an answered "Add them" (applyStash), the account's settings and history first.
    const adopt = adoptHold || !!all[key]?.adopt
    all[key] = {
      server: server || null,
      uid: user.id,
      name: user.name || '',
      at: Date.now(),
      state,
      ...(adopt ? { adopt: true } : {})
    }
    return writeStashes(all)
  }
  // A workout running here is never on the server (a push leaves `active` out), so a sign-out
  // with nothing owed used to wipe it. It is kept aside the way owed changes are, on its own:
  // the rest of the copy is the server's already, and a shared device keeps no more of the
  // account than it has to. It comes back on the next sign-in here as this account (applyStash).
  const stashActive = async () => {
    const user = get().user
    const a = get().S.active
    if (!user || !a) return true
    const all = await readStashes()
    const server = serverBase()
    const key = stashKey(server, user.id)
    const prev = all[key]?.state
    const state = prev ? clone(prev) : asState(Object.assign(clone(DEF), { _ts: 0, unit: get().S.unit || 'kg' }))
    state.active = clone(carryActive(get().S, state))
    all[key] = { server: server || null, uid: user.id, name: user.name || '', at: Date.now(), state }
    return writeStashes(all)
  }
  // A sign-out ends the rest and the hold running on this device: the countdown must not go on
  // over the sign-in screen, or ring for an account that has left. Before the logout request,
  // while the session can still call the server push off. A hold hands back what it held first.
  const stopTimers = async () => {
    try {
      const ui = (await import('./useUI.ts')).useUI.getState()
      ui.abandonWork?.()
      ui.stopRest?.()
    } catch {
      /* no timers to stop */
    }
  }
  // A signed-out browser must stop getting the account's reminders and rest alerts. Web only (the
  // phones have no service worker), skipped where notifications were never allowed, and a failure
  // never holds up the sign-out (a row whose browser side did go is pruned on the server's next send).
  const DROP_PUSH_WAIT_MS = 1500
  const dropPush = async () => {
    if (MOBILE || !pushSupported() || Notification.permission !== 'granted') return
    // At most a moment's wait (review 1.4.6): offline, the service worker and the request could
    // hold the sign-out for 8 s and the button looked dead. What has not finished by then goes on
    // by itself; the server also drops a subscription it can no longer deliver to.
    await Promise.race([disablePush().catch(() => {}), new Promise(r => setTimeout(r, DROP_PUSH_WAIT_MS))])
  }

  // Back on the server and account a forced sign-out or disconnect left: the kept changes are
  // merged in like a conflict (lib/sync-merge.ts), marked owed and pushed, and the stash goes.
  // If the push does not land, the copy itself owes them from here and nothing wipes it.
  const applyStash = async () => {
    const user = get().user
    if (!user) return
    const tok = currentSession()
    const all = await readStashes()
    if (!isCurrent(tok)) return
    const exact = stashKey(serverBase(), user.id)
    const keys = Object.keys(all).filter(k => k === exact || (all[k]?.uid === user.id && !all[k]?.server))
    if (!keys.length) return
    const S = get().S
    let merged = S
    // Every key read from `all` above.
    const kept = keys.map(k => ({ state: readable(all[k]!.state, 'kept'), adopt: all[k]!.adopt }))
    for (const k of kept)
      merged = k.adopt ? mergeStates(merged, k.state, { prefer: 'a' }) : mergeStates(merged, k.state)
    merged = asState(Object.assign(clone(DEF), merged))
    // A kept running workout comes back in the unit of the copy it joins: the account may have
    // switched to lb (converting every weight) since it was kept in kg.
    merged.active = S.active || kept.map(k => carryActive(k.state, merged)).find(Boolean) || null
    persist(merged, false)
    markOwed(true)
    if (MOBILE) await nativePersist(true) // the durable copy holds it before the stash goes
    await get().pushState()
    // Another account since: the stash stays as it is (that switch kept this copy aside again).
    // Read once more, so a stash written meanwhile is not written over with the older read.
    if (!isCurrent(tok)) return
    const now = await readStashes()
    if (!isCurrent(tok)) return
    for (const k of keys) delete now[k]
    await writeStashes(now)
  }

  // "Keep profile as is": what this device held before the sign-in leaves the screen, but not the
  // device. It is kept aside like a kept change (its own key, never added back on its own) and can
  // be saved as a backup file from Settings, in case the answer was the wrong one.
  const keepAside = async (S: State, name: string, keepUid?: string) => {
    if (!hasData(S)) return
    const state = clone(S)
    const all = await readStashes()
    const uid = keepUid || 'device-' + Date.now().toString(36)
    all[stashKey(serverBase(), uid)] = { server: serverBase() || null, uid, name, at: Date.now(), state }
    await writeStashes(all)
    set({ keptRev: get().keptRev + 1 })
  }
  const keepDeviceCopy = () => keepAside(get().S, t('This device, before signing in'))

  // adoptProfile's work (see there). Every way out answers the question — releaseAdopt — before
  // the decision is written and pushed; only a server that could not be reached leaves it owed.
  // An adoption another sign-in (or a sign-out, a new pairing) overtook: it answers nothing and
  // leaves the hold, the mark and the copy to the session that follows (GHSA-656w-p99j-x8hf).
  const STALE = Object.freeze({ adopted: false, added: false, stale: true })
  const runAdopt = async (
    ask: AskDeviceData | null | undefined,
    { alwaysAsk = false }: { alwaysAsk?: boolean } = {},
    tok: Session = currentSession()
  ): Promise<AdoptResult> => {
    const gone = () => !isCurrent(tok)
    if (pulling) await pulling
    if (gone()) return STALE
    // An adoption resumed after a restart is the sign-in's own: whether this copy already belonged
    // to the account was decided then — boot's sign-in sees the owner that sign-in wrote.
    const owedMark = adoptOwed()
    const sameAccount = owedMark ? !!owedMark.rejoined : rejoined
    if (owedMark?.alwaysAsk) alwaysAsk = true
    // This copy already belongs to the account and has synced with this server before: a browser
    // signed in again after its session ended, a phone paired again after its token was refused.
    // What it changed since goes up and what the server has that it lacks comes down, record by
    // record, as on any pull: there is nothing to ask about, and an entry deleted elsewhere
    // meanwhile stays deleted.
    const known = loadRecs()
    if (sameAccount && (known.cursor || Object.keys(known.known).length)) {
      const had = countPending(get().S, known.known) > 0
      releaseAdopt()
      try {
        await recordPull(tok)
      } catch (e) {
        if (gone()) return STALE
        failed(e)
        throw e
      }
      if (gone()) return STALE
      await applyStash()
      return { adopted: true, added: false, merged: had }
    }
    let res
    try {
      res = await serverDoc(tok)
    } catch (e) {
      if (gone()) return STALE
      failed(e)
      // Nothing decided: with a sign-in that marked it, sync stays held and the next check asks
      // again (checkRev); a bare call has nothing to hold for.
      if (!owedMark) releaseAdopt()
      throw e // the caller's toast: sign-in needed the server anyway
    }
    if (gone() || !res) return STALE
    let { state, rev } = res
    res.take()
    reached()
    let asked = false
    const askAbout = async (extras: LocalExtras) => {
      if (
        !(extras.workouts || extras.bodyweight || extras.customEx || extras.routines || extras.setup) ||
        typeof ask !== 'function'
      )
        return false
      asked = true
      return !!(await ask(extras))
    }
    // The question can stay open for minutes: what is applied is the server's copy once it
    // closes. Unreachable by then, the copy read before it stands — its revision is older than
    // the server's, so the next pull still brings in what changed.
    const reread = async () => {
      if (!asked) return
      try {
        const r = await serverDoc(tok)
        if (r && r.state) {
          ;({ state, rev } = r)
          r.take()
        }
      } catch {
        /* the first read */
      }
    }
    // A setting the server holds and this app could not read has its default here, which is not to
    // go over it.
    const besideUnread = () => {
      const r = loadRecs()
      r.known = knownBesideUnread(get().S, r.known)
      saveRecs()
    }
    const takeServer = () => {
      const copy = asState(sanitizeAccent(Object.assign(clone(DEF), state)))
      copy.active = carryActive(get().S, copy)
      if (rev != null) adopt(copy, rev)
      else {
        dropSync()
        persist(copy, false, false)
        markOwed(false)
      }
      besideUnread()
      confirmed(get().S)
    }
    const S0 = get().S
    if (!state) {
      const push = hasData(S0) && (!alwaysAsk || sameAccount || (await askAbout(localExtras(S0, null))))
      if (gone()) return STALE
      releaseAdopt()
      if (hasData(get().S) && !push) {
        if (asked) await keepDeviceCopy()
        if (gone()) return STALE
        takeServer()
        await applyStash()
        return { adopted: true, added: false }
      }
      markOwed(false)
      if (push) {
        if (rev != null) writeSync(rev, 0)
        forceNext = true
        await get().pushState()
      } else {
        if (rev != null) writeSync(rev, 0)
        confirmed(get().S)
      }
      if (gone()) return STALE
      await applyStash()
      return { adopted: false, added: false }
    }
    if (sameAccount) {
      // This copy already belongs to the account: a phone paired again after its token was
      // refused, a browser signed in again after its session ended. It may hold days the server
      // never saw — new workouts, but also edits to routines and settings, which the question
      // below never covered. Merged like a conflict between two devices (the union of entries,
      // the later edit of each routine, the newer copy's settings) and pushed against the
      // server's revision. Only a copy with nothing of its own since its base takes the
      // server's as it is, so an entry deleted elsewhere meanwhile stays deleted.
      releaseAdopt()
      const S = get().S
      const { base, owed } = metaOf()
      if (!hasData(S) || (!owed && base && !localChanged())) {
        takeServer()
        await applyStash()
        return { adopted: true, added: false, merged: false }
      }
      mergeInto(S, state, rev)
      besideUnread()
      await get().pushState()
      if (gone()) return STALE
      await applyStash()
      return { adopted: true, added: false, merged: true }
    }
    // The question is about what this copy held when the sign-in began (the marker's `pre`). What
    // was logged since — while an adoption that could not reach the server kept sync held — is
    // this account's own already: never offered as "logged while signed out", never dropped by
    // "Keep profile as is", but merged like any change of the account's.
    const pre = owedMark?.pre
    const keep = await askAbout(localExtras(pre ? splitByPre(S0, pre).before : S0, state))
    if (gone()) return STALE
    await reread()
    if (gone()) return STALE
    releaseAdopt()
    if (keep) {
      const S = get().S
      const merged = asState(Object.assign(clone(DEF), mergeStates<Doc>(state, S, { prefer: 'a' })))
      merged.active = carryActive(S, merged)
      // The account's plan wins; a day it has nothing planned for takes the device's.
      for (const f of ['week', 'dayPlan']) {
        const mine = S[f] && typeof S[f] === 'object' ? S[f] : {}
        merged[f] = { ...mine, ...(merged[f] || {}) }
      }
      persist(merged, false)
      if (rev != null) writeSync(rev, 0, state?._wid)
      else dropSync()
      besideUnread()
      await get().pushState()
      if (gone()) return STALE
      await applyStash()
      return { adopted: true, added: true }
    }
    const later = pre ? splitByPre(get().S, pre).later : null
    if (asked) await keepDeviceCopy()
    if (gone()) return STALE
    takeServer()
    if (later) {
      const S = get().S
      const merged = asState(Object.assign(clone(DEF), mergeStates(S, later, { prefer: 'a' })))
      merged.active = S.active || null
      persist(merged, false)
      if (rev != null) writeSync(rev, 0, state?._wid)
      else dropSync()
      besideUnread()
      await get().pushState()
      if (gone()) return STALE
    }
    await applyStash()
    return { adopted: true, added: false }
  }
  // A copy's workouts, weigh-ins and custom exercises split by the names a sign-in recorded when it
  // began (`pre`, see setUser): `before` holds what was there then, `later` — null when nothing
  // is — what was logged since, with the custom exercises its workouts use, in this copy's unit.
  const ADOPT_FIELDS = ['workouts', 'bodyweight', 'customEx'] as const
  type Lists = Record<(typeof ADOPT_FIELDS)[number], Doc[]>
  const splitByPre = (S: State, pre: Partial<Record<string, string[]>>): { before: State; later: State | null } => {
    const before = { ...S } as unknown as Record<string, unknown> & Lists
    const later = { _ts: S._ts, unit: S.unit, ...(S.unitSet ? { unitSet: S.unitSet } : {}) } as unknown as Record<
      string,
      unknown
    > &
      Lists
    let any = false
    for (const f of ADOPT_FIELDS) {
      const had = new Set(Array.isArray(pre?.[f]) ? pre[f] : [])
      const xs = Array.isArray(S[f]) ? (S[f] as (Doc | null)[]).filter(x => x != null) : []
      before[f] = xs.filter(x => had.has(entryKey(f, x)))
      later[f] = xs.filter(x => !had.has(entryKey(f, x)))
      if (later[f].length) any = true
    }
    if (!any) return { before: asState(before), later: null }
    const used = new Set(
      later.workouts.flatMap(w =>
        (Array.isArray(w?.entries) ? (w.entries as ({ id?: unknown } | null)[]) : []).map(e => e?.id)
      )
    )
    later.customEx = [...later.customEx, ...before.customEx.filter(c => used.has(c.id))]
    return { before: asState(before), later: asState(later) }
  }
  const preOf = (S: State) => {
    const ids = resetIdsOf(S)
    return Object.fromEntries(ADOPT_FIELDS.map(f => [f, ids[f] || []]))
  }

  // The file mirror is the durable copy: WebView storage can be evicted while the files
  // directory survives. A mirror newer than what localStorage holds is a change this phone made
  // and may not have sent — it is taken, and owed. Only the paired account's own, though, and
  // only the copy the owner file says was written (saveMirror): one another account left there,
  // or one the file never finished replacing, is not this account's latest — taken, it used to
  // be pushed into whichever account was paired now. And it goes without the revision storage
  // quotes, so the pull merges it with the server's copy (its first-sync path): the file can
  // still hold a copy the server has since moved past, and a merge brings back at most what was
  // deleted meanwhile, where a push with a matching baseRev dropped the other side's work.
  // The paired account's, also when the owner's name went along with the WebView's storage.
  const unreadFile = (owner: string) => (text: string) => {
    if (setAsideText(text, owner)) tellSetAside(1)
  }
  const restoreFromMirror = async (remote: Pairing | null | undefined) => {
    const paired = (remote?.user as User | null | undefined)?.id
    const saved = (await nativeLoad(unreadFile(paired || ownerNow()))) as Partial<State> | null
    if (!saved || (saved._ts || 0) <= (get().S._ts || 0)) return
    const of = (await readJsonFile(MIRROR_OWNER_FILE)) as { owner?: string | null; ts?: number } | null
    const who = (remote?.user as User | null | undefined)?.id || null
    let owner: string | null = null
    try {
      owner = localStorage.getItem('gym_owner')
    } catch {
      /* evicted along with the copy */
    }
    if (!who || of?.owner !== who || (owner && owner !== who) || of.ts !== (saved._ts || 0)) return
    try {
      if (!owner) localStorage.setItem('gym_owner', who)
    } catch {
      /* setUser writes it again */
    }
    seenOwner = readOwner()
    persist(asState(sanitizeAccent(Object.assign(clone(DEF), readable(saved, 'file')))), false, false)
    dropSync()
    markOwed(true)
  }

  const S0 = loadState()
  S0.customEx = healCustomEx(S0.customEx)
  registerCustom(S0.customEx)
  registerExerciseAliases(S0.exAliases, S0.exShownName)
  // Which photos and videos are still waiting for the server, known before the first sign-out
  // check has to ask (lib/media-owed.ts). A copy without any leaves the media store unopened.
  if (keptHashes(S0).size) loadPending()
  meta.set(S0, { base: readStoredSync(), owed: storedOwed() })
  const user0 = (() => {
    try {
      return readStored(userShape, 'gym_user')
    } catch {
      return null
    }
  })()
  adoptHold = !!user0 && readAdopt()?.uid === user0.id
  syncSession = { uid: user0?.id ?? null, server: serverBase() }
  const sync0: Omit<Sync, 'status'> & { status?: SyncStatus } = {
    offline: false,
    pending: storedOwed(),
    auth: false,
    lastError: null,
    lastSynced: (() => {
      try {
        return Number(localStorage.getItem(SYNCED_AT_KEY)) || 0
      } catch {
        return 0
      }
    })(),
    server: serverBase(),
    held: adoptHold
  }
  sync0.status = statusOf(sync0, user0)

  return {
    S: S0,
    user: user0,
    ready: false,
    // The connection as the screens show it — see statusOf above for every field.
    sync: sync0 as Sync,
    needsMobileOnboarding: false, // mobile build only: true while the phone is not paired (the connect screen)
    onboardingAgain: false, // that screen after Disconnect: no first-start permission steps after it
    // Mobile build only: the first-start permission steps (views/PermissionSteps.tsx) are due.
    // Set when that first launch's choice is made; never persisted, the steps keep their own
    // once-per-device record (lib/onboarding-perms.ts).
    permSteps: false,
    finishPermSteps() {
      set({ permSteps: false })
    },
    // The tour's practice workout (see `sandbox` above). `mut` prepares the stand-in copy; what
    // the screens then change in it lasts until leaveTourSandbox, and not a moment longer.
    tourSandbox: false,
    enterTourSandbox(mut) {
      if (sandbox) return
      // A change still waiting in the debounce goes once the tour hands the real copy back.
      sandbox = { real: get().S, owesPush: !!pushTm }
      stopTimer(pushTm)
      pushTm = null
      const S = clone(sandbox.real)
      mut?.(S)
      set({ S, tourSandbox: true })
    },
    leaveTourSandbox() {
      if (!sandbox) return
      const { real, owesPush } = sandbox
      sandbox = null
      set({ S: real, tourSandbox: false })
      registerCustom(real.customEx)
      // What waited meanwhile: another tab's save, the server's news, a push owed from before.
      syncFromSaved()
      if (owesPush && get().user && get().ready) {
        stopTimer(pushTm)
        pushTm = setTimeout(() => void get().pushState(), 1500)
      }
      void checkRev(true)
    },

    // Mutate a draft of S via producer fn, then persist + schedule sync. Every routine the change
    // touched carries the time of it, for a conflict to keep the version edited last.
    // The copy as it is now, on disk: the file mirror on a phone (written at once, not after the
    // usual wait), localStorage everywhere (persist writes it on every change). What hands a change
    // over from somewhere that keeps its own copy until told (the watch's and the Live Activity's
    // queues) waits for this before it lets go of it.
    saveNow() {
      return MOBILE ? (nativePersist(true) ?? Promise.resolve()) : Promise.resolve()
    },
    update(mut, push = true) {
      const prev = get().S
      // Under test, every change proves it left the previous state as it was: the draft shares
      // whatever the producer did not touch, so a write into one of those would change history.
      const prevJson = import.meta.env?.MODE === 'test' ? JSON.stringify(prev) : null
      const draft = draftOf(prev)
      mut(draft.S)
      const S = draft.done()
      // The stamps below write the change's records into these two maps in place (stampDeletions,
      // stampEdits); a draft that never touched them still shares them with the previous state.
      for (const k of ['deleted', 'edited'])
        if (S[k] && typeof S[k] === 'object' && S[k] === prev[k]) S[k] = clone(S[k])
      // Equipment per gym (#808): the active gym's plates, dumbbells, bars and stacks are kept in
      // step with its profile, whichever side this change (or a sync before it) touched.
      syncGymInventory(S, prev)
      // What the change removed, and which routines, workouts, settings and plan days it touched,
      // each with one time that comes after every stamp the copy already carries: a conflict then
      // keeps a removal and the edit made last, even from a device whose clock runs behind
      // (lib/sync-merge.ts stampChange).
      S._ts = stampChange(prev, S, Date.now())
      if (prevJson !== null && JSON.stringify(prev) !== prevJson)
        throw new Error('update(): the previous state was changed in place')
      persist(S, push)
      // A photo or video added to a workout is a change worth the day's backup too: the one
      // finishing wrote went before the finish screen's pictures (autoBackupNow). Not a removal,
      // nor a workout deleted: the day's copy then still holds what was taken off, as a backup should.
      if (MOBILE && S.autoBackup && gainedWorkoutMedia(prev, S)) {
        stopTimer(backupTm)
        backupTm = setTimeout(() => {
          backupTm = null
          get().autoBackupNow()
        }, AUTO_BACKUP_SOON_MS)
      }
    },
    // An edit of a saved workout (lib/session-edit.ts) is saved or dropped like any other change:
    // the store's own sync takes it to the server, and a conflict on the way is settled by
    // mergeStates like one between two devices. A save that cannot happen throws before anything
    // is written, and the editor stays open with the edits.
    saveHistoryEdit() {
      let saved = null
      get().update(S => {
        saved = saveWorkoutEdit(S)
      })
      return saved
    },
    discardHistoryEdit() {
      get().update(S => {
        S.active = null
      })
    },
    // An edit that took out every set deletes the workout rather than saving it empty.
    deleteHistoryEdit() {
      let removed = false
      get().update(S => {
        removed = deleteEditedWorkout(S)
      })
      return removed
    },
    // Settings → unit. `convert` walks every stored weight into the new unit (lib/units.ts); off,
    // only the label changes. Either way the choice is stamped (`unitSet`), so a merge with a
    // copy still in the old unit brings that copy over rather than mixing the two (lib/sync-merge.ts),
    // and a conversion goes to the server at once, as an ordinary conditional push: another device
    // still logging in the old unit meets it on its very next push, and a copy it pushed first is
    // converted before it is merged in.
    setUnit(to, { convert = true } = {}) {
      const S0 = get().S
      if ((S0.unit || 'kg') === to) return null
      const S = clone(convert ? convertStateUnit(S0, to) : { ...S0, unit: to })
      S.unitSet = { at: Math.max(Date.now(), highestStamp(S0) + 1), convert }
      persist(S, true)
      return convert && get().ready ? get().pushState() : null
    },
    // Settings → Reset everything: a new profile (restartedState), stamped with when (`resetAt`).
    // Pushed as a replace, and the stamp is what makes it hold: a device that has not seen the
    // reset and still pushes a change of its own gets the 409, and its merge keeps only what that
    // device made after the reset instead of bringing the whole profile back (lib/sync-merge.ts).
    //
    // With it goes `resetIds`, the names of every entry the reset wiped: this copy's, the earlier
    // resets' (a copy older than those too is still judged right), and the server's once it
    // answers — it may hold entries this device never pulled. A device that has not seen the
    // reset loses exactly those, and keeps whatever else it holds, whatever its dates say.
    // Resolves once the server's names are in (or could not be had).
    resetEverything() {
      const cur = get().S
      const S = restartedState(cur)
      S.resetAt = Math.max(Date.now(), highestStamp(cur) + 1)
      S.resetIds = mergeResetIds(cur.resetIds, resetIdsOf(cur))
      get().replaceState(S, !!get().user)
      if (!get().user) return Promise.resolve()
      const tok = currentSession()
      return serverDoc(tok)
        .then(res => {
          if (!res || !isCurrent(tok)) return
          const now = get().S
          if (!res?.state || now.resetAt !== S.resetAt) return
          const ids = mergeResetIds(
            now.resetIds,
            mergeResetIds(res.state.resetIds as Record<string, unknown> | undefined, resetIdsOf(res.state))
          )
          if (JSON.stringify(ids) === JSON.stringify(now.resetIds)) return
          persist(Object.assign(clone(now), { resetIds: ids }), true)
        })
        .catch(() => {})
    },
    // Before a backup replaces this copy (Settings → Import): the workouts the server holds that the
    // backup does not — logged since it was made, or on another device meanwhile. The import is a
    // deliberate replace and deletes them from the profile; the confirm says so and offers to merge
    // them in instead (importBackup). null when there are none, when nobody is signed in, or when
    // the server cannot be asked — the replace then goes as it always has.
    async importConflict(backup) {
      // No account (a phone in local mode, a guest): this copy is the only one there is, so the
      // workouts it holds that the backup lacks are asked about the same way, never just replaced.
      if (!get().user) {
        const key = (w: Doc) => entryKey('workouts', w)
        const inBackup = new Set((Array.isArray(backup?.workouts) ? backup.workouts : []).filter(Boolean).map(key))
        const here = (get().S.workouts || []).filter(w => w && !inBackup.has(key(w))).length
        return here ? { workouts: here, state: get().S, rev: null, device: true } : null
      }
      let res
      const tok = currentSession()
      try {
        res = await serverDoc(tok)
      } catch {
        return null
      }
      if (!res || !isCurrent(tok)) return null
      const state = res.state
      importRead = { uid: get().user?.id, state: state || null, rev: res.rev, known: res.known }
      if (!state) return null
      const key = (w: Doc) => entryKey('workouts', w)
      const inBackup = new Set((Array.isArray(backup?.workouts) ? backup.workouts : []).filter(Boolean).map(key))
      const server = (Array.isArray(state.workouts) ? state.workouts : []).filter(Boolean)
      const onServer = new Set(server.map(key))
      const workouts = server.filter(w => !inBackup.has(key(w))).length
      // This device's own workouts the server has not received yet go the same way, and count too.
      const mine = owes()
        ? (get().S.workouts || []).filter(w => w && !inBackup.has(key(w)) && !onServer.has(key(w))).length
        : 0
      return workouts + mine
        ? { workouts: workouts + mine, state, rev: res.rev, known: res.known, local: mine > 0 || owes() }
        : null
    },
    // A backup in place of this copy. With `mergeWith` — importConflict's answer — the server's copy
    // is merged in instead of replaced (with this device's changes not yet on it, when there are
    // any): the backup's settings and plan, every entry of all of them (mergeStates with the backup
    // preferred, in the backup's unit), pushed against that revision like any other change, so a
    // workout logged meanwhile elsewhere, or here, is not lost either.
    //
    // Either way the backup is a deliberate add-back (lib/sync-merge.ts stampRestore): what it holds
    // stays, though this device or the server recorded it as deleted since, and its settings and
    // plan are the latest choice, on every device. The replace goes against the revision the check
    // read (or this copy's own): a change another device synced meanwhile is merged in, not wiped.
    importBackup(backup, { mergeWith } = {}) {
      const cur = get().S
      const uid = get().user?.id
      const read = mergeWith?.state ? mergeWith : importRead && importRead.uid === uid ? importRead : null
      importRead = null
      const server = read?.state || null
      const now = Math.max(Date.now(), highestStamp(cur) + 1, highestStamp(server) + 1, highestStamp(backup) + 1)
      const next = asState(sanitizeAccent(Object.assign(clone(DEF), backup)))
      // A workout running here lives on this device only: no backup and no server copy holds it,
      // so the import keeps it (in the backup's unit). Only with none running does a backup taken
      // mid-workout bring its own session back. Both the replace and "Merge them in" dropped it.
      const running = carryActive(cur, next) || next.active || null
      // No account: "Merge them in" joins this copy's own entries into the backup's.
      if (mergeWith?.device && !uid) {
        const merged = keepReset(cur, asState(Object.assign(clone(DEF), mergeStates(next, cur, { prefer: 'a' }))))
        stampRestore(merged, [cur, next], now)
        merged._ts = now
        merged.active = carryActive({ unit: next.unit, active: running }, merged)
        persist(merged, false)
        return
      }
      if (!mergeWith?.state || !uid) {
        stampRestore(next, [cur, server], now)
        // …and like a reset of what it replaces: an unsent change of another device from before it
        // no longer brings the replaced workouts back (lib/sync-merge.ts stampReplace).
        stampReplace(next, [cur, server].filter(Boolean), now)
        next._ts = now
        next.active = running
        get().replaceState(next, !!uid, { known: read?.known || (uid ? loadRecs().known : undefined) })
        return
      }
      const others = mergeWith.local ? mergeStates<Doc>(cur, mergeWith.state) : mergeWith.state
      // The merge keeps the backup's reset stamp (prefer); a later one this copy or the server's
      // holds stays, as it does on a replace.
      const merged = keepReset(
        others,
        keepReset(cur, asState(Object.assign(clone(DEF), mergeStates<Doc>(next, others, { prefer: 'a' }))))
      )
      stampRestore(merged, [cur, mergeWith.state, next], now)
      merged._ts = now
      merged.active = carryActive({ unit: next.unit, active: running }, merged)
      if (mergeWith.known) {
        const r = loadRecs()
        r.known = mergeWith.known
        r.cursor = Math.max(r.cursor, mergeWith.rev || 0)
        saveRecs()
      }
      persist(merged, true)
      if (mergeWith.rev != null) writeSync(mergeWith.rev, 0, mergeWith.state?._wid)
    },
    // A replace that is meant to reach the server (backup import, reset) is a deliberate
    // overwrite: the push it arms deletes on the server every record the server holds that this
    // copy lacks — or, given what the server held when it was asked (`known`, an import), only
    // those, so a record another device wrote since stays. It never takes the reset stamp back
    // (keepReset).
    replaceState(S, push = false, { known } = {}) {
      if (push) {
        if (known) replaceRev = { known }
        else forceNext = true
      }
      persist(keepReset(get().S, clone(S)), push)
    },

    // Fires after the moments where losing local data would actually hurt — a workout just
    // logged, a routine just edited — not on every keystroke. No-op off mobile or with the
    // setting off; the private file mirror (nativePersist, above) already covers every change.
    autoBackupNow() {
      const S = get().S
      if (MOBILE && S.autoBackup) void writeAutoBackup(S)
    },

    isGuest: () => localStorage.getItem('gym_guest') === '1',
    // Choosing to go on without a server ends whatever was said about the last one.
    setGuest(v) {
      if (v) localStorage.setItem('gym_guest', '1')
      else localStorage.removeItem('gym_guest')
      set({})
      if (v) setSync({ auth: false, offline: false, lastError: null })
    },

    // Public config from /api/config (signup_open, password_login). null until the first successful
    // fetch — the login screen and boot both read it, so it is fetched once and cached here
    // rather than by each screen that happens to need it.
    config: null,
    async loadConfig() {
      if (get().config) return get().config
      return get().refreshConfig()
    },
    // Always asks. The cached copy is right for one boot, but an admin can switch a feature on
    // while a paired phone sits on the setup screen — that screen wants today's answer.
    // Two callers that ask at once get one request: signing in re-asks (setUser) and the pairing
    // flow awaits a refresh of its own immediately after, and there is one answer to have.
    async refreshConfig() {
      if (configFetch) return configFetch
      configFetch = (async () => {
        try {
          const c: Config = await orRest(trpcClient.system.config.query(), '/api/config')
          rememberDefaultLang(c)
          set({ config: c })
          return c
        } catch {
          return null
        } finally {
          configFetch = null
        }
      })()
      return configFetch
    },

    // `adopt` (a sign-in, a pairing — { alwaysAsk } for a device link): adoptProfile follows and
    // decides what becomes of this copy; until it has, nothing is pulled or pushed (ADOPT_KEY).
    setUser(u, { adopt } = {}) {
      const was = get().user?.id ?? null
      const wasHeld = adoptHold // the hold of the account signed in so far, before this one's goes on
      if (u) {
        // The local copy belongs to whoever last signed in here. When a session expires or is
        // revoked elsewhere, boot() only drops the user and the data stays; a different profile
        // signing in next must not inherit it (pullState would push it into that account, and
        // carry the in-progress workout along) — what it still owed its own account is kept aside
        // for that account first (keepForPrevious). A proper sign-out clears the owner, so a guest's
        // data still moves into a freshly created profile. The same account coming back — a
        // phone paired again, a browser signed in again — is remembered for adoptProfile.
        const owner = localStorage.getItem('gym_owner')
        rejoined = owner === u.id
        const other = !!owner && owner !== u.id
        // The hold goes on before anything else can run: a poll, a resume, a debounced push.
        if (adopt) {
          adoptHold = true
          stopTimer(pushTm)
          pushTm = null
        } else {
          // Boot signing the account back in: an adoption it still owes holds sync until it is
          // answered (resumeAdoption); one another account left behind is void.
          const m = readAdopt()
          if (m && m.uid !== u.id) writeAdopt(null)
          adoptHold = !!m && m.uid === u.id
        }
        // What another tab of this browser saved under the copy's owner so far is this copy's
        // too: the question below is about it, and from here on this tab joins only the
        // account's saves (seenOwner below).
        syncFromSaved()
        if (other) {
          keepForPrevious(owner, wasHeld)
          forgetSync()
          localStorage.removeItem(KEY)
          // The new owner before the new copy, as on a sign-out: another tab still holding the
          // previous account's copy must not join it into this one (QA 2026-10-06).
          localStorage.setItem('gym_owner_name', u.name || '')
          localStorage.setItem('gym_owner', u.id)
          seenOwner = u.id
          persist(restartedState(get().S), false)
          setSync({ pending: false, lastSynced: 0, lastError: null })
        }
        // The mark, with the names of what this copy holds now (`pre`) — what the question is
        // about; whatever is logged later belongs to the account (runAdopt).
        if (adopt)
          writeAdopt({
            uid: u.id,
            rejoined,
            alwaysAsk: typeof adopt === 'object' && !!adopt.alwaysAsk,
            pre: preOf(get().S)
          })
        localStorage.setItem('gym_owner_name', u.name || '')
        localStorage.setItem('gym_owner', u.id)
        // This tab now joins the account's saves like any tab opened on it: one opened after the
        // sign-in saves under the new owner, and a tab still comparing against the old one took
        // no part until it had saved itself, then wrote its copy over theirs (joinSaved).
        seenOwner = u.id
        handedOver = false
        localStorage.setItem('gym_user', JSON.stringify(u))
        localStorage.removeItem('gym_guest')
        logoutOwed(false) // this sign-in's cookie replaced the one a failed sign-out left behind
        // A profile created here (no question: this copy becomes it) is saved once under its owner
        // now. Another tab of this browser takes only a copy saved under the new owner, and went
        // blank until this one happened to save something (takeSaved).
        if (!adopt && !other && owner !== u.id) persist(get().S, false, false)
        // The file follows at once, as the new account's: until then it holds the previous one's.
        if (other && MOBILE) void nativePersist(true)
        // The server adds its session-only keys (API tokens, MCP, integrations…) to /api/config
        // only for a session, and says whether it saw one in `signed_in`. A copy fetched before
        // this sign-in (boot's, or the login screen asking for invite_only) lacks them until the
        // next reload. Ask again, unawaited: nothing on this path waits for the answer.
        if (get().config && get().config!.signed_in !== true) void get().refreshConfig()
      } else {
        rejoined = false
        adoptHold = false
        localStorage.removeItem('gym_user')
      }
      set({ user: u })
      // Another account, or none: what is in flight was for the previous one (GHSA-656w-p99j-x8hf).
      if ((u?.id ?? null) !== was) newSession()
      setSync({ held: adoptHold })
    },

    // One PUT at a time: a push asked for while one is in flight runs after it (once, however
    // many asked), and the promise returned covers that follow-up too, so a caller that awaits
    // before signing out knows the last change is on the server.
    async pushState() {
      if (!get().user) return
      if (sandbox) {
        sandbox.owesPush = true
        return
      }
      stopTimer(pushTm)
      pushTm = null
      if (adoptHold) return // the sign-in has not decided what this copy is yet (adoptProfile)
      const tok = currentSession() // before `pushing`: one for an account left behind is not waited on
      if (pushing) {
        pushAgain = true
        return pushing.then(() => pushing ?? undefined)
      }
      pushing = doPush(tok).finally(() => {
        // A session started since has let go of this push already (newSession), and its own
        // push in flight, if any, is not this one's to clear or to follow up.
        if (tok !== syncSession) return
        pushing = null
        if (pushAgain) {
          pushAgain = false
          void get().pushState()
        }
      })
      return pushing
    },
    // Ask the server for its copy and settle the difference. Coalesced, and a push still waiting
    // in the debounce goes first — the server's answer is then the one that already includes it,
    // and the push itself is what catches a conflict.
    async pullState() {
      if (adoptHold) return // as pushState: adoptProfile reads the server itself
      if (sandbox) return
      const tok = currentSession()
      if (pulling) return pulling
      pulling = (async () => {
        try {
          if (pushTm) {
            stopTimer(pushTm)
            pushTm = null
            await get().pushState()
          } else if (pushing) await pushing
          if (!isCurrent(tok)) return
          await recordPull(tok)
        } catch (e) {
          if (isCurrent(tok)) failed(e) /* keep local; the poll retries */
        } finally {
          if (tok === syncSession) pulling = null
        }
      })()
      return pulling
    },

    // "Sync now": what is waiting goes, the server's copy is checked, and the answer is the
    // `sync` every screen reads — status 'ok' when the two agree.
    async syncNow() {
      if (MOBILE) await reloadCfAccess().catch(() => false) // #1529: Try again reads the Access token again first
      if (!get().user) {
        setSync({})
        return get().sync
      }
      // Held for a sign-in's question: "Sync now" is asking it (again), and the sync follows.
      if (adoptHold) {
        await get().resumeAdoption()
        if (adoptHold) return get().sync
      }
      if (pulling) await pulling
      await get().pullState()
      return get().sync
    },

    // What this device holds that the server has not seen: `owed` when anything would be lost by
    // wiping the copy now, `count` how many workouts, weigh-ins, routines and custom exercises
    // differ from the last copy the two agreed on (plus one for settings and the plan) — null
    // when the device has no record of that copy (it last agreed with the server under an older
    // version), and then only `owed` is known.
    //
    // `media` counts the custom exercises whose photo or video the server has not confirmed
    // (lib/media-owed.ts); present only when there are any, and they are owed on their own.
    unsyncedChanges() {
      if (!get().user) return { owed: false, count: 0 }
      const media = pendingRefCount(get().S)
      const withMedia = media ? { media } : {}
      const r = loadRecs()
      // Never synced as records here: owed or not, but how many is not known.
      if (!recsSynced(r)) {
        const owed = owes()
        return { owed: owed || media > 0, count: owed ? null : 0, ...withMedia }
      }
      const count = countPending(get().S, r.known)
      return { owed: count > 0 || media > 0, count, ...withMedia }
    },

    // The changes a forced sign-out or disconnect kept on this device, waiting for their server
    // and account: [{ server, uid, name, at }] — server null for a phone whose pairing was lost
    // with its address. The copies themselves stay inside the store. `keptRev` moves whenever
    // they change, for a screen listing them to ask again.
    keptRev: 0,
    // Moves whenever something is set aside or removed (lib/set-aside.ts), for the screen listing it.
    asideRev: 0,
    setAsideList: () => listSetAside(ownerNow()),
    dropAside() {
      dropSetAside(ownerNow())
      set({ asideRev: get().asideRev + 1 })
    },
    async keptChanges() {
      const all = await readStashes()
      return Object.values(all)
        .filter(e => e !== undefined)
        .map(({ server, uid, name, at }) => ({ server: server || null, uid, name, at }))
    },
    // The copy kept for one account (keptChanges' server and uid), to save as a backup file.
    async keptState(server, uid) {
      const all = await readStashes()
      return all[stashKey(server, uid)]?.state || null
    },
    // The copy kept for one account thrown away, from Settings (#1269): for a server that is not
    // coming back, where "added back when it connects" never happens. Its photos and videos go
    // with the next clean-up (stashedMediaHashes no longer lists them). False if nothing went.
    async dropKept(server, uid) {
      const all = await readStashes()
      const key = stashKey(server, uid)
      if (!all[key]) return false
      delete all[key]
      return writeStashes(all)
    },
    // Every photo and video file the stashes refer to: they are kept on this device for as long
    // as the stash is (lib/media-sync.ts localMediaGc, Reset everything).
    async stashedMediaHashes() {
      const all = await readStashes()
      // And those of a workout or an exercise that was set aside, which may yet be put back.
      const aside = listSetAside(ownerNow()).pieces.map(p => ({ workouts: [p.data], customEx: [p.data] }))
      return new Set([...Object.values(all).map(e => e?.state), ...aside].flatMap(S => [...keptHashes(S)]))
    },

    // Sign-in (and pairing a phone) takes the server's profile as this device's copy — the
    // profile is the truth for a signed-in user, whatever the timestamps say. The only thing
    // the device may add are the entries it logged while signed out: `ask(extras)` (a dialog,
    // supplied by the caller) decides whether those workouts, weigh-ins and custom exercises
    // are added to the profile or dropped. A profile with no state yet simply takes the
    // device's data, as creating a profile always did. The same account signing in again is
    // different: see below.
    //
    // `alwaysAsk` is for a profile this device joins with a code from another device (#95,
    // DeviceLinkRedeemSheet). Nothing proves that profile is this person's own — whoever sends
    // the code chooses it — so what a guest logged here is not moved into it unasked, not even
    // into one with no state yet, where it would otherwise go without a word. Declined, this
    // device takes that empty profile as it is, the way it takes a profile that has state.
    //
    // Nothing syncs from the sign-in until the answer is in (setUser's `adopt`, ADOPT_KEY): a poll or
    // a resume pull in the meantime took the device's copy for a newer one of the account's and
    // pushed it over the profile. And the answer is applied to the server's copy as it is once the
    // question closes, not as it was when it opened — another device may have written meanwhile.
    // Calls made while one is running get that one.
    adoptProfile(ask, opts = {}) {
      const tok = currentSession() // first: a session another account left drops its adoption
      if (adopting) return adopting
      setHold(true)
      // Whatever throws on the way (the server, the question itself): a sign-in that marked it
      // stays held, and the next check or "Sync now" runs it again; a bare call has nothing to
      // hold for and lets go.
      adopting = runAdopt(ask, opts, tok)
        .then(r => {
          if (isCurrent(tok)) claimSaved()
          return r
        })
        .catch(e => {
          if (isCurrent(tok) && !adoptOwed()) releaseAdopt()
          throw e
        })
        .finally(() => {
          if (tok === syncSession) adopting = null
        })
      return adopting
    },
    // The adoption a sign-in still owes — the app was closed with its question open, or the server
    // could not be reached for it: asked again, with the sign-in's own question.
    async resumeAdoption(ask) {
      const m = adoptOwed()
      if (!m) {
        if (adoptHold && !adopting) releaseAdopt()
        return null
      }
      if (adopting) return adopting
      try {
        if (typeof ask !== 'function') ask = (await import('../sheets.tsx')).askAddDeviceData
        const r = await get().adoptProfile(ask, { alwaysAsk: !!m.alwaysAsk })
        if (r?.stale) return null
        // A phone whose pairing ended here: what connectToServer does after its own adoption.
        if (MOBILE) {
          await nativePersist(true)
          if (get().needsMobileOnboarding)
            set(st => ({
              needsMobileOnboarding: false,
              onboardingAgain: false,
              permSteps: st.permSteps || !st.onboardingAgain
            }))
        }
        return r
      } catch {
        return null
      }
    },

    /* Signing out wipes this device's copy — never while it holds changes the server has not
       seen. After one more push, if anything is still owed, nothing is wiped and the result
       says so: { owed: true, count } (see unsyncedChanges), for the screen to offer a retry, an
       export, or going ahead anyway. `force` goes ahead: the owed copy is kept aside on this
       device (stashOwed) and comes back when it next reaches this server as this account. If
       even that cannot be written, nothing is wiped ({ owed, count, stashed: false }).
       Otherwise { owed: false } or { owed: true, count, stashed: true }, signed out. A workout
       running here is kept aside either way (stashActive), and the rest and hold timers stop. */
    async signOut({ force = false } = {}) {
      await settle()
      const left = get().unsyncedChanges()
      if (left.owed && !force) return owedResult(left)
      await stopTimers()
      if (left.owed && !(await stashOwed())) return owedResult(left, { stashed: false })
      if (!left.owed && !(await stashActive())) return { owed: true, count: 0, stashed: false }
      // The device is signed out either way. A request that did not get through leaves the cookie
      // behind, still valid, so the logout is owed until the server answers it (see boot).
      await dropPush() // while the session can still tell the server which row is this browser's
      try {
        await askLogout()
      } catch {
        if (!MOBILE) logoutOwed(true)
      }
      await clearLocalSession()
      return left.owed ? owedResult(left, { stashed: true }) : { owed: false }
    },

    // Signs the phone in with the owner's password (or creates the server's profile, with
    // `name`) and switches this device over to that account, same as signing in on the web does:
    // the same account coming back merges what the phone kept (adoptProfile).
    async connectToServer(url, password, ask, { name = '' } = {}) {
      const user = await connect(url, password, { name }) // throws on a bad URL or password: the caller shows it
      await get().afterConnect(user, url, ask)
    },
    async afterConnect(user, url, ask) {
      // The account first, the address after: a copy another account still owed is kept aside
      // for it under the server it belongs to, not the one being paired.
      get().setUser(user as User, { adopt: true })
      if (keeping) {
        await keeping
        keeping = null
      }
      setPairedBase(normalizeServerUrl(url))
      setSync({ server: pairedBase })
      await get().refreshConfig() // what this server offers (guest mode, tokens) — see boot()
      await get().adoptProfile(ask)
      await nativePersist(true) // the file holds this account's copy before anything else can happen
      // Paired from the first-launch screen: the permission steps come next. From Settings later
      // on, nothing new is asked here.
      set(st => ({
        needsMobileOnboarding: false,
        onboardingAgain: false,
        permSteps: st.permSteps || (st.needsMobileOnboarding && !st.onboardingAgain)
      }))
    },
    // Unpairs the phone the way signOut does: never with changes the server has not seen, unless
    // `force` keeps them aside first. Same result as signOut; the phone stays paired when that
    // comes back owed and not stashed. The connect screen comes next.
    async disconnectServer(opts) {
      const r = await get().signOut(opts)
      if (r.owed && !r.stashed) return r
      await forgetRemote()
      setPairedBase(null)
      setSync({ server: null })
      get().setGuest(true)
      // The connect screen again, but not the first-start permission steps after it.
      set({ ready: true, needsMobileOnboarding: true, onboardingAgain: true })
      return r
    },

    // "Sign out everywhere": the server bumps this profile's session version, which kills every
    // session it has on any device — this browser included, so the app has to end up exactly
    // where a normal signOut leaves it, under the same rule about changes still owed. Unlike
    // signOut the request is NOT swallowed: if it fails the sessions elsewhere are all still
    // valid, and wiping this device's copy of the data would sign the user out of the one place
    // the bump didn't reach. Caller reports the error.
    async signOutAll({ force = false } = {}) {
      await settle()
      const left = get().unsyncedChanges()
      if (left.owed && !force) return owedResult(left)
      await stopTimers()
      await orRest(trpcClient.auth.logoutAll.mutate(undefined, ALONE), '/api/logout/all', {
        method: 'POST',
        body: '{}'
      })
      await dropPush() // the server dropped every row of the account; this ends the browser's side
      if (left.owed && !(await stashOwed())) return owedResult(left, { stashed: false })
      if (!left.owed && !(await stashActive())) return { owed: true, count: 0, stashed: false }
      await clearLocalSession()
      return left.owed ? owedResult(left, { stashed: true }) : { owed: false }
    },

    // Demo build only: drop the seeded example profile back in (Settings → "Reset demo data").
    // Dynamic import so the generator never ships in a self-hosted bundle.
    async resetDemo() {
      const { buildDemoState } = await import('../lib/demoSeed.ts')
      markOwed(false)
      persist(asState(Object.assign(clone(DEF), { accent: NEW_ACCENT }, buildDemoState())), false)
      // The demo's photos and videos were only ever in this browser, and the reset takes them too.
      await mediaStore.clearAll().catch(() => {})
    },

    // Boot: ask the server who we are, then pull.
    async boot() {
      // Mobile build: paired to a server (lib/remote.ts), it behaves like the signed-in web flow
      // below, restoring from the file mirror first (the durable copy; localStorage may have been
      // evicted since the last run). Not paired, it restores the mirror and shows the connect screen.
      if (MOBILE) {
        const remote = await loadRemote()
        // Before the first request: a server behind Cloudflare Access answers nothing without it.
        await loadCfAccess({ pairedBase: remote?.mode === 'remote' ? remote.base : '' })
        if (remote?.mode === 'remote') {
          setRemoteAuth(remote.base, remote.token)
          setPairedBase(remote.base || null)
          setSync({ server: pairedBase })
          await restoreFromMirror(remote)
          try {
            const me = await orRest(askMe(), '/api/me') // also catches a token revoked elsewhere (sign out everywhere)
            if (!me.user?.id) throw Object.assign(new Error('no user'), { status: 200, code: 'bad-response' })
            // The server replaces a device token once it is a month old (api/sessions.js): the new
            // one is kept from here on, and the old one stops working once the server sees it used.
            if (me.deviceToken) await adoptDeviceToken(me.deviceToken).catch(() => {})
            get().setUser(me.user)
            // The paired server's /api/config, the same one the web boot reads.
            await get().loadConfig()
            // Closed with the pairing's question still open: asked again, and nothing is pulled
            // or pushed until it is answered — this copy may still be the one from before pairing.
            if (adoptOwed()) {
              void syncReminder(get().S)
              finishBoot()
              // The adoption applies what the pull would have (its stash included); the reminder
              // then follows the copy it settled on.
              void get()
                .resumeAdoption()
                .then(() => syncReminder(get().S))
              return
            }
            await get().pullState()
            if (!get().sync.lastError) await applyStash() // only once the server really answered
          } catch (e) {
            // Whatever the answer — no network, a server error, a token the server no longer
            // accepts — the pairing, this copy and the account all stay, and what is owed stays
            // owed. A refused token used to unpair the phone on the spot while it went on showing
            // the account: every change after that "synced" into the app's own files (see
            // lib/api.ts) and was gone on the next Disconnect. Now the screens say the server
            // refuses this phone, and pairing it again merges what it kept.
            get().setUser((remote.user as User | null | undefined) || get().user)
            failed(e, { pending: owes() })
          }
          void syncReminder(get().S)
          finishBoot()
          return
        }
        const saved = (await nativeLoad(unreadFile(ownerNow()))) as Partial<State> | null
        const S = get().S
        if (saved && (!hasData(S) || (saved._ts || 0) >= (S._ts || 0))) {
          persist(asState(sanitizeAccent(Object.assign(clone(DEF), readable(saved, 'file')))), false, false)
        } else if (hasData(S)) {
          void nativePersist(true) // first run after an update from a file-less version: seed the mirror
        }
        if (get().user) {
          // A phone that lost its pairing to a refused token under an earlier version: that boot
          // dropped the pairing file — address and token with it — but not the account, and every
          // push since "landed" on the WebView's own asset server. No other path leaves an
          // account in local mode (Disconnect and "keep it on this phone" both leave none), so
          // this is that phone. What it holds stays owed, and the screens say it has to be paired
          // again; the address is gone, so pairing asks for it.
          markOwed(true)
          failed({ status: 0, code: 'not-paired' }, { pending: true })
        } else get().setGuest(true)
        void syncReminder(get().S)
        // Not paired and no account: the connect screen. What this phone kept (a phone that was
        // in the old local mode, or one disconnected with changes kept aside) stays, and
        // connecting asks about it (adoptProfile).
        finishBoot({ needsMobileOnboarding: !get().user })
        return
      }
      // Demo build (GitHub Pages): no backend at all — seed once, stay in guest mode.
      if (DEMO) {
        if (!localStorage.getItem(DEMO_SEEDED)) {
          localStorage.setItem(DEMO_SEEDED, '1')
          await get().resetDemo()
        }
        get().setGuest(true)
        finishBoot()
        return
      }
      // The browser has no "continue without account" any more (one profile per server, signed
      // in): a browser still in guest mode from before goes to the sign-in screen, and signing in
      // asks about what it kept here (adoptProfile). Only the phone's local mode and the demo
      // build stay local.
      get().setGuest(false)
      const config = get().loadConfig()
      // Who is signed in is asked in the same request, when this browser has an account to ask about
      // and no sign-out to finish first.
      const asked = get().user && !logoutOwed() ? askMe() : null
      asked?.catch(() => {}) // read below, or not at all
      const cfg = await config
      // A sign-out that could not reach the server: finish it first. Still unanswered, the
      // browser stays signed out rather than adopt the session it left behind.
      if (logoutOwed()) {
        try {
          await askLogout()
          logoutOwed(false)
        } catch {
          /* owed until it is answered */
        }
        if (logoutOwed()) {
          finishBoot()
          return
        }
      }
      try {
        // Nobody is signed in and the server has just said so (`signed_in` in /api/config, made
        // with the same cookie /api/me would read): asking anyway only earns the 401 every
        // guest's start used to print in the console as an error. Skipped on a plain `false`
        // alone: a server from before the flag, or one that did not answer, is asked as before.
        if (cfg?.signed_in === false) throw Object.assign(new Error('not signed in'), { status: 401 })
        const me = await orRest(asked ?? askMe(), '/api/me')
        if (!me.user?.id) throw Object.assign(new Error('no user'), { status: 200, code: 'bad-response' })
        get().setUser(me.user)
        // Closed with the sign-in's question still open: asked again once the app is up (see the
        // phone's boot above); the adoption applies the stash, the timezone follows its copy.
        if (adoptOwed()) {
          finishBoot()
          void get()
            .resumeAdoption()
            .then(() => {
              if (!adoptHold) restampTz()
            })
          return
        }
        await get().pullState()
        if (!get().sync.lastError) await applyStash() // only once the server really answered
        restampTz()
      } catch (e) {
        // The session ended (expired, revoked, signed out everywhere): back to the sign-in
        // screen, which says so. The copy stays here with its owner, and signing in again as the
        // same account merges it (adoptProfile). A later reload still says so while that copy
        // owes its account changes — the user is gone by then, the owner and the copy are not —
        // unless whoever is here chose to go on as a guest.
        const err = e as Partial<ApiError>
        if (err.status === 401 && err.code !== 'cf-access') {
          const kept = !!get().user || (!get().isGuest() && !!localStorage.getItem('gym_owner') && owes())
          get().setUser(null)
          if (kept) failed(e, { pending: owes() })
        }
        // Started without a network (a home-screen app reopened in the gym's basement), or
        // behind a proxy answering for the server: keep the signed-in copy and say so from the
        // first screen, not only after the first failed push.
        else if (get().user) failed(e, { pending: owes() })
      }
      finishBoot()
    }
  }
})

export { hasData }
