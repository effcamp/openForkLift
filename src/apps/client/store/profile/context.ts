// What the parts of the profile store share: the store itself, and what is running or waiting on this device
// (a push in its wait, a request on its way, a sign-in's open question). None of it is saved as it is; what a
// restart has to know is written to storage by the part that decides it (storage.ts has the keys).
import { CLOCK_KEY, HEARD_KEY, readOwner, readWid } from './storage.ts'
import type { Doc } from '@forklift/core/sync-merge'
import type { State } from '@forklift/core/model'
import type { Known } from '../../lib/record-sync.ts'
import type { FileCopy } from './phone-file.ts'
import type { AdoptResult, Config, Meta, Recs, Session, StoreState, Timer } from './types.ts'

export interface Ctx {
  get: () => StoreState
  set: (next: Partial<StoreState> | ((s: StoreState) => Partial<StoreState>)) => void

  // --- what waits or is on its way
  /** The push in its wait after a change. */
  pushTm: Timer | null
  /** Phone: the file write in its wait after a change. */
  saveTm: Timer | null
  pollTm: Timer | null
  /** Phone: the auto-backup after workout media changed, on its debounce. */
  backupTm: Timer | null
  /** The push in flight, so a second push waits for it instead of racing it. */
  pushing: Promise<void> | null
  /** A push asked for while one was in flight: run once more after it. */
  pushAgain: boolean
  /** The pull in flight, so two resume signals make one request. */
  pulling: Promise<void> | null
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
  /** Phone: the address of the paired server, while there is one. */
  pairedBase: string | null
  /** A sign-in's adoption has not decided yet: no pull, no push (ADOPT_KEY). */
  adoptHold: boolean
  /** The adoptProfile in flight. */
  adopting: Promise<AdoptResult> | null
  /** The account signing in is the one this copy already belongs to (setUser). */
  rejoined: boolean
  /** Phone: the file write of what keepForPrevious set aside, until it lands. */
  keeping: Promise<void> | null

  // --- the saved copy
  /** Phone: the file mirror's writes, one after the other (saveMirror). */
  mirrorQ: Promise<boolean>
  /** Phone: the copy in that file; null for one nobody owns, or none; undefined until it is looked up (saveMirror). */
  inFile: FileCopy | null | undefined
  /** The write of the saved copy this tab last read or made, and whose copy it was (joinSaved). */
  seenWid: string | null
  seenOwner: string | null
  /** Another tab signed in or out under this one (tabs.ts ownerChanged): what this tab holds is no copy of the
   *  new owner's, so it writes nothing until it has taken that owner's saved copy as it is (takeSaved). */
  handedOver: boolean
  /** The name this tab keeps a stale copy under. */
  staleUid: string
  /** The tour's practice workout (components/Tour.jsx): while it runs the store shows a copy with a sample
   *  session in it, and nothing of that copy is written anywhere: not to storage, not to the phone's file, not
   *  to the server. `real` is the copy it stands in for, untouched, and comes back as it was. Syncing waits
   *  meanwhile (a pull landing in the copy would be lost with it). */
  sandbox: { real: State; owesPush: boolean } | null

  // --- where the copy stands with the server
  /** Per copy: the revision it descends from, and whether it owes the server a change (owed.ts). */
  meta: WeakMap<State, Meta>
  /** The saved copy is not the one in memory: its last write was refused, storage full (owed.ts). */
  storeLag: boolean
  /** What this device last agreed with the server about each record (records.ts). */
  recs: Recs | null
  /** `recs` as storage last had it from this tab, to tell whether another has written it. */
  recsText: string | null
  /** `recs` is not saved, for want of room or because the copy it goes with is not (saveRecs): only then is the one
   *  in memory the one that counts. */
  recsUnsaved: boolean
  /** At the start, `recs` was from an earlier save (`wid`) than the copy, which may hold edits it has no time
   *  of (noteUntimed). Null once that was seen to. */
  behind: Pick<Recs, 'wid'> | null
  /** The server's clock minus this device's, as the last sync measured it. Kept, so an edit made offline after
   *  a restart is corrected too (#92). */
  clockSkew: number
  /** The server's clock in its last answer. Kept too. */
  heard: number
}

const readClock = (key: string) => {
  try {
    return Number(localStorage.getItem(key)) || 0
  } catch {
    return 0
  }
}

export const createCtx = (get: Ctx['get'], set: Ctx['set']): Ctx => ({
  get,
  set,
  pushTm: null,
  saveTm: null,
  pollTm: null,
  backupTm: null,
  pushing: null,
  pushAgain: false,
  pulling: null,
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
  pairedBase: null,
  adoptHold: false,
  adopting: null,
  rejoined: false,
  keeping: null,
  mirrorQ: Promise.resolve(true),
  inFile: undefined,
  seenWid: readWid(),
  seenOwner: readOwner(),
  handedOver: false,
  staleUid: 'device-tab-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
  sandbox: null,
  meta: new WeakMap(),
  storeLag: false,
  recs: null,
  recsText: null,
  recsUnsaved: false,
  behind: null,
  clockSkew: readClock(CLOCK_KEY),
  heard: readClock(HEARD_KEY)
})
