// What becomes of this device's copy at a sign-in (adoption.ts adoptProfile): one function per way it can go.
// Every way out answers the question (releaseAdopt) before the decision is written and pushed; only a server
// that could not be reached leaves it owed.
import { sanitizeAccent } from '@forklift/core/accent'
import { localExtras, mergeStates, type Doc, type LocalExtras } from '@forklift/core/sync-merge'
import { countPending, knownBesideUnread } from '../../lib/record-sync.ts'
import { adoptOwed, releaseAdopt, splitByPre } from './adoption.ts'
import { confirmed, failed, reached } from './connection.ts'
import type { Ctx } from './context.ts'
import { DEF, asState, clone, hasData } from './defaults.ts'
import { applyStash, keepDeviceCopy } from './kept.ts'
import { adopt, carryActive, mergeInto } from './merging.ts'
import { recordPull } from './push-pull.ts'
import { loadRecs, serverDoc } from './records.ts'
import { save } from './save.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent } from './session.ts'
import type { AdoptMark, AdoptResult, AskDeviceData, ServerDoc, Session } from './types.ts'

// An adoption another sign-in (or a sign-out, a new pairing) overtook: it answers nothing and
// leaves the hold, the mark and the copy to the session that follows (GHSA-656w-p99j-x8hf).
const STALE = Object.freeze({ adopted: false, added: false, stale: true })

/** One adoption under way. */
interface Adoption {
  ctx: Ctx
  tok: Session
  ask: AskDeviceData | null | undefined
  alwaysAsk: boolean
  /** The sign-in's mark (Device.adopt), when there is one. */
  mark: AdoptMark | null
  /** This copy already belongs to the account signing in. */
  sameAccount: boolean
  /** The question was put to the person. */
  asked: boolean
  /** The server's profile as last read, its `state` null when it has none. This device goes by it once the copy made
      of it is in place. */
  doc: ServerDoc | null
}

const gone = (a: Adoption) => !isCurrent(a.ctx, a.tok)

export async function runAdopt(
  ctx: Ctx,
  ask: AskDeviceData | null | undefined,
  { alwaysAsk = false }: { alwaysAsk?: boolean } = {},
  tok: Session = currentSession(ctx)
): Promise<AdoptResult> {
  if (ctx.pulling) await ctx.pulling
  if (!isCurrent(ctx, tok)) return STALE
  // An adoption resumed after a restart is the sign-in's own: whether this copy already belonged
  // to the account was decided then — boot's sign-in sees the owner that sign-in wrote.
  const mark = adoptOwed(ctx)
  const a: Adoption = {
    ctx,
    tok,
    ask,
    alwaysAsk: mark?.alwaysAsk ? true : alwaysAsk,
    mark,
    sameAccount: mark ? !!mark.rejoined : ctx.rejoined,
    asked: false,
    doc: null
  }
  const known = loadRecs(ctx)
  if (a.sameAccount && (known.cursor || Object.keys(known.known).length)) return rejoin(a)
  if (!(await readServer(a))) return STALE
  const state = a.doc?.state
  if (!state) return intoEmptyProfile(a)
  if (a.sameAccount) return mergeOwnCopy(a, state)
  return askAndTake(a, state)
}

// This copy already belongs to the account and has synced with this server before: a browser
// signed in again after its session ended, a phone paired again after its token was refused.
// What it changed since goes up and what the server has that it lacks comes down, record by
// record, as on any pull: there is nothing to ask about, and an entry deleted elsewhere
// meanwhile stays deleted.
async function rejoin(a: Adoption): Promise<AdoptResult> {
  const { ctx, tok } = a
  const r = loadRecs(ctx)
  const had = countPending(ctx.get().S, r.known, r.edits) > 0
  releaseAdopt(ctx)
  try {
    await recordPull(ctx, tok)
  } catch (e) {
    if (gone(a)) return STALE
    failed(ctx, e)
    throw e
  }
  if (gone(a)) return STALE
  await applyStash(ctx)
  return { adopted: true, added: false, merged: had }
}

// The server's copy. False when another sign-in overtook this one.
async function readServer(a: Adoption): Promise<boolean> {
  const { ctx, tok } = a
  let res
  try {
    res = await serverDoc(ctx, tok)
  } catch (e) {
    if (gone(a)) return false
    failed(ctx, e)
    // Nothing decided: with a sign-in that marked it, sync stays held and the next check asks
    // again (checkRev); a bare call has nothing to hold for.
    if (!a.mark) releaseAdopt(ctx)
    throw e // the caller's toast: sign-in needed the server anyway
  }
  if (gone(a) || !res) return false
  a.doc = res
  reached(ctx)
  return true
}

async function askAbout(a: Adoption, extras: LocalExtras): Promise<boolean> {
  const any = extras.workouts || extras.bodyweight || extras.customEx || extras.routines || extras.setup
  if (!any || typeof a.ask !== 'function') return false
  a.asked = true
  return !!(await a.ask(extras))
}

// The question can stay open for minutes: what is applied is the server's copy once it
// closes. Unreachable by then, the copy read before it stands: its cursor is older than
// the server's, so the next pull still brings in what changed.
async function reread(a: Adoption) {
  if (!a.asked) return
  try {
    const r = await serverDoc(a.ctx, a.tok)
    if (r?.state) a.doc = r
  } catch {
    /* the first read */
  }
}

