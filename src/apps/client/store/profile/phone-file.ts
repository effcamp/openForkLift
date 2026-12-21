import { readHealth, syncHealth } from '../../lib/health-sync.ts'
import { MOBILE, nativeLoad, nativeSave, readJsonFile, syncReminder, writeJsonFile } from '../../lib/mobile.ts'
import { type Pairing } from '../../lib/remote.ts'
import { setAsideText } from '../../lib/set-aside.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone } from './defaults.ts'
import { markOwed } from './owed.ts'
import { changedAt, noteChange } from './records.ts'
import { live, persist, stopTimer } from './saving.ts'
import { readable, tellSetAside } from './set-aside.ts'
import { ownerNow, readOwner } from './storage.ts'
import { type User } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'

// Mobile build: whose copy the file mirror (lib/mobile.ts, opengym-state.json) holds, and which
// one — { owner, ts }, written after it (saveMirror). A device fact, so never inside S.
export const MIRROR_OWNER_FILE = 'opengym-state-owner.json'

// Mobile build: the file mirror, and beside it whose copy it is and which one (its `_ts`) —
// restoreFromMirror takes the file back only for that account, and only while the two agree,
// so a mirror write that failed, or a kill between the two writes, leaves a file that is never
// taken. One write at a time, each of the copy in the store when its turn comes: a slow write
// can never land after a later one.
export function saveMirror(ctx: Ctx) {
  return (ctx.mirrorQ = ctx.mirrorQ
    .then(async () => {
      const S = live(ctx)
      const owner = readOwner() // unknown: the file is then nobody's
      await nativeSave(S)
      await writeJsonFile(MIRROR_OWNER_FILE, { owner, ts: S._ts || 0 })
    })
    .catch(() => {}))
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
// only the copy the owner file says was written (saveMirror): one another account left there,
// or one the file never finished replacing, is not this account's latest — taken, it used to
// be pushed into whichever account was paired now. And it goes without the revision storage
// quotes, so the pull merges it with the server's copy (its first-sync path): the file can
// still hold a copy the server has since moved past, and a merge brings back at most what was
// deleted meanwhile, where a push with a matching baseRev dropped the other side's work.
export async function restoreFromMirror(ctx: Ctx, remote: Pairing | null | undefined) {
  // The paired account, also when the owner's name went along with the WebView's storage.
  const who = (remote?.user as User | null | undefined)?.id || null
  const saved = (await nativeLoad(unreadFile(ctx, who || ownerNow()))) as Partial<State> | null
  if (!saved || (saved._ts || 0) <= (ctx.get().S._ts || 0)) return
  const of = (await readJsonFile(MIRROR_OWNER_FILE)) as MirrorOwner | null
  const owner = readOwner() // null when it was evicted along with the copy
  if (!who || (owner && owner !== who) || !isWhole(of, who, saved)) return
  try {
    if (!owner) localStorage.setItem('gym_owner', who)
  } catch {
    /* setUser writes it again */
  }
  ctx.seenOwner = readOwner()
  takeMirror(ctx, saved)
  markOwed(ctx, true)
}

interface MirrorOwner {
  owner?: string | null
  ts?: number
}

/** The owner file says this copy was written, all of it, for this account. */
function isWhole(of: MirrorOwner | null, who: string, saved: Partial<State>) {
  return of?.owner === who && of.ts === (saved._ts || 0)
}

/** The file's copy in place of the one here, with the stamp it came with: what differs was edited here, no
    later than that, and localStorage lost it. */
export function takeMirror(ctx: Ctx, saved: Partial<State>) {
  const prev = ctx.get().S
  persist(ctx, asState(sanitizeAccent(Object.assign(clone(DEF), readable(ctx, saved, 'file')))), false, false)
  noteChange(ctx, prev, ctx.get().S, { at: changedAt(ctx) })
}

// The copy as it is now, on disk: the file mirror on a phone (written at once, not after the
// usual wait), localStorage everywhere (persist writes it on every change). What hands a change
// over from somewhere that keeps its own copy until told (the watch's and the Live Activity's
// queues) waits for this before it lets go of it.
export function saveNow(ctx: Ctx) {
  return MOBILE ? (nativePersist(ctx, true) ?? Promise.resolve()) : Promise.resolve()
}
