import { t } from '@forklift/core/i18n'
import { unsettled } from '../../lib/edit-times.ts'
import { patchProfile } from '../../lib/profile-records.ts'
import { drop, editOf, keyOf, localRecords } from '../../lib/record-sync.ts'
import { readStored } from '../../lib/stored.ts'
import { setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { carryActive } from './merging.ts'
import { loadRecs, neverSynced, putRecs, saveEdits } from './records.ts'
import { persist, stopTimer } from './saving.ts'
import { say } from './say.ts'
import { newSession } from './session.ts'
import {
  KEY,
  RECORDS_KEY,
  parseStored,
  readAdopt,
  readOwner,
  readWid,
  readWidLine,
  readWidOwner,
  storedOwed,
  userShape
} from './storage.ts'
import { type Recs } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { registerExerciseAliases } from '@forklift/core/exercise-aliases'
import { registerCustom } from '@forklift/core/exercises'
import { type State } from '@forklift/core/model'
import { mergeStates } from '@forklift/core/sync-merge'
import { convertStateUnit } from '@forklift/core/units'

/* Two tabs of one browser share the saved copy, and each writes its own copy over it whole. A
   change one tab saved and had not pushed (offline, the server down, a guest who never pushes)
   was gone as soon as the other tab saved anything, or the closed tab's finished workout was:
   no trace in storage, on the server or in the count of changes owed. And a second tab's pull
   wrote its `active: null` over the workout running in the first. So every write of the saved
   copy carries a write id (WID_KEY). A tab that finds another tab's write there joins that copy
   into its own first, the way two devices merge (joinSaved), and a tab told of one by the
   browser (the storage event below) takes it into memory straight away. The running workout
   belongs to the browser, not the tab: it is the saved copy's unless this change touched it. */
export function sameCopy(a: State, b: State) {
  return JSON.stringify({ ...a, _ts: 0 }) === JSON.stringify({ ...b, _ts: 0 })
}

// The saved copy is the one this tab may join: written under the owner this tab holds. QA
// 2026-10-06: a sign-out (or another account signing in) wrote its wiped copy while the owner
// key still named the previous account, a second tab joined its whole in-memory copy into it,
// and the next guest, or the next profile created there, got the previous account's history.
export function savedIsMine(ctx: Ctx) {
  if (readOwner() !== ctx.seenOwner) return false
  const tag = readWidOwner()
  return tag === null || tag === (ctx.seenOwner || '')
}

export function readSaved() {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? asState(Object.assign(clone(DEF), JSON.parse(raw) as Record<string, unknown>)) : null
  } catch {
    return null
  }
}

// Another tab's copy joined into `mine`; `touched` when this change set the running workout.
export function joinTabs(mine: State, theirs: State, touched: boolean) {
  const merged = asState(Object.assign(clone(DEF), mergeStates(mine, theirs)))
  merged.active = touched ? carryActive(mine, merged) : carryActive(theirs, merged)
  return merged
}

// `S` with what another tab saved since this one last read or wrote the copy; null when there is
// nothing to join (the same write, no saved copy, or a copy another account's sign-in replaced).
export function joinSaved(ctx: Ctx, S: State, prev: State | undefined) {
  if (readWid() === ctx.seenWid || !savedIsMine(ctx)) return null
  const theirs = readSaved()
  if (!theirs) return null
  const touched = JSON.stringify(prev?.active ?? null) !== JSON.stringify(S?.active ?? null)
  const merged = joinTabs(S, theirs, touched)
  return sameCopy(merged, S) ? null : merged
}

