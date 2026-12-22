import {
  afterSwitch,
  correctTimes,
  editedAgain,
  firstEdits,
  isEarly,
  noteEdits,
  sentAnew,
  withUntimed,
  type EditTime
} from '../../lib/edit-times.ts'
import { afterPutBack, heardAll, type Heard } from '../../lib/put-back.ts'
import { LIST_KINDS, joinProfile, splitProfile } from '../../lib/profile-records.ts'
import {
  DEFAULT_AT,
  applyPulled,
  clockOffset,
  fromRecords,
  editOf,
  hashOf,
  keyOf,
  latestOf,
  type Edit,
  type Edits,
  type Known,
  type SyncedRecord
} from '../../lib/record-sync.ts'
import { checkRecords } from '../../lib/saved-data.ts'
import { readStored } from '../../lib/stored.ts'
import { pullPage } from '../../lib/sync-transport.ts'
import { reached } from './connection.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone } from './defaults.ts'
import { carryActive } from './merging.ts'
import { persist } from './saving.ts'
import { isCurrent, serverBase } from './session.ts'
import { readableRecords } from './set-aside.ts'
import { CLOCK_KEY, HEARD_KEY, RECORDS_KEY, parseStored, readWid, recsShape } from './storage.ts'
import { type Recs, type ServerDoc, type Session } from './types.ts'
import { type State } from '@forklift/core/model'
import { refillIfComplete } from '@forklift/core/rotation'
import { highestStamp, type Doc } from '@forklift/core/sync-merge'
import { convertStateUnit } from '@forklift/core/units'

export function serverNow(ctx: Ctx) {
  return Date.now() + ctx.clockSkew
}

// One call of the sync (lib/sync-transport.ts), and the server's clock read off its answer.
export async function timed<T extends { now?: unknown }>(ctx: Ctx, call: () => Promise<T>): Promise<T> {
  const sent = Date.now()
  const res = await call()
  const off = clockOffset(res?.now, sent, Date.now(), ctx.clockSkew)
  if (off !== null) {
    const moved = off - ctx.clockSkew
    ctx.clockSkew = off
    ctx.heard = res.now as number
    try {
      localStorage.setItem(CLOCK_KEY, String(off))
      localStorage.setItem(HEARD_KEY, String(ctx.heard))
    } catch {
      /* kept for this run only */
    }
    clockMoved(ctx, moved)
  }
  return res
}

// This device's clock was changed since the server's was last read: the edits it was wrong for get their
// times put right, as far as one can tell which those are.
function clockMoved(ctx: Ctx, moved: number) {
  if (!ctx.get().user) return
  const r = loadRecs(ctx)
  const early = [...(r.inflight ?? []), ...Object.values(r.edits ?? {})].some(isEarly)
  if (!early && Math.abs(moved) < 1000) return // the round trip's, not the clock's
  const now = serverNow(ctx)
  if (r.inflight) r.inflight = r.inflight.map(c => correctTimes(c, moved, now))
  if (r.edits)
    r.edits = Object.fromEntries(Object.entries(r.edits).map(([key, e]) => [key, correctTimes(e, moved, now)]))
  saveRecs(ctx)
}

/** When this copy was last changed, on the server's clock: no change in it was made later. */
export function changedAt(ctx: Ctx, S: State = ctx.get().S) {
  const at = (Number(S._ts) || 0) + ctx.clockSkew
  const now = serverNow(ctx)
  return S._ts && at <= now ? at : now
}

/** The times that were not saved: a copy an older version of the app left has none, and one saved without what the
    sync knows of it (stopped between the two, or no room for the second) may lack that of its last edits. Looked
    for once after a start, not during it: every record is hashed for it. */
export function noteUntimed(ctx: Ctx, r: Recs, S: State = ctx.get().S) {
  const { behind } = ctx
  ctx.behind = null
  if (r.edits && (!behind || behind.wid !== r.wid || neverSynced(r))) return
  r.edits = timedEdits(ctx, r, S)
  saveRecs(ctx)
}

/** What `S` holds edited and not sent, each with its time: where none was noted, when the copy last changed. */
export function timedEdits(ctx: Ctx, r: Recs, S: State): Edits {
  const at = changedAt(ctx, S)
  const { edits } = r
  return edits ? withUntimed(S, { ...r, edits, defaults: DEF }, at) : firstEdits(S, { ...r, defaults: DEF }, at)
}

