import { type Change, type Edits, type Known } from '../../lib/record-sync.ts'
import { type Heard } from '../../lib/put-back.ts'
import type { listSetAside } from '../../lib/set-aside.ts'
import { type State, type Workout } from '@forklift/core/model'
import { type Doc, type LocalExtras } from '@forklift/core/sync-merge'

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

/** The instance's public config (system.config). */
export interface Config {
  signed_in?: boolean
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

/** What became of a unit switch (setUnit): 'offline', not asked for, since this device is not in step with the server;
    'unheard', asked for and no answer, so it may still come with a pull; 'refused', the server did not do it. */
export type UnitAnswer = 'done' | 'offline' | 'unheard' | 'refused'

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
  /** The newest changes could not be saved on this device and are only in memory. */
  unsaved: boolean
  setAsideList: () => ReturnType<typeof listSetAside>
  dropAside: () => void
  finishPermSteps: () => void
  enterTourSandbox: (mut?: (S: State) => void) => void
  leaveTourSandbox: () => void
  saveNow: () => Promise<boolean>
  update: (mut: (S: State) => void, push?: boolean) => void
  saveHistoryEdit: () => Workout | undefined | null
  discardHistoryEdit: () => void
  deleteHistoryEdit: () => boolean
  setUnit: (to: 'kg' | 'lb', opts?: { convert?: boolean }) => Promise<UnitAnswer>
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

/** Whether a copy owes the server a change. */
export interface Meta {
  owed: boolean
}

/** Per-record sync, for this account on this server (RECORDS_KEY). */
export interface Recs {
  owner: string | null
  server: string
  cursor: number
  known: Known
  inflight: Change[] | null
  /** When what the server has not settled was edited here; missing in what an older version saved. */
  edits?: Edits
  /** What this device last heard of the server, to tell when it was put back to an earlier backup. */
  heard?: Heard
  /** It was put back: the records this device is sending back, until that is done and said. */
  back?: string[]
  /** The write of the saved copy (gym_state_wid) this goes with. */
  wid?: string | null
  /** Only in memory: `known` is what was read off the server for a copy that is not in place yet (takeKnown). */
  ahead?: boolean
}

/** A copy kept aside for an account (STASH_KEY). */
export interface Stash extends KeptCopy {
  state: State
  adopt?: boolean
  /** Where the copy stood with the server, so that only what was not sent goes there (applyStash). Missing in one
      kept by an older version, or of a copy that never synced. */
  sync?: Recs
}

export type Stashes = Record<string, Stash | undefined>

/** A sign-in's open question (ADOPT_KEY); `pre` the names of what the copy held when it began. */
export interface AdoptMark {
  uid: string
  rejoined: boolean
  alwaysAsk: boolean
  pre?: Record<string, string[]>
}

/** The server's whole profile (serverDoc). */
export interface ServerDoc {
  state: Doc | null
  rev: number
  known: Known
  take: () => void
}

export type Timer = ReturnType<typeof setTimeout>

/* GHSA-656w-p99j-x8hf. A request to the server belongs to the account and the server it was
   made for. One started for account A and answered after this device moved on (another
   account signed in, the session ended, the phone paired elsewhere)
   used to land in whatever the store held by then: A's revision written as B's, A's server
   copy merged into B's and pushed again under B's session. So every sync request takes the
   session it starts in (`syncSession`) and every step after an await checks it is still the
   current one (`isCurrent`) before it touches the copy, the marker, the status or the stashes,
   or sends anything more; a stale answer is dropped. A new session (`newSession`) also drops
   the timers and the requests in flight the next account must not wait on or inherit. What A
   still owed is not lost by this: an account switch keeps it aside for A first
   (keepForPrevious), and a copy that stays A's (a session that ended) still owes it. */
/** The account and server a sync request was made for (GHSA-656w-p99j-x8hf). */
export type Session = { uid: string | null; server: string | null }
