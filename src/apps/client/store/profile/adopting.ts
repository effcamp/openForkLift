// What becomes of this device's copy at a sign-in (adoption.ts adoptProfile). The account's profile takes its place, and
// what only this device has is added to it as any edit is (adding.ts), or not. The answer and what follows from it are
// saved in one go (releaseAdopt to addTo, without an await): an app stopped in the middle has either still to ask, or is
// through and has only to send. Only a server that could not be reached leaves the question owed.
import { sanitizeAccent } from '@forklift/core/accent'
import { inUnitOf } from '@forklift/core/units'
import { recordsIn } from '../../lib/edit-list.ts'
import { guestsFood } from '../../lib/food-waiting.ts'
import { addTo, onlyIn } from './adding.ts'
import { adoptOwed, releaseAdopt } from './adoption.ts'
import { confirmed, failed, reached } from './connection.ts'
import type { Ctx } from './context.ts'
import { DEF, asState, clone } from './defaults.ts'
import { syncOrSay } from './exchange.ts'
import { inUnitWith } from './in-unit.ts'
import { applyStash, keepDeviceCopy } from './kept.ts'
import { loadRecs, neverSynced, serverDoc, standOn, waiting } from './records.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent } from './session.ts'
import type { AdoptMark, AdoptResult, AskDeviceData, ServerDoc, Session } from './types.ts'

// An adoption another sign-in (or a sign-out, a new pairing) overtook: it answers nothing and
// leaves the hold, the mark and the copy to the session that follows (GHSA-656w-p99j-x8hf).
const STALE = Object.freeze({ adopted: false, added: false, stale: true })

export async function runAdopt(
  ctx: Ctx,
  ask: AskDeviceData | null | undefined,
  tok: Session = currentSession(ctx)
): Promise<AdoptResult> {
  while (ctx.syncing) await ctx.syncing
  if (!isCurrent(ctx, tok)) return STALE
  // An adoption resumed after a restart is the sign-in's own: whether this copy already belonged
  // to the account was decided then — boot's sign-in sees the owner that sign-in wrote.
  const mark = adoptOwed(ctx)
  const own = mark ? !!mark.rejoined : ctx.rejoined
  const done =
    own && !neverSynced(loadRecs(ctx)) ? await rejoin(ctx, tok) : await takeProfile(ctx, { ask, tok, mark, own })
  if (!done || !isCurrent(ctx, tok)) return STALE
  await applyStash(ctx)
  return done
}

// This copy already belongs to the account and has synced with this server before: a browser
// signed in again after its session ended, a phone paired again after its token was refused.
// What it changed since goes up and what the server has that it lacks comes down, record by
// record, as on any sync: there is nothing to ask about, and an entry deleted elsewhere
// meanwhile stays deleted.
async function rejoin(ctx: Ctx, tok: Session): Promise<AdoptResult | null> {
  const had = waiting(ctx) > 0
  releaseAdopt(ctx)
  const e = await syncOrSay(ctx)
  if (!isCurrent(ctx, tok)) return null
  if (e) throw e as Error
  return { adopted: true, added: false, merged: had }
}

interface SignIn {
  ask: AskDeviceData | null | undefined
  tok: Session
  mark: AdoptMark | null
  /** This copy already belongs to the account signing in: one that never synced here, or that does not say so. */
  own: boolean
}