// The records this change edited, and when (lib/edit-times.ts), saved after the copy that has them.
// Nothing is noted before the first pull, which takes the server's records whatever was edited here.
export function noteChange(ctx: Ctx, prev: State, S: State, how: Partial<EditTime> = {}) {
  if (!ctx.get().user || ctx.sandbox) return
  const r = loadRecs(ctx, true)
  if (neverSynced(r)) return
  noteUntimed(ctx, r, prev)
  const was = r.edits
  r.edits = editsAfter(ctx, r, prev, S, how)
  // Or not saved yet, from when there was no room for them.
  if (r.edits !== was || ctx.recsUnsaved) saveRecs(ctx)
}

function editsAfter(ctx: Ctx, r: Recs, prev: State, S: State, how: Partial<EditTime> = {}): Edits {
  return noteEdits(prev, S, { ...r, edits: r.edits ?? {}, defaults: DEF }, { ...editTime(ctx, r), ...how })
}

// Now, as the time of an edit. Before the server's last answer or an edit made earlier, this device's clock was
// put back since.
function editTime(ctx: Ctx, r: Recs): Pick<Edit, 'at' | 'early'> {
  const at = serverNow(ctx)
  let latest = ctx.heard
  for (const x of [...(r.inflight ?? []), ...Object.values(r.edits ?? {})]) latest = Math.max(latest, x.at)
  return at < latest ? { at, early: ctx.heard } : { at }
}

/** Before a backup is put in place or everything is reset (`next`): its unit is chosen by that, now, whichever
    switch the backup remembers. What another device wrote in the other unit and has not sent yet is then
    converted there, unless the last switch here changed only the label. */
export function switchedBy(ctx: Ctx, prev: State, next: State) {
  const other = (next.unit || 'kg') !== (prev.unit || 'kg')
  const at = Math.max(serverNow(ctx), (prev.unitSet?.at || 0) + 1, (next.unitSet?.at || 0) + 1)
  next.unitSet = { at, convert: other || prev.unitSet?.convert !== false }
}

/** A backup put in place, or a reset: what of it the server does not have yet was chosen now, also what was
    here already. All of it goes to the server, for each record to say its unit: the server's may be in another by
    a switch elsewhere. What the server has already goes with time 0, so it wins over no edit. */
export function noteReplaced(ctx: Ctx) {
  if (!ctx.get().user || ctx.sandbox) return
  const r = loadRecs(ctx, true)
  if (neverSynced(r) || !r.edits) return
  const { S } = ctx.get()
  const time = editTime(ctx, r)
  // The unit is chosen also where the server had it already: another device may have switched meanwhile.
  const again = r.inflight?.some(c => keyOf(c.kind, c.id) === UNIT) ? { again: true as const } : {}
  const unit = { ...time, h: hashOf(S.unit || 'kg'), ...again }
  r.edits = { ...sentAnew(S, r.known), [UNIT]: unit, ...editedAgain(r.edits, r.inflight, time) }
  saveRecs(ctx)
}

export const neverSynced = (r: Recs) => !r.cursor && !Object.keys(r.known).length && !r.inflight

/** What the sync knows of this account on this server. `unpaired`: a phone that has not read yet which server it
    is paired with, or lost that, gets what it had with the last one. */
export function loadRecs(ctx: Ctx, unpaired = false): Recs {
  const owner = ctx.get().user?.id || null
  const base = serverBase(ctx)
  const server = base || ''
  const here = (r: Recs) => (unpaired && base === null ? !!r.server : r.server === server)
  const mine = (r: Recs | null): r is Recs => !!r && r.owner === owner && here(r) && !!r.known
  if (mine(ctx.recs)) return ctx.recs
  let saved: Recs | null = null
  try {
    saved = parseStored<Recs>(RECORDS_KEY)
  } catch {
    /* none */
  }
  ctx.recs = mine(saved) ? saved : { owner, server, cursor: 0, known: {}, inflight: null, edits: {} }
  return ctx.recs
}

/** What the sync knows of an account whose copy this still is, signed in or not; null when it never synced. */
export function recsOf(ctx: Ctx, uid: string): Recs | null {
  const base = serverBase(ctx)
  const r = ctx.recsUnsaved ? ctx.recs : (readStored(recsShape, RECORDS_KEY) as Recs | null)
  // A phone that lost its pairing still has what it knew of the server it was paired with.
  if (!r || r.owner !== uid || !(base === null ? r.server : r.server === base)) return null
  return neverSynced(r) || r.ahead ? null : r
}

