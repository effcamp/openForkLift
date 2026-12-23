// What the parts of the profile store share: the store itself, and what is running or waiting on this device
// (a sync in its wait, one under way, a sign-in's open question). What a restart has to know of it is in
// the save (save.ts): `device`, `recs` and the server's clock.
import { NO_DEVICE } from './save.ts'
import type { State } from '@forklift/core/model'
import type { Times } from '../../lib/edit-list.ts'
import type {
  Lately,
  AdoptResult,
  Config,
  Device,
  Recs,
  Save,
  ServerDoc,
  Session,
  StoreState,
  Timer,
  UnitAnswer
} from './types.ts'

/** The most edits in one call (the server's limit). */
export const MOST = 500

export interface Ctx {
  get: () => StoreState
  set: (next: Partial<StoreState> | ((s: StoreState) => Partial<StoreState>)) => void

  // --- what waits or is on its way
  /** The sync in its wait after a change. */
  pushTm: Timer | null
  /** Phone: the reminders and Health Connect, in their wait after a change (tellPhone). */
  phoneTm: Timer | null
  pollTm: Timer | null
  /** Phone: the auto-backup after workout media changed, on its debounce. */
  backupTm: Timer | null
  /** The sync under way (exchange.ts): there is never a second one. It answers the error that ended it. */
  syncing: Promise<unknown> | null
  /** One was asked for meanwhile: what was edited since goes before it ends. */
  syncAgain: boolean
  /** The most edits it puts in one call: fewer after one that was too large. */
  most: number
  /** What the server refused as too large by itself, until this sync is through: the rest goes without it. */
  tooLarge: { keys: Set<string>; error: unknown } | null
  /** The unit switch the server is asked for (unit.ts). */
  switching: Promise<UnitAnswer> | null
  /** The system.config in flight, so two callers make one request. */
  configFetch: Promise<Config | null> | null
  /** A change made before boot's pull: pushed once boot is through. */
  pushPending: boolean
  /** The next sync replaces the server's copy outright (reset). */
  forceNext: boolean
  /** What importConflict last read. The import goes by it, so that what another device wrote while its question was
   *  open is taken in, not wiped. `sent`: what this device sent meanwhile, which the backup does replace. */
  importRead: { uid: string | undefined; doc: ServerDoc; sent: Record<string, Times> } | null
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
  /** The taps that are in the copy (Save.taken). */
  taken: string[]
  /** What an edit that lost was, for as long as the storage may not have it on disk (Save.lately). */
  lately: Lately[]
}

export const createCtx = (get: Ctx['get'], set: Ctx['set']): Ctx => ({
  get,
  set,
  pushTm: null,
  phoneTm: null,
  pollTm: null,
  backupTm: null,
  syncing: null,
  syncAgain: false,
  most: MOST,
  tooLarge: null,
  switching: null,
  configFetch: null,
  pushPending: false,
  forceNext: false,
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
  taken: [],
  lately: []
})
