import { type Marks } from '../../lib/edit-list.ts'
import { type UnitSwitch } from '../../lib/sync-transport.ts'
import type { listSetAside } from '../../lib/set-aside.ts'
import { type State, type Workout } from '@forklift/core/model'

/** A copy of the profile, as storage, a backup or the server hands it over. */
export type Doc = Record<string, unknown>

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
  food?: number
}

/** What signing out or disconnecting answers (signOut). */
export interface LeaveResult {
  owed: boolean
  count?: number | null
  media?: number
  food?: number
  stashed?: boolean
}

/** What an adoption did (adoptProfile); `stale` when another sign-in overtook it. */
export interface AdoptResult {
  adopted: boolean
  added: boolean
  merged?: boolean
  stale?: boolean
}

/** What this device has that the profile has not, by the number of each; `setup`: the rest of a plan, notes, gym cards. */
export interface LocalExtras {
  workouts: number
  bodyweight: number
  customEx: number
  routines: number
  setup: number
}

/** The question about this device's own entries at a sign-in: true adds them to the profile. */
export type AskDeviceData = (extras: LocalExtras) => unknown

/** importConflict's answer: what a backup import would delete. */
export interface ImportConflict {
  /** How many workouts the profile has that the backup has not. */
  workouts: number
  /** Someone is signed in, so that the profile is the server's too. */
  account: boolean
  /** The server was asked and told all it has. */
  heard: boolean
  /** The records there were as the question came, for the import to leave alone what comes in while it is open. */
  known: ReadonlySet<string>
}