// Another tab saved: this one takes that copy at once, with where it stands with the server (its
// marker and dirty flag), so it shows it and never writes over it (syncFromSaved). With a change here
// that storage refused, or that the other tab had not seen when it saved, the two are joined instead,
// saved and pushed like any change.
// A tab the owner changed under takes the new owner's saved copy as it is, with where it stands
// with the server: it has no changes of its own to join, only the previous owner's copy, or a
// guest's, which must not go into it.
export function takeSaved(ctx: Ctx) {
  if (!ctx.handedOver) return false
  // Only a copy known to be written under the new owner: one saved before the owner was
  // recorded beside it is most likely the guest's copy the sign-in is still asking about.
  if (readOwner() !== ctx.seenOwner || readWidOwner() !== (ctx.seenOwner || '')) return false
  const theirs = readSaved()
  if (!theirs) return false
  const S = sanitizeAccent(theirs)
  ctx.seenWid = readWid()
  ctx.handedOver = false
  ctx.meta.set(S, { owed: storedOwed() })
  registerCustom(S.customEx)
  registerExerciseAliases(S.exAliases, S.exShownName)
  ctx.set({ S })
  followSignIn(ctx)
  return true
}

// A tab signed out, or a guest's, whose browser another tab signed in: once that sign-in is
// settled (its question answered, its copy saved under the account and in step with a revision),
// this tab is signed in too, as a tab opened now would be. The session cookie is the browser's.
// A guest's workout carried into the account shows here again.
export function followSignIn(ctx: Ctx) {
  if (ctx.get()?.user || ctx.handedOver) return false
  const owner = readOwner()
  if (!owner || owner !== ctx.seenOwner || readWidOwner() !== owner || readWid() !== ctx.seenWid) return false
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
  ctx.set({ user: u })
  newSession(ctx)
  setSync(ctx, { held: false })
  return true
}

// The answered sign-in's copy saved under its account once, whatever the answer did: an answer
// that changed nothing here ("Add them" with nothing to add, a profile with no copy yet) wrote
// no save, and another tab waited on one (takeSaved).
export function claimSaved(ctx: Ctx) {
  const u = ctx.get().user
  if (u && readOwner() === u.id && readWidOwner() !== u.id) persist(ctx, ctx.get().S, false, false)
}

// Where the sync stands beside the other tab's copy, as saved; null, with this tab's own (`own`) back in its place,
// when that says nothing of the copy: nothing from the server in it yet, or saved beside another copy.
function savedRecs(ctx: Ctx, own: Recs): Recs | null {
  const wasUnsaved = ctx.recsUnsaved
  ctx.recsUnsaved = false
  const r = loadRecs(ctx)
  const apart = !!r.wid && !readWidLine().includes(r.wid)
  if (r.server === own.server && !neverSynced(r) && !apart) return r
  if (r.server === own.server) putRecs(r, own)
  else ctx.recs = own
  ctx.recsUnsaved = wasUnsaved
  return null
}

// The other tab's copy with what this one edited and the server has not settled put onto it, each edit still with
// its own time and on the version it was made on, so that the server weighs it against what the other tab knows
// of the record by now. One edited later in the other tab stays as that one left it. False when one of the two has
// nothing from the server yet: then the copies are joined.
function takeWithOwnEdits(ctx: Ctx, mine: State, theirs: State): boolean {
  const own = ctx.recs && { ...ctx.recs }
  if (!own || own.owner !== ctx.get().user?.id || neverSynced(own)) return false
  const r = savedRecs(ctx, own)
  if (!r) return false
  const there = localRecords(theirs, r.known)
  const edits = unsettled(mine, own.known, own.edits ?? {}).filter(({ key, edit }) => {
    const e = editOf(r.edits ?? {}, key, there.get(key))
    return !e || e.at < edit.at
  })
  const unit = (edits.some(e => e.key === 'setting:unit') ? mine : theirs).unit || 'kg'
  const converted = localRecords(convertStateUnit(mine, unit), own.known)
  const known = { ...r.known }
  const noted = { ...r.edits }
  // Of those on their way, the ones sent as they were before the edit here.
  const older = (key: string, at: number) => r.inflight?.some(c => keyOf(c.kind, c.id) === key && c.at < at)
  for (const { key, edit, base, patch } of edits) {
    if (base) known[key] = base
    else drop(known, key)
    const l = converted.get(key)
    if (l) patch.data = l.data
    noted[key] = { ...edit, h: l?.h ?? '', ...(older(key, edit.at) ? { again: true } : {}) }
  }
  const patches = edits.map(e => e.patch)
  const to = convertStateUnit(theirs, unit)
  const S = asState(
    Object.assign(
      clone(DEF),
      patchProfile(to, patches, (kind, id) => known[keyOf(kind, id)]?.o)
    )
  )
  S.active = carryActive(theirs, S)
  r.known = known
  r.edits = noted
  if (sameCopy(S, theirs)) showSaved(ctx, S, theirs, mine)
  else persist(ctx, S, true, true, false)
  saveEdits(ctx)
  return true
}