/** What the sync knows, in the same object while the account and server stay: a push or pull holding it sees what
    the others it runs into (takeRecords, a count) read and write. */
export function putRecs(into: Recs, from: Recs) {
  const r = into as unknown as Record<string, unknown>
  for (const k of Object.keys(r)) delete r[k]
  Object.assign(into, from)
}

// Never ahead of the saved copy: a restart would load that one as agreeing with records it never took in, and push
// their deletion. So while the copy's last save was refused (storage full), or it does not have yet what was read off
// the server for it (`ahead`), this waits in memory, and what is saved stays in step with the copy that is, the
// edits not sent yet included (#453). Nor beside a copy that is not from here (otherCopy).
export function saveRecs(ctx: Ctx) {
  if (ctx.storeLag || ctx.recs?.ahead || otherCopy(ctx)) {
    ctx.recsUnsaved = true
    return
  }
  try {
    if (ctx.recs) ctx.recs.wid = ctx.wid
    localStorage.setItem(RECORDS_KEY, JSON.stringify(ctx.recs))
    ctx.recsUnsaved = false
  } catch {
    ctx.recsUnsaved = true /* kept in memory; the next save tries again */
  }
}

/** The saved copy is from another tab, on plain http, where nothing keeps two apart (lib/one-tab.ts). What this one knows
    says nothing of it: a record that copy lacks would go out as deleted at the next start. */
export function otherCopy(ctx: Ctx): boolean {
  const wid = readWid()
  return wid !== null && wid !== ctx.wid
}

/** What the server holds (`known`, up to `cursor`), as what this device agrees with it about, before the copy made of
    that is in place: kept in memory until it is (saveTaken). */
export function takeKnown(ctx: Ctx, known: Known, cursor: number): Recs {
  const r = loadRecs(ctx)
  Object.assign(r, { known, cursor, ahead: true })
  ctx.recsUnsaved = true
  return r
}

/** The copy in place is the one made of what takeKnown took. */
export function saveTaken(ctx: Ctx) {
  delete loadRecs(ctx).ahead
  saveRecs(ctx)
}

/** Room for the copy, which was just refused: what the sync knows makes way when it holds nothing the server has not
    settled. Without it a restart is a first pull, and that loses nothing then. Gives back how to undo it; null when
    it stays, for the edits in it. */
export function giveRoom(ctx: Ctx): (() => void) | null {
  if (!ctx.get().user || ctx.adoptHold || ctx.storeLag || ctx.recsUnsaved || ctx.behind) return null
  const r = loadRecs(ctx, true)
  const text = localStorage.getItem(RECORDS_KEY)
  if (!text || !r.edits || Object.keys(r.edits).length || r.inflight) return null
  localStorage.removeItem(RECORDS_KEY)
  ctx.recsUnsaved = true
  return () => {
    localStorage.setItem(RECORDS_KEY, text)
    ctx.recsUnsaved = false
  }
}

export function newOpId() {
  return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
}

/** `base`: the copy the records went into, as followSwitch left it. */
export function takeRecords(ctx: Ctx, base: State, out: { S: Doc; known: Known; edits: Edits; changed: boolean }) {
  const r = ctx.recs!
  r.known = out.known
  r.edits = out.edits
  if (!out.changed && base === ctx.get().S) return
  const next = asState(Object.assign(clone(DEF), out.S))
  next.active = carryActive(base, next)
  // A pass of this app's rotation that the records coming in left complete (each device finished
  // a session of it) starts its next pass here, as the finish that completed it would have
  // (core/rotation.ts), and that goes to the server like any change.
  const { queue, rotation } = next
  const before = { ...next, queue: queue && clone(queue), rotation: rotation && clone(rotation) }
  const refill = refillIfComplete(next)
  if (refill) next.edited = { ...(next.edited || {}), queue: Math.max(Date.now(), highestStamp(next) + 1) }
  persist(ctx, next, refill, refill, false)
  if (refill) r.edits = editsAfter(ctx, r, before, next)
}

export const UNIT = keyOf('setting', 'unit')
const UNIT_SET = keyOf('setting', 'unitSet')
const UNIT_SETTINGS = new Set([UNIT, UNIT_SET])
export const otherUnit = (unit: 'kg' | 'lb') => (unit === 'kg' ? 'lb' : 'kg')