/** A copy kept on this device for an account (keptChanges). */
export interface KeptCopy {
  server: string | null
  uid: string
  name: string
  at: number
  /** How many changes to food wait for that account as well (lib/food-waiting.ts). */
  food?: number
  /** It is of the account that is signed in here, whose server had another address then (takeKept). */
  elsewhere?: true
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
  /** Whose the copy is, '' for nobody's. */
  copyOwner: () => string
  setAsideList: () => ReturnType<typeof listSetAside>
  dropAside: () => void
  /** Whether this tap of the notification or the widget is in the copy already, and that it is now: saved with it. */
  tapTaken: (id: string) => boolean
  takeTap: (id: string) => void
  /** A tap that has no place in the copy any more is kept aside, and that is said. False when there is no room for it. */
  asideTap: (tap: { id: string; changed?: object[] }) => boolean
  finishPermSteps: () => void
  enterTourSandbox: (mut?: (S: State) => void) => void
  leaveTourSandbox: () => void
  saveNow: () => Promise<boolean>
  update: (mut: (S: State) => void, push?: boolean) => void
  saveHistoryEdit: () => Workout | undefined | null
  discardHistoryEdit: () => void
  deleteHistoryEdit: () => boolean
  setUnit: (to: 'kg' | 'lb', opts?: { convert?: boolean }) => Promise<UnitAnswer>
  resetEverything: () => void
  importConflict: (backup: Partial<State> | null | undefined) => Promise<ImportConflict>
  importBackup: (backup: Partial<State>, opts?: { merge?: boolean; asked?: ImportConflict; unread?: string[] }) => void
  autoBackupNow: () => void
  isGuest: () => boolean
  setGuest: (v: boolean) => void
  loadConfig: () => Promise<Config | null>
  refreshConfig: () => Promise<Config | null>
  setUser: (u: User | null, opts?: { adopt?: boolean }) => void
  pushState: () => Promise<void>
  pullState: () => Promise<void>
  syncNow: () => Promise<Sync>
  unsyncedChanges: () => Unsynced
  keptChanges: () => Promise<KeptCopy[]>
  keptState: (server: string | null | undefined, uid: string, at?: number) => Promise<State | null>
  takeKept: (server: string | null, uid: string) => Promise<boolean>
  dropKept: (server: string | null | undefined, uid: string, at?: number) => Promise<boolean>
  savedMediaHashes: () => Promise<Set<string>>
  adoptProfile: (ask?: AskDeviceData | null) => Promise<AdoptResult>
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

/** What this device keeps beside its copy, the account and what the sync knows (save.ts). */
export interface Device {
  /** Whose the copy is: the account that signed in here last, also when its session has ended since. '' for nobody. */
  owner: string
  ownerName: string
  /** Going on without a server was chosen. */
  guest: boolean
  /** A sign-in whose question about this device's own entries is not answered yet (adoptProfile). Until it is, nothing
      syncs: the copy here may still be a guest's, and a pull or push would send it over the account's profile. An app
      closed with the question open asks it again. */
  adopt: AdoptMark | null
  /** What a forced sign-out or disconnect kept, by server and account, until it reaches that server as that account. */
  stashes: Stashes
  /** Phone: the server it is paired with. Its token is in the secure storage (lib/remote.ts). */
  pairing: { base: string } | null
  /** A browser's sign-out the server did not answer. The session cookie is HttpOnly, so only that answer takes it out
      of the browser: until then the start asks again, and signs nobody in with it. */
  logoutOwed: boolean
}

/** All a restart has to know (save.ts). */
export interface Save extends Device {
  /** 1: up to v0.69, without the two lists (before.ts). */
  v: 2
  S: State
  sync: Recs | null
  user: User | null
  /** All that the version of the app that wrote it knew to be synced (core/synced.ts declaredNow). After an update that knows
      more, everything is read once: the one before may have passed over it, or taken it for something else. */
  knows?: string
  /** When this device and the server last held the same copy. */
  lastSynced: number
  /** The server's clock minus this device's. */
  skew: number
  /** The taps of the workout's notification and the widget that are in `S` (lib/waiting-taps.ts), the newest TAKEN_MAX. */
  taken: string[]
  /** Phone: what an edit that lost was, kept in the storage as well, which a phone writes a moment after it is told
      (set-aside.ts). A start puts it there again. */
  lately?: Lately[]
}

export interface Lately {
  at: number
  owner: string
  key: string
  why: string
  data?: unknown
}

/** Where a copy stands with the server, for this account on this server: `confirmed`, what the server said of each record,
    and `pending`, what was edited here and is not confirmed (lib/edit-list.ts). */
export interface Recs extends Marks {
  owner: string | null
  server: string
  /** Up to where this device has read; 0: everything is to be read. */
  cursor: number
  /** What the last answer said to send along, for the server to tell when it was put back to an earlier backup. */
  start: string | null
  read: number
  /** The last switch of the unit this device heard of, or made once its session had ended and the server is to hear of. */
  unit: UnitSwitch | null
  /** Everything was reset here then: what the server has from before it is deleted as it comes in, until all of it was
      read (exchange.ts). */
  reset?: number
  /** The server was put back: how many records go back there, until all of them have and it is said. `all`: all that it has
      was read since, so that is their number. */
  back?: { n: number; all: boolean }
  /** From an earlier version: this copy was in step with its server, though of none of it is known as of when (before.ts).
      It is when the copy was last changed: until all was read once, an edit is later than that. */
  met?: number
}

/** A copy kept aside for an account. */
export interface Stash extends KeptCopy {
  state: State
  adopt?: boolean
  /** Where the copy stood with the server, so that only what was not sent goes there (applyStash). Missing in one
      kept by an older version, or of a copy that never synced. */
  sync?: Recs
}

export type Stashes = Record<string, Stash | undefined>

/** A sign-in's open question; `had`: what the copy held when it began (since.ts). One of v0.71 or earlier has none, and then
    all of the copy counts as from before. */
export interface AdoptMark {
  uid: string
  rejoined: boolean
  had?: Record<string, string>
}

/** The server's whole profile (serverDoc): null when it has none, and where a copy of it stands with the server. */
export interface ServerDoc {
  state: Doc | null
  at: Pick<Recs, 'confirmed' | 'cursor' | 'start' | 'read' | 'unit'>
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