/** The other tab's copy, as saved, in place of this one's, with where it stands with the server. */
function showSaved(ctx: Ctx, S: State, theirs: State, mine: State) {
  S._ts = Math.max(Number(theirs._ts) || 0, Number(mine._ts) || 0)
  ctx.meta.set(S, { owed: storedOwed() })
  registerCustom(S.customEx)
  registerExerciseAliases(S.exAliases, S.exShownName)
  ctx.set({ S })
}

export function syncFromSaved(ctx: Ctx) {
  if (ctx.sandbox) return
  if (ctx.handedOver) {
    takeSaved(ctx)
    return
  }
  const wid = readWid()
  const seen = ctx.seenWid
  if (wid === seen || !savedIsMine(ctx)) return
  const theirs = readSaved()
  if (!theirs) return
  const mine = ctx.get().S
  ctx.seenWid = wid
  const line = readWidLine()
  // Made on top of all this tab has, the other tab's copy is the later one. Joined like two devices' copies,
  // what the other tab had just pulled lost to the older copy here.
  const onTop = !ctx.storeLag && seen !== null && line.includes(seen)
  if (!onTop && line.length && takeWithOwnEdits(ctx, mine, theirs)) return
  const merged = onTop ? theirs : joinTabs(mine, theirs, false)
  if (sameCopy(merged, theirs)) {
    if (!sameCopy(theirs, mine)) showSaved(ctx, merged, theirs, mine)
    return
  }
  // Saved, or each tab would go on sending its own copy: not to a tab of an older version of the app, which
  // joins every copy it hears of and would answer this one with its own.
  if (!line.length && sameCopy(merged, mine)) return
  persist(ctx, merged, true, true, false) // each tab notes its own edits
}

// The owner check in setUser only runs in the tab that signs in. Another tab of the same
// browser still holding the previous profile, or a guest's copy, would keep writing it over the
// shared copy and push it under the new session's cookie, or join it into the new owner's copy
// the moment that one is saved (QA 2026-10-06: a guest tab left open put its workout, routine
// and default settings into the account after "Keep profile as is"). So any tab whose owner
// changes under it drops what it holds, signed in or not, and takes the new owner's copy as it
// is once that is saved (takeSaved); until then it writes nothing (refuseStale). Whoever signs in
// there passes the same check. The owner key goes first on both a sign-in and a sign-out, so
// this runs before the new owner's copy reaches this tab.
export function ownerChanged(ctx: Ctx) {
  const owner = readOwner()
  if (owner === ctx.seenOwner) return
  if (ctx.sandbox) ctx.get().leaveTourSandbox()
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  // A guest's workout running here went along with the sign-in in the other tab (it joined this
  // browser's saved copy first, setUser), and this tab shows it again once that tab is done
  // (followSignIn). Said, so a workout that leaves the screen mid-set is not taken for lost; only
  // where the workout is on screen (a tab on Stats never showed it), and it goes on right here.
  if (!ctx.seenOwner && owner && ctx.get().S.active && /^#\/workout(?:[/?]|$)/.test(location.hash || '')) {
    say(t('Signed in from another tab. Your workout came along, keep going here.'))
  }
  const S = freshState()
  ctx.meta.set(S, { owed: false })
  ctx.seenWid = readWid()
  ctx.seenOwner = owner
  ctx.handedOver = true
  const user = ctx.get().user
  ctx.set({ ...(user && user.id !== owner ? { user: null } : {}), S })
  // The copy in memory is no longer the one the requests in flight were made for.
  newSession(ctx)
  takeSaved(ctx)
}