/** Whether this copy's unit was chosen here and the server is still to hear of it. */
export function unitPending(r: Recs, S: State): boolean {
  const h = hashOf(S.unit || 'kg')
  const k = r.known[UNIT]
  return !!k && (k.h !== h || !!editOf(r.edits ?? {}, UNIT, { h }))
}

interface UnitSwitch {
  to: 'kg' | 'lb'
  convert: boolean
}
const switchOf = (S: State): UnitSwitch => ({ to: S.unit || 'kg', convert: !!S.unitSet?.convert })

/** The switch among the records of a pull that this copy has to follow; null when it is in that unit already. The
    server makes each switch at once and by its own clock, so what counts is the unit this copy is in, not which switches it
    heard of. `chosen`: when the unit here was chosen by something the server is still to hear of, a backup or a reset, or
    what goes back to a server that was put back. That stands when it is the later one. */
function switchToFollow(S: State, got: SyncedRecord[], chosen?: number): UnitSwitch | null {
  const latest = latestOf(got)
  const [unit, set] = [latest.get(UNIT), latest.get(UNIT_SET)]
  const to = unit?.data
  if (unit?.deleted || (to !== 'kg' && to !== 'lb') || to === (S.unit || 'kg')) return null
  // A profile from before `unitSet` has none (readWhole asked once more).
  const { at = 0, convert = true } = (set?.data ?? {}) as { at?: number; convert?: boolean }
  return chosen !== undefined && at <= chosen ? null : { to, convert }
}

const unitChosenAt = (r: Recs, S: State) => editOf(r.edits ?? {}, UNIT, { h: hashOf(S.unit || 'kg') })?.at

/** The server's records, those in another unit than this copy is in each with its data converted (`ours`): they
    were written before a switch, by a device that did not know of it. `is`: the last switch. When that one changed
    only the label, the numbers were in this unit all along. */
export function inOurUnit(S: State, records: SyncedRecord[], is = switchOf(S)): SyncedRecord[] {
  const old = otherUnit(is.to)
  if (!is.convert || !records.some(x => x.unit === old)) return records
  const pins = records.filter(x => x.kind === 'map_entry' && x.id.startsWith('exUnit:') && !x.deleted && !x.unread)
  const exUnit = { ...(S.exUnit as Doc), ...Object.fromEntries(pins.map(x => [x.id.slice(7), x.data])) }
  const from = { ...S, exUnit } as State
  return records.map(x => {
    if (x.unit !== old || x.deleted || x.unread || UNIT_SETTINGS.has(keyOf(x.kind, x.id))) return x
    const ours = inUnit(from, x, old)
    return hashOf(ours) === hashOf(x.data) ? x : { ...x, ours }
  })
}

// The data of a record of `S` gone over from one unit to the other. The exercises with a unit of their own are
// read in `S`.
function inUnit(S: State, r: Pick<SyncedRecord, 'kind' | 'id' | 'data'>, from: 'kg' | 'lb'): unknown {
  const part = joinProfile([{ kind: r.kind, id: r.id, ord: 0, data: r.data }])
  const none = Object.fromEntries(Object.values(LIST_KINDS).map(field => [field, []]))
  // `part` has every map, most of them empty: the units of the exercises are this copy's.
  const exUnit = { ...(S.exUnit as Doc), ...(part.exUnit as Doc) }
  const turned = convertStateUnit(asState({ ...S, ...none, ...part, exUnit, unit: from }), otherUnit(from))
  const own = Object.fromEntries(Object.keys(part).map(field => [field, (turned as Doc)[field]]))
  return splitProfile(own).find(x => x.kind === r.kind && x.id === r.id)?.data
}

/** A record this device now has at `version`, for the pulls still under way (ctx.settled). */
export function noteSettled(ctx: Ctx, { kind, id }: Pick<SyncedRecord, 'kind' | 'id'>, version: number) {
  const key = keyOf(kind, id)
  for (const pull of ctx.settled) pull.set(key, Math.max(pull.get(key) ?? 0, version))
}

