// What the parts of the profile store share: the store itself, and what is running or waiting on this device
// (a push in its wait, a request on its way, a sign-in's open question). What a restart has to know of it is in
// the save (save.ts): `device`, `recs` and the server's clock.
import { NO_DEVICE } from './save.ts'
import type { Doc } from '@forklift/core/sync-merge'
import type { State } from '@forklift/core/model'
import type { Known } from '../../lib/record-sync.ts'
import type { AdoptResult, Config, Device, Recs, Save, Session, StoreState, Timer, UnitAnswer } from './types.ts'

export interface Ctx {
  get: () => StoreState
  set: (next: Partial<StoreState> | ((s: StoreState) => Partial<StoreState>)) => void

  // --- what waits or is on its way
  /** The push in its wait after a change. */
  pushTm: Timer | null
  /** Phone: the reminders and Health Connect, in their wait after a change (tellPhone). */
  phoneTm: Timer | null
  pollTm: Timer | null
  /** Phone: the auto-backup after workout media changed, on its debounce. */
  backupTm: Timer | null
  /** The push in flight, so a second push waits for it instead of racing it. */
  pushing: Promise<void> | null
  /** A push asked for while one was in flight: run once more after it. */
  pushAgain: boolean
  /** The pull in flight, so two resume signals make one request. */
  pulling: Promise<void> | null
  /** The unit switch the server is asked for (unit.ts). */
  switching: Promise<UnitAnswer> | null
  /** For each request for records under way, the version of every record a push or another pull settled
   *  meanwhile: its answer may have been read before that (pullRecords). */
  settled: Set<Map<string, number>>
  /** The system.config in flight, so two callers make one request. */
  configFetch: Promise<Config | null> | null
  /** A change made before boot's pull: pushed once boot is through. */
  pushPending: boolean
  /** The next push replaces the server copy outright (reset). */
  forceNext: boolean
  /** A backup import's replace: pushed against what the import's check read (importRead), so a change another
   *  device synced while the confirm was open is merged in, not wiped. */
  replaceRev: { known: Known } | null
  /** What importConflict last read. */
  importRead: { uid: string | undefined; state: Doc | null; rev: number; known: Known } | null
  lastCheck: number
  /** A push failed for lack of network: the next one that lands says so. */
  offlineChanges: boolean
  /** Said once per streak: the server refused an upload as too large. */
  toldTooLarge: boolean

  // --- the account and the server
  /** The account and server the requests in flight were made for (session.ts). */
  syncSession: Session
  /** A sign-in's adoption has not decided yet: no pull, no push (Device.adopt). */
  adoptHold: boolean
  /** The adoptProfile in flight. */
  adopting: Promise<AdoptResult> | null
  /** The account signing in is the one this copy already belongs to (setUser). */
  rejoined: boolean

  // --- the save (save.ts)
  device: Device
  /** Something changed, and is saved once what runs now is through. */
  saveDue: boolean
  /** Something changed that can wait for the next save. */
  saveIdle: boolean
  /** Phone: the write under way, and whether something changed since it began. */
  saving: Promise<boolean> | null
  saveAgain: boolean
  /** A sign-out under way: what it leaves here. Until it is through, every save is that (leaving.ts). */
  leaving: Save | null
  /** The save of an earlier version is being removed (move.ts). */
  dropping: boolean
  /** The tour's practice workout (components/Tour.jsx): while it runs the store shows a copy with a sample
   *  session in it, and nothing of that copy is saved or sent. `real` is the copy it stands in for, untouched, and
   *  comes back as it was. Syncing waits meanwhile (a pull landing in the copy would be lost with it). */
  sandbox: { real: State; owesPush: boolean } | null

  // --- where the copy stands with the server
  /** What this device last agreed with the server about each record (records.ts). */
  recs: Recs | null
  /** The server's clock minus this device's, as the last sync measured it. Kept, so an edit made offline after
   *  a restart is corrected too (#92). */
  clockSkew: number
  /** The server's clock in its last answer. Kept too. */
  heard: number
  /** The taps that are in the copy (Save.taken). */
  taken: string[]
}

export const createCtx = (get: Ctx['get'], set: Ctx['set']): Ctx => ({
  get,
  set,
  pushTm: null,
  phoneTm: null,
  pollTm: null,
  backupTm: null,
  pushing: null,
  pushAgain: false,
  pulling: null,
  switching: null,
  settled: new Set(),
  configFetch: null,
  pushPending: false,
  forceNext: false,
  replaceRev: null,
  importRead: null,
  lastCheck: 0,
  offlineChanges: false,
  toldTooLarge: false,
  syncSession: { uid: null, server: null },
  adoptHold: false,
  adopting: null,
  rejoined: false,
  device: NO_DEVICE,
  saveDue: false,
  saveIdle: false,
  saving: null,
  saveAgain: false,
  leaving: null,
  dropping: false,
  sandbox: null,
  recs: null,
  clockSkew: 0,
  heard: 0,
  taken: []
})
