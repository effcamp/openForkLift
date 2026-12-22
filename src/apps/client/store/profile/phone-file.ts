import { readHealth, syncHealth } from '../../lib/health-sync.ts'
import { MOBILE, nativeLoad, nativeSave, readJsonFile, saveJsonFile, syncReminder } from '../../lib/mobile.ts'
import { inNewDays, recsInNewDays } from '../../lib/new-days.ts'
import { type Pairing } from '../../lib/remote.ts'
import { patchProfile, type Kind } from '../../lib/profile-records.ts'
import { DEFAULT_AT, isDefault, keyOf, localRecords, type Known } from '../../lib/record-sync.ts'
import { type Broken } from '../../lib/saved-data.ts'
import { setAsideText } from '../../lib/set-aside.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, hasData } from './defaults.ts'
import { recsAfterMending } from './loading.ts'
import { inUnitWith } from './own-edits.ts'
import { markOwed } from './owed.ts'
import { changedAt, loadRecs, neverSynced, noteChange, otherUnit, putRecs, saveRecs } from './records.ts'
import { live, persist, stopTimer, tellUnsaved } from './saving.ts'
import { checked, tellSetAside } from './set-aside.ts'
import { ownerNow, readAdopt, readOwner, recsShape } from './storage.ts'
import { type Recs, type User } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'
import * as z from 'zod/mini'

// Mobile build: whose copy the file mirror (lib/mobile.ts, opengym-state.json) holds, and which
// one — { owner, ts, before }, written before it (saveMirror). A device fact, so never inside S.
export const MIRROR_OWNER_FILE = 'opengym-state-owner.json'

// Mobile build: the file mirror, and beside it whose copy it is and which one (its `_ts`):
// restoreFromMirror takes the file back only for that account. The owner file goes first and names
// the copy that is there already too (`before`), so at every moment, a failed move or a kill
// included, it names the copy that is in the file. One write at a time, each of the copy in the
// store when its turn comes: a slow write can never land after a later one.
//
// False when it could not be saved: the last good file stays, and is still known as this account's.
// The app goes on in memory and says so (tellUnsaved), and the next change tries again.
export function saveMirror(ctx: Ctx): Promise<boolean> {
  return (ctx.mirrorQ = ctx.mirrorQ
    .then(async () => {
      const before = ctx.inFile === undefined ? await copyInFile() : ctx.inFile
      const S = live(ctx)
      const sync = recsBeside(ctx)
      // Without an owner the file is nobody's. Nor is it the account's while a sign-in still asks what becomes of the
      // copy that was here: taken back as its own, that would delete all the server has and it lacks (#502).
      const asked = readAdopt()
      const owner = asked && !asked.rejoined ? null : readOwner()
      const now: FileCopy = { owner, ts: S._ts || 0, ...(sync && { sync }) }
      ctx.inFile = undefined // until both are written
      let saved = (await saveJsonFile(MIRROR_OWNER_FILE, { ...now, before })) && (await nativeSave(S))
      // A pull leaves the stamp as it is: with one stamp for both, it is said now that this is the one.
      if (saved && before?.ts === now.ts) saved = await saveJsonFile(MIRROR_OWNER_FILE, now)
      if (saved) ctx.inFile = now
      return saved
    })
    .catch(() => false)
    .then(saved => {
      tellUnsaved(ctx, !saved)
      return saved
    }))
}

/** One copy of the file, as the owner file names it. */
export interface FileCopy {
  owner: string | null
  ts: number
  /** Where it stands with the server, when localStorage could not keep that (recsBeside). */
  sync?: unknown
}
type OwnerFile = FileCopy & { before?: FileCopy | null }

async function copyInFile(): Promise<FileCopy | null> {
  const file = await nativeLoad()
  return file && namedCopy((await readJsonFile(MIRROR_OWNER_FILE)) as OwnerFile | null, file)
}

/** Which of the copies the owner file names this one is; null for none, and then it is nobody's. */
function namedCopy(of: OwnerFile | null, file: { _ts?: unknown }): FileCopy | null {
  const [copy, other] = [of, of?.before].filter(c => c?.ts === (Number(file._ts) || 0))
  if (!copy) return null
  const { owner, ts, sync } = copy
  if (!other) return { owner, ts, sync }
  // Both have this stamp: it is not known which it is, so what the sync knew of one is not taken for the other's.
  return other.owner === owner ? { owner, ts } : null
}