// Records written on the server since the last pull, taken into this copy. False when the answer
// came for an account or a server this device has left.
//
// A push does not wait for a pull under way, and makes one of its own when a change lost (sendBatch), so this
// answer can be older than what the device has by the time it is here (#435). Left out then: what a pull that
// landed meanwhile had already read (up to the cursor), and a record it brought or a push settled at a later
// version, a deletion included. Only against this pull's own time: a server put back from a backup counts its
// versions from a lower number again, and its records are to be taken.
export async function pullRecords(ctx: Ctx, tok: Session) {
  const r = loadRecs(ctx)
  noteUntimed(ctx, r)
  const settled = new Map<string, number>()
  const askedAt = serverNow(ctx)
  const asked = r.heard
  let pages: Pages | null
  ctx.settled.add(settled)
  try {
    pages = await readWhole(ctx, tok, r, asked)
  } finally {
    ctx.settled.delete(settled)
  }
  if (!pages) return false
  const { read } = pages
  let { since } = pages
  // The first pull on this device for this account: the server's records win, and what only
  // this copy has goes up after. (With a batch sent, there was one, and the server was empty.)
  const adopt = neverSynced(r)
  // Unless another request has heard more of the server meanwhile: then that one saw to it.
  const first = r.heard?.start === asked?.start
  // This answer is from before that, of a server that may have been put back since: it says nothing any more.
  if (!first && pages.start !== r.heard?.start) return pullRecords(ctx, tok)
  if (pages.anew) r.cursor = 0
  const putBack = first && !adopt && sendBack(ctx, r, pages)
  const got = putBack ? read : notHadYet(pages, r, settled)
  for (const x of got) noteSettled(ctx, x, x.version)
  ctx.lastCheck = Date.now()
  reached(ctx)
  if (got.length) {
    const S = ctx.get().S
    const { base, unit } = followSwitch(ctx, r, got, unitChosenAt(r, S))
    const out = applyPulled(base, r.known, inOurUnit(base, readableRecords(ctx, got), unit), {
      adopt,
      defaults: DEF,
      inflight: r.inflight,
      edits: r.edits,
      askedAt
    })
    r.inflight = out.inflight
    // The server has the unit chosen here already, by an earlier switch there: one between the two must not win,
    // so the unit goes along with when it was chosen (unitSet).
    const chosen = r.edits?.[UNIT]
    if (out.edits[UNIT_SET] && chosen) out.edits[UNIT] ??= chosen
    takeRecords(ctx, base, out)
    if (out.held !== null) since = Math.min(since, out.held - 1)
  }
  r.cursor = Math.max(r.cursor, since)
  if (first) noteAllRead(r, pages)
  saveRecs(ctx)
  return true
}

// What is left of `read` for this copy to take in.
function notHadYet({ read, anew }: Pages, r: Recs, settled: ReadonlyMap<string, number>) {
  // An older version than this device knows is of a server that was put back before it said so: left as it is here.
  const least = (key: string) => Math.max(settled.get(key) ?? 0, anew ? (r.known[key]?.v ?? 0) : 0)
  return read.filter(x => x.seq > r.cursor && x.version >= least(keyOf(x.kind, x.id)))
}

function noteAllRead(r: Recs, { start, since, now, putBackTo }: Pages) {
  if (start) r.heard = heardAll(r.heard, start, since, now)
  // What the server turned out to have as well does not go back.
  if (putBackTo !== null) r.back = r.back?.filter(key => (r.edits?.[key]?.at ?? DEFAULT_AT) !== DEFAULT_AT)
}

/** What a pull read, page by page. */
interface Pages {
  read: SyncedRecord[]
  since: number
  /** The server's start and clock in the last page. */
  start: string | null
  now: number
  /** The server was put back since what this device heard (PullAnswer): then everything was read. */
  putBackTo: number | null
  /** Everything was read, for the first time that the server says which start of it this is. */
  anew: boolean
}
// Every record written after `since`; null when the answer came for an account or a server this device has left. A
// server that was put back meanwhile, also between two pages, is read from the start. So is one that says for the first
// time which start of it this is: put back before that, it may have written records below this device's cursor.
async function readPages(ctx: Ctx, tok: Session, since: number, heard?: Heard): Promise<Pages | null> {
  let read: SyncedRecord[] = []
  let putBackTo: number | null = null
  let anew = false
  for (;;) {
    const res = await timed(ctx, () => pullPage(since, heard))
    if (!isCurrent(ctx, tok)) return null
    if (typeof res.putBackTo === 'number') {
      putBackTo = Math.min(putBackTo ?? res.putBackTo, res.putBackTo)
      read = []
      since = 0
      heard = undefined
      anew = false
      continue
    }
    if (!heard && res.start && since > 0) {
      anew = true
      since = 0
      heard = heardAll(undefined, res.start, 0, 0)
      continue
    }
    read.push(...(res.records || []))
    since = res.cursor
    const now = typeof res.now === 'number' ? res.now : serverNow(ctx)
    if (!res.more) return { read, since, start: res.start ?? null, now, putBackTo, anew }
    if (res.start) heard = heardAll(heard, res.start, since, now)
  }
}