// Puts a copy made of the server's in place, which is what this device agrees with it about from here. A setting the
// server holds and this app could not read has its default here, which is not to go over it.
function putInPlace({ ctx, doc }: Adoption, put: () => void) {
  doc?.take()
  put()
  const r = loadRecs(ctx)
  r.known = knownBesideUnread(ctx.get().S, r.known)
  save(ctx)
}

function takeServer(a: Adoption) {
  const { ctx, doc } = a
  const copy = asState(sanitizeAccent(Object.assign(clone(DEF), doc?.state)))
  copy.active = carryActive(ctx.get().S, copy)
  putInPlace(a, () => adopt(ctx, copy))
  confirmed(ctx)
}

// A copy made of both sides, saved and sent as how it differs from the server's records.
async function pushMerged(a: Adoption, merged: ReturnType<typeof asState>) {
  const { ctx } = a
  putInPlace(a, () => persist(ctx, merged, false))
  await ctx.get().pushState()
}

// A profile with no state yet takes this device's data as it is; with `alwaysAsk`, only after asking.
async function intoEmptyProfile(a: Adoption): Promise<AdoptResult> {
  const { ctx } = a
  const S0 = ctx.get().S
  const push = hasData(S0) && (!a.alwaysAsk || a.sameAccount || (await askAbout(a, localExtras(S0, null))))
  if (gone(a)) return STALE
  releaseAdopt(ctx)
  if (hasData(ctx.get().S) && !push) {
    if (a.asked) keepDeviceCopy(ctx)
    takeServer(a)
    await applyStash(ctx)
    return { adopted: true, added: false }
  }
  a.doc?.take() // nothing is there yet that this copy could lack
  if (push) {
    ctx.forceNext = true
    await ctx.get().pushState()
  } else confirmed(ctx)
  if (gone(a)) return STALE
  await applyStash(ctx)
  return { adopted: false, added: false }
}

// This copy already belongs to the account: a phone paired again after its token was
// refused, a browser signed in again after its session ended. It may hold days the server
// never saw — new workouts, but also edits to routines and settings, which the question
// of askAndTake never covered. Merged like a conflict between two devices (the union of entries,
// the later edit of each routine, the newer copy's settings) and pushed. Only a copy with
// nothing in it takes the server's as it is. (A copy that synced records here rejoins instead;
// this is one an older version kept, so all it holds counts as its own.)
async function mergeOwnCopy(a: Adoption, state: Doc): Promise<AdoptResult> {
  const { ctx } = a
  releaseAdopt(ctx)
  const S = ctx.get().S
  if (!hasData(S)) {
    takeServer(a)
    await applyStash(ctx)
    return { adopted: true, added: false, merged: false }
  }
  putInPlace(a, () => mergeInto(ctx, S, state))
  await ctx.get().pushState()
  if (gone(a)) return STALE
  await applyStash(ctx)
  return { adopted: true, added: false, merged: true }
}

// The question is about what this copy held when the sign-in began (the marker's `pre`). What
// was logged since — while an adoption that could not reach the server kept sync held — is
// this account's own already: never offered as "logged while signed out", never dropped by
// "Keep profile as is", but merged like any change of the account's.
async function askAndTake(a: Adoption, state: Doc): Promise<AdoptResult> {
  const { ctx } = a
  const pre = a.mark?.pre
  const S0 = ctx.get().S
  const keep = await askAbout(a, localExtras(pre ? splitByPre(S0, pre).before : S0, state))
  if (gone(a)) return STALE
  await reread(a)
  if (gone(a)) return STALE
  releaseAdopt(ctx)
  return keep ? addDeviceData(a, a.doc?.state ?? state) : profileAsIs(a, pre)
}

// "Add them": this device's entries into the profile, the profile's settings and plan first.
async function addDeviceData(a: Adoption, theirs: Doc): Promise<AdoptResult> {
  const { ctx } = a
  const S = ctx.get().S
  const merged = asState(Object.assign(clone(DEF), mergeStates<Doc>(theirs, S, { prefer: 'a' })))
  merged.active = carryActive(S, merged)
  // The account's plan wins; a day it has nothing planned for takes the device's.
  for (const f of ['week', 'dayPlan']) {
    const mine = S[f] && typeof S[f] === 'object' ? S[f] : {}
    merged[f] = { ...mine, ...(merged[f] || {}) }
  }
  await pushMerged(a, merged)
  if (gone(a)) return STALE
  await applyStash(ctx)
  return { adopted: true, added: true }
}

// "Keep profile as is": the server's copy, with what was logged here since the sign-in began.
async function profileAsIs(a: Adoption, pre: AdoptMark['pre']): Promise<AdoptResult> {
  const { ctx } = a
  const later = pre ? splitByPre(ctx.get().S, pre).later : null
  if (a.asked) keepDeviceCopy(ctx)
  takeServer(a)
  if (later) {
    const S = ctx.get().S
    const merged = asState(Object.assign(clone(DEF), mergeStates(S, later, { prefer: 'a' })))
    merged.active = S.active || null
    await pushMerged(a, merged)
    if (gone(a)) return STALE
  }
  await applyStash(ctx)
  return { adopted: true, added: false }
}