// What the sync knows of the copy in memory, when localStorage has no room for it (#453): beside the file, or the
// next start would take what was only pulled since for edits made here.
function recsBeside({ recs, recsUnsaved }: Ctx): Recs | null {
  return recsUnsaved && recs && !recs.ahead ? clone(recs) : null
}

// Mobile build: mirror the state into a file in the app's data directory (survives WebView
// storage eviction) and keep the native reminder schedule in step with the weekly plan.
// `now` skips the wait and returns the write, for a copy that replaced the last one wholesale.
export function nativePersist(ctx: Ctx, now = false) {
  stopTimer(ctx.saveTm)
  ctx.saveTm = null
  const write = () => {
    ctx.saveTm = null
    void syncReminder(live(ctx))
    syncHealth(live(ctx)).catch(() => {})
    readHealth(() => live(ctx)).catch(() => {})
    return saveMirror(ctx)
  }
  if (now) return write()
  ctx.saveTm = setTimeout(() => void write(), 800)
  return null
}

// What to do with a file that does not read as one: kept aside, under its owner.
export function unreadFile(ctx: Ctx, owner: string) {
  return (text: string) => {
    if (setAsideText(text, owner)) tellSetAside(ctx, 1)
  }
}

// The file mirror is the durable copy: WebView storage can be evicted while the files
// directory survives. A mirror newer than what localStorage holds is a change this phone made
// and may not have sent — it is taken, and owed. Only the paired account's own, though, and
// only a copy the owner file names as this account's (saveMirror): one another account left
// there is not — taken, it used to be pushed into whichever account was paired now. And it goes
// without the revision storage
// quotes, so the pull merges it with the server's copy (its first-sync path): the file can
// still hold a copy the server has since moved past, and a merge brings back at most what was
// deleted meanwhile, where a push with a matching baseRev dropped the other side's work. True when it was taken.
export async function restoreFromMirror(ctx: Ctx, remote: Pairing | null | undefined): Promise<boolean> {
  // The paired account, also when the owner's name went along with the WebView's storage.
  const who = (remote?.user as User | null | undefined)?.id || null
  const saved = (await nativeLoad(unreadFile(ctx, who || ownerNow()))) as Partial<State> | null
  const { S } = ctx.get()
  if (!saved || (saved._ts || 0) <= (S._ts || 0)) return false
  // An emptied one (a sign-out leaves it) carries the time it was emptied at, later than any copy that was only pulled
  // since. Taken, it would delete all that the server has (#502). A new account's first workout is still taken.
  if (!hasData(saved) && (hasData(S) || !saved.active)) return false
  const copy = namedCopy((await readJsonFile(MIRROR_OWNER_FILE)) as OwnerFile | null, saved)
  const owner = readOwner() // null when it was evicted along with the copy
  if (!who || (owner && owner !== who) || copy?.owner !== who) return false
  try {
    if (!owner) localStorage.setItem('gym_owner', who)
  } catch {
    /* setUser writes it again */
  }
  ctx.seenOwner = readOwner()
  takeMirror(ctx, saved, copy.sync)
  markOwed(ctx, true)
  return true
}

/** The file's copy in place of the one here, with the stamp it came with: what differs was edited here, no
    later than that, and localStorage lost it. Unless the file says itself what of it is still to go (`sync`). */
export function takeMirror(ctx: Ctx, saved: Partial<State>, sync?: unknown) {
  const prev = ctx.get().S
  const { state, broken } = checked(ctx, saved, 'file')
  const file = inNewDays(asState(sanitizeAccent(Object.assign(clone(DEF), state))))
  const { S, rest } = broken.length ? mendFile(ctx, prev, file, { saved, broken }) : { S: file, rest: [] }
  persist(ctx, S, false, false)
  if (!broken.length && goesOnFrom(ctx, saved, sync)) return
  noteChange(ctx, prev, ctx.get().S, { at: changedAt(ctx) })
  if (rest.length) noteLeftOvers(ctx, rest)
}