// What was written since the last pull. A unit without how it was switched was read between the two writes of one chosen by a
// backup, or by an app from before the server switched: asked once more then.
async function readWhole(ctx: Ctx, tok: Session, r: Recs, heard?: Heard): Promise<Pages | null> {
  const ask = () => readPages(ctx, tok, r.cursor, heard)
  const pages = await ask()
  if (!pages || neverSynced(r) || !switchToFollow(ctx.get().S, pages.read)) return pages
  return latestOf(pages.read).has(UNIT_SET) ? pages : ask()
}

// When the server was put back to an earlier backup, `read` is all it holds by now: this copy is what is to go there,
// where it is the later one (lib/put-back.ts). A batch without an answer is in it, and goes no further as it was.
// Stopped before this is saved, the next pull finds the same again. False when it was not put back.
function sendBack(ctx: Ctx, r: Recs, { read, putBackTo }: Pages): boolean {
  const { heard } = r
  if (putBackTo === null || !heard) return false
  const S = ctx.get().S
  const { known, edits, back } = afterPutBack(S, r, checkRecords(read).records, {
    heard,
    putBackTo,
    defaults: DEF,
    // Switched there since: this copy follows, and has no unit to send back.
    theirs: switchToFollow(S, read, unitChosenAt(r, S) ?? heard.at) ? UNIT_SETTINGS : new Set()
  })
  // With what an earlier restore still has to go back.
  const names = [...new Set([...(r.back ?? []), ...back])]
  Object.assign(r, { known, edits, back: names, inflight: null, cursor: 0 })
  delete r.heard // it was about what is gone
  return true
}

// Before the records a pull brought (`got`) are taken in, a switch of the unit among them is carried out on what only this
// device has: its unsent edits and the running workout (`base`). The rest of the copy goes over with them, to what the
// server made of it. When the switch changed only the label, the numbers stay. `chosen`: as in switchToFollow.
export function followSwitch(ctx: Ctx, r: Recs, got: SyncedRecord[], chosen?: number) {
  const S = ctx.get().S
  const unit = switchToFollow(S, got, chosen)
  const base = !unit ? S : unit.convert ? convertStateUnit(S, unit.to) : { ...S, unit: unit.to }
  if (base !== S) Object.assign(r, afterSwitch(S, base, { known: r.known, edits: r.edits ?? {} }))
  return { base, unit: unit ?? undefined }
}

// Every record the server holds or held (a deleted one stays there as deleted), and the cursor after them.
const everyRecord = (ctx: Ctx, tok: Session) => readPages(ctx, tok, 0)

/** Whether the server never heard of a record it once had (`then`), going by what it has by now: it was made anew, or
    put back from a backup, and has moved on since. Asked only when one is missing. */
export async function serverLost(ctx: Ctx, tok: Session, now: Known, then: Known): Promise<boolean> {
  const missing = Object.keys(then).filter(key => !now[key] && then[key]?.v)
  if (!missing.length) return false
  const all = await everyRecord(ctx, tok)
  const there = new Set(all?.read.map(x => keyOf(x.kind, x.id)))
  return missing.some(key => !there.has(key))
}

// The server's whole profile, from every record it holds: { state (null when it has none),
// rev (the cursor), known, take }. take() makes it what this device last agreed with the
// server, so the next push sends exactly how this copy differs from it (deletions included): saved with the
// copy it is for (saveTaken).
// null when the answer came for an account or a server this device has left.
export async function serverDoc(ctx: Ctx, tok: Session): Promise<ServerDoc | null> {
  const all = await everyRecord(ctx, tok)
  if (!all) return null
  const { since, start, now } = all
  const read = readableRecords(ctx, all.read)
  const { S: theirs } = fromRecords(read)
  // With what is still in the unit before the last switch converted.
  const records = theirs ? inOurUnit(asState(Object.assign(clone(DEF), theirs)), read) : read
  const { S, known, edits } = fromRecords(records)
  const take = () => {
    const r = takeKnown(ctx, known, since)
    if (start) r.heard = heardAll(undefined, start, since, now)
    if (r.edits) r.edits = { ...edits, ...r.edits } // or it is told from when the copy last changed (noteUntimed)
  }
  return { state: S, rev: since, known, take }
}