// Any other copy. Null when another sign-in overtook this one.
async function takeProfile(ctx: Ctx, { ask, tok, mark, own }: SignIn): Promise<AdoptResult | null> {
  const first = await readServer(ctx, tok, mark)
  if (!first) return null
  // The question is about what this copy held when the sign-in began (`pre`). What was logged since, while a server that
  // could not be reached kept sync held, is this account's own already: never offered as "logged while signed out", and
  // never dropped by "Keep profile as is".
  const pre = Array.isArray(mark?.pre) ? new Set(mark.pre) : null
  // A profile that has nothing yet takes this device's data without a question, as creating one always did.
  const sure = own || !first.state
  const said = sure ? { asked: false, add: true, doc: first } : await answerTo(ctx, { ask, tok, doc: first, pre })
  if (!said) return null
  const { asked, add, doc } = said
  const { S } = ctx.get()
  releaseAdopt(ctx)
  if (asked && !add) keepDeviceCopy(ctx)
  if (guestsFood(add || !asked, ctx.device.owner)) ctx.set({ asideRev: ctx.get().asideRev + 1 })
  takeServer(ctx, doc, own)
  if (add) addTo(ctx, S, { own })
  else if (pre) addTo(ctx, S, { only: loggedSince(S, pre) })
  if (waiting(ctx) || !doc.state) await ctx.get().pushState()
  else confirmed(ctx)
  return { adopted: true, added: asked && add, ...(own ? { merged: true } : {}) }
}

/** The question, where this copy has anything to ask about, and the server's profile as it is once that closes. Null when
    another sign-in overtook this one. */
async function answerTo(
  ctx: Ctx,
  { ask, tok, doc, pre }: Pick<SignIn, 'ask' | 'tok'> & { doc: ServerDoc; pre: Set<string> | null }
) {
  const none = { asked: false, add: false, doc }
  if (typeof ask !== 'function') return none
  const marks = { confirmed: doc.at.confirmed, pending: {} }
  const more = onlyIn(ctx.get().S, profileOf(doc), marks, pre ? k => pre.has(k) : undefined)
  if (!Object.values(more).some(n => n > 0)) return none
  const add = !!(await ask(more))
  if (!isCurrent(ctx, tok)) return null
  // It can stay open for minutes. Unreachable by then, the profile read before it stands: its cursor is older than the
  // server's, so the next pull still brings in what changed.
  const now = (await serverDoc(ctx, tok).catch(() => null)) ?? doc
  return isCurrent(ctx, tok) ? { asked: true, add, doc: now } : null
}

/** What was logged since the sign-in began, with the custom exercises that its workouts use. */
function loggedSince(S: ReturnType<typeof profileOf>, pre: Set<string>) {
  const since = [...recordsIn(S, { confirmed: {}, pending: {} })].filter(([key]) => !pre.has(key))
  const workouts = since.filter(([, l]) => l.kind === 'workout').map(([, l]) => l.data as { entries?: unknown })
  const entries = workouts.flatMap(w => (Array.isArray(w.entries) ? (w.entries as ({ id?: unknown } | null)[]) : []))
  const keys = new Set([...since.map(([key]) => key), ...entries.map(e => 'exercise:' + String(e?.id))])
  return (key: string) => keys.has(key)
}

// The server's copy. Null when another sign-in overtook this one.
async function readServer(ctx: Ctx, tok: Session, mark: AdoptMark | null): Promise<ServerDoc | null> {
  try {
    const doc = await serverDoc(ctx, tok)
    if (doc) reached(ctx)
    return doc
  } catch (e) {
    if (!isCurrent(ctx, tok)) return null
    failed(ctx, e)
    // Nothing decided: with a sign-in that marked it, sync stays held and the next check asks
    // again (checkRev); a bare call has nothing to hold for.
    if (!mark) releaseAdopt(ctx)
    throw e // the caller's toast: sign-in needed the server anyway
  }
}

const profileOf = (doc: ServerDoc) => asState(sanitizeAccent(Object.assign(clone(DEF), doc.state)))

/** The server's profile in place of the copy here, in which the workout goes on that runs on this device. */
function takeServer(ctx: Ctx, doc: ServerDoc, own: boolean) {
  const { S } = ctx.get()
  const copy = profileOf(doc)
  // One that has nothing yet has no unit either: it gets this device's.
  if (!doc.state) Object.assign(copy, { unit: S.unit, unitSet: S.unitSet })
  copy.active = (own ? inUnitWith(S, copy) : inUnitOf(S, { unit: copy.unit })).active ?? null
  standOn(ctx, doc, () => persist(ctx, copy, false, false))
}