function goesOnFrom(ctx: Ctx, saved: Partial<State>, sync: unknown): boolean {
  if (!ctx.get().user || !z.safeParse(recsShape, sync).success) return false
  const recs = recsInNewDays(saved, sync as Recs)
  const r = loadRecs(ctx, true)
  if (recs.owner !== r.owner || recs.server !== r.server) return false
  putRecs(r, recs)
  saveRecs(ctx)
  return true
}

// The file's copy where some of it could not be read (#452). That is no edit, and no deletion: each record that lost
// something stays as the copy here (`prev`) has it, with what the sync knows and noted of it. The others (`rest`)
// are treated as one broken in localStorage is (mendRecords), and come back from the server. What the sync
// knows goes first: stopped before the copy is saved, the next start takes the same file again.
function mendFile(ctx: Ctx, prev: State, file: State, was: { saved: Partial<State>; broken: Broken[] }) {
  const { saved, broken } = was
  const r = ctx.get().user ? loadRecs(ctx, true) : null
  const known = r?.known ?? {}
  if (broken.some(b => b.key === 'setting:unit')) file.unit = unitOfFile(prev, file)
  // In a list, each goes where the broken one stood.
  const places = localRecords(saved, known)
  const placeOf = (kind: Kind, id: string) => places.get(keyOf(kind, id))?.ord
  const here = stillHere(inUnitWith(prev, file), file, broken, known)
  const S = asState(
    patchProfile(
      file,
      here.map(l => ({ ...l, ord: placeOf(l.kind, l.id) ?? l.ord })),
      placeOf
    )
  )
  const taken = new Set(here.map(l => keyOf(l.kind, l.id)))
  const rest = broken.filter(b => !b.whole && !taken.has(b.key))
  if (!r || neverSynced(r) || !rest.length) return { S, rest }
  const mended = recsAfterMending(S, r, rest)
  putRecs(r, mended.recs)
  saveRecs(ctx)
  return { S: mended.S, rest }
}

// The unit the file's numbers are in when it does not say: the one here, or the other after a switch since.
function unitOfFile(prev: State, file: State) {
  const unit = prev.unit || 'kg'
  return (Number(file.unitSet?.at) || 0) > (prev.unitSet?.at || 0) ? otherUnit(unit) : unit
}

/** The records of `prev` that stand in for those of the file that lost something. Of a whole list that is gone, or
    one with a row that lost its name too ('#3', its place), that is every record the file does not hold. */
function stillHere(prev: State, file: State, broken: Broken[], known: Known) {
  const mine = localRecords(prev, known)
  const there = localRecords(file, known)
  // Rows of one name are told apart by their order, so with one gone the others have another name: all of them are
  // taken from here, or none.
  const renamed = new Set(broken.filter(b => !b.whole && b.gone && !b.lost).map(b => b.key))
  const all = [...renamed].every(key => mine.has(key))
  // One that was only mended is taken from the file: it is the later one.
  const named = new Set(broken.filter(b => (renamed.has(b.key) ? all : b.lost)).map(b => b.key))
  const lists = broken.filter(b => b.whole || /^\w+:#\d+$/.test(b.key)).map(b => b.key.replace(/#\d+$/, ''))
  return [...mine]
    .filter(([key]) => named.has(key) || (!there.has(key) && lists.some(of => key.startsWith(of))))
    .filter(([key, l]) => !isDefault(l, known[key], DEF)) // never chosen here: what is left in the file says more
    .map(([, l]) => l)
}

// What is left of a record that nothing here knew of. The server may have all of it, so it goes there as no edit: it
// is written where there is none, and loses to any other.
function noteLeftOvers(ctx: Ctx, rest: Broken[]) {
  if (!ctx.get().user) return
  const r = loadRecs(ctx, true)
  for (const { key, lost, gone } of rest) {
    const e = r.edits?.[key]
    if (lost && !gone && e && !e.again) r.edits = { ...r.edits, [key]: { at: DEFAULT_AT, h: e.h } }
  }
  saveRecs(ctx)
}

// The copy as it is now, on disk: the file mirror on a phone (written at once, not after the
// usual wait), localStorage everywhere (persist writes it on every change). What hands a change
// over from somewhere that keeps its own copy until told (the watch's and the Live Activity's
// queues) waits for this before it lets go of it, and keeps it when this answers false: not saved.
export function saveNow(ctx: Ctx): Promise<boolean> {
  return (MOBILE && nativePersist(ctx, true)) || Promise.resolve(true)
}
