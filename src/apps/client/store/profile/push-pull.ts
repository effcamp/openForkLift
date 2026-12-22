import { type ApiError } from '../../lib/api.ts'
import { reloadCfAccess } from '../../lib/cf-access.ts'
import { isEarly, noteSent } from '../../lib/edit-times.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { heardOf, stillBack } from '../../lib/put-back.ts'
import {
  type Change,
  applyResults,
  countPending,
  inOldUnit,
  keyOf,
  knownForReplace,
  pendingChanges
} from '../../lib/record-sync.ts'
import { pushBatch, type PushAnswer } from '../../lib/sync-transport.ts'
import { confirmed, failed, isNetworkError, setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { DEF } from './defaults.ts'
import {
  UNIT,
  changedAt,
  followSwitch,
  inOurUnit,
  loadRecs,
  newOpId,
  noteSettled,
  pullRecords,
  serverDoc,
  serverNow,
  takeRecords,
  timed,
  unitPending
} from './records.ts'
import { save, saveNow, stopTimer } from './save.ts'
import { currentSession, isCurrent } from './session.ts'
import { readableRecords } from './set-aside.ts'
import { say } from './say.ts'
import type { Recs, Session } from './types.ts'
import { t, tn } from '@forklift/core/i18n'
import { type State } from '@forklift/core/model'

// Sends what this copy differs by from what the server was last known to hold, a batch at a time.
export async function recordPush(ctx: Ctx, tok: Session) {
  const r = loadRecs(ctx)
  const force = ctx.forceNext,
    asReplace = ctx.replaceRev
  ctx.forceNext = false
  ctx.replaceRev = null
  try {
    if (force) {
      if (!(await countAgainstServer(ctx, tok, r))) return
    } else if (asReplace?.known) {
      r.known = knownForReplace(asReplace.known)
      save(ctx)
    }
    if (!r.cursor && !Object.keys(r.known).length && !r.inflight && !(await pullRecords(ctx, tok))) return
    // Edits made on a clock that was put back: the server's is asked first, or they would go out too old.
    if ([...(r.inflight ?? []), ...Object.values(r.edits ?? {})].some(isEarly) && !(await pullRecords(ctx, tok))) return
    if (await sendPending(ctx, tok, r)) pushLanded(ctx)
  } catch (e) {
    if (isCurrent(ctx, tok)) pushFailed(ctx, e)
  }
}

// False when this account or server was left meanwhile.
async function sendPending(ctx: Ctx, tok: Session, r: Recs): Promise<boolean> {
  let unitSaid = true
  // Each pass settles what it sent, so this ends; the cap only stops a bug from looping.
  for (let pass = 0; pass < 200; pass++) {
    const batch = r.inflight || nextBatch(ctx, r, unitSaid)
    if (!batch.length) break
    const answer = await sendBatch(ctx, tok, r, batch)
    if (!answer) return false
    if (answer === 'old unit' && unitUnheard(r, ctx.get().S, batch)) unitSaid = false
  }
  return true
}

// `batch` was refused for its unit, and no pull says that the profile is in another one (a server put back from a
// backup). The changes go as they are then, or nothing would ever go out again.
const unitUnheard = (r: Recs, S: State, batch: Change[]) =>
  !unitPending(r, S) && batch.some(c => c.unit === (S.unit || 'kg'))

// The first of what is to go, each change with the time of its own edit. What of the edits is none of it is
// settled, and forgotten. `unitSaid`: each says which unit it is in, but the switch of it.
function nextBatch(ctx: Ctx, r: Recs, unitSaid: boolean): Change[] {
  const edits = r.edits ?? {}
  const pending = pendingChanges(ctx.get().S, r.known, changedAt(ctx, ctx.get().S), newOpId, { defaults: DEF, edits })
  const batch = pending.slice(0, 500)
  r.edits = noteSent(edits, pending, batch)
  if (!batch.length && Object.keys(edits).length) save(ctx)
  const { unit = 'kg' } = ctx.get().S
  const says = (c: Change) =>
    unitSaid && !c.deleted && !(c.kind === 'setting' && (c.id === 'unit' || c.id === 'unitSet'))
  return batch.map(c => (says(c) ? { ...c, unit } : c))
}

// A replace (a reset, a backup import, a sign-in that keeps this device's copy): what this
// copy differs by is counted against the server's profile, so what it left out is deleted
// there too. A backup import counts against the profile its check read (importConflict): a
// record another device wrote since stays. False when this account or server was left meanwhile.
async function countAgainstServer(ctx: Ctx, tok: Session, r: Recs): Promise<boolean> {
  const d = await serverDoc(ctx, tok)
  if (!d) return false
  d.take()
  r.known = knownForReplace(r.known)
  return true
}

// One batch there and its answer taken in. The batch is kept until it is answered, and sent again as it is
// (`inflight`). False when the answer came for an account or a server this device has left, 'old unit' when
// something is to go again because the profile is in the other unit there.
async function sendBatch(ctx: Ctx, tok: Session, r: Recs, batch: Change[]): Promise<boolean | 'old unit'> {
  r.inflight = batch
  // Before it goes: an answer that is lost with the app is asked for again by the same names. Without room it goes all
  // the same, since the server is then the only place these edits are kept.
  await saveNow(ctx)
  // A pull that found the server put back meanwhile has seen to this batch (sendBack).
  const settled = () => r.inflight?.[0]?.opId !== batch[0]?.opId
  if (!isCurrent(ctx, tok)) return false
  if (settled()) return true
  const asked = r.heard
  const res = await timed(ctx, () =>
    pushBatch(
      batch.map(({ seen: _, early: _early, ...c }) => c),
      asked
    )
  )
  if (!isCurrent(ctx, tok)) return false
  // Nothing was written: the server was put back to an earlier backup. The pull sees to that, and to this batch.
  if (typeof res.putBackTo === 'number') return pullRecords(ctx, tok)
  if (!Array.isArray(res?.results) || res.results.length !== batch.length)
    throw new Error('The server did not answer every change.')
  if (settled()) return true
  // Before the pull below: put back between the two, the server may not know this start, and only then does it say so.
  noteHeard(ctx, r, batch, asked, res)
  const kept = res.results.map(x => (x.status === 'kept' ? { ...x, record: readableRecords(ctx, [x.record])[0]! } : x))
  // A record that won over this copy's may be in a unit another device switched to. Pulled
  // first, so this copy is converted before the record is in it and not along with it (#322). The same
  // for what the server did not write because of such a switch.
  const refused = kept.some(inOldUnit)
  if ((refused || kept.some(x => x.status === 'kept')) && !(await pullRecords(ctx, tok))) return false
  if (settled()) return true
  // With what a pull took of these records while they waited (applyPulled).
  const noted = new Map(r.inflight?.map(c => [c.opId, c]))
  const sent = batch.map(c => noted.get(c.opId) ?? c)
  // The unit chosen here (a backup, a reset) lost to one chosen elsewhere: this copy goes over to that one first. Unless it
  // was chosen once more since.
  const won = kept.flatMap((x, i) =>
    x.status === 'kept' && !((sent[i]?.seen ?? -1) >= x.record.version) ? [x.record] : []
  )
  const { base, unit } = followSwitch(ctx, r, r.edits?.[UNIT]?.again ? [] : won)
  const results = kept.map(x =>
    x.status === 'kept' ? { ...x, record: inOurUnit(base, [x.record], unit)[0] ?? x.record } : x
  )
  takeRecords(ctx, base, applyResults(base, r.known, sent, results, r.edits))
  batch.forEach((c, i) => {
    const x = kept[i]
    if (x && x.status !== 'invalid') noteSettled(ctx, c, x.status === 'ok' ? x.version : x.record.version)
  })
  r.inflight = null
  if (r.back) r.back = stillBack(r.back, batch, kept)
  save(ctx)
  return refused ? 'old unit' : true
}

// What the answer to a batch says of the server, and of how far this device has seen it.
function noteHeard(ctx: Ctx, r: Recs, batch: Change[], asked: Recs['heard'], { start, now, results = [] }: PushAnswer) {
  if (!start || !r.heard || r.heard.start !== asked?.start) return
  const answered = batch.flatMap((c, i) => {
    const x = results[i]
    if (!x || x.status === 'invalid') return []
    return [{ key: keyOf(c.kind, c.id), seq: x.status === 'ok' ? x.seq : x.record.seq }]
  })
  r.heard = heardOf(r.heard, start, answered, typeof now === 'number' ? now : serverNow(ctx))
}

// Everything the server lost is there again: said once, also when the app was closed in between.
function tellPutBack(ctx: Ctx) {
  const r = loadRecs(ctx)
  if (!r.back) return
  const n = r.back.length
  delete r.back
  save(ctx)
  const told = MOBILE
    ? n
      ? tn(
          'Your server was put back to an earlier copy. This phone sent back {0} change.',
          'Your server was put back to an earlier copy. This phone sent back {0} changes.',
          n
        )
      : t('Your server was put back to an earlier copy. This phone had nothing to send back.')
    : n
      ? tn(
          'Your server was put back to an earlier copy. This browser sent back {0} change.',
          'Your server was put back to an earlier copy. This browser sent back {0} changes.',
          n
        )
      : t('Your server was put back to an earlier copy. This browser had nothing to send back.')
  say(told, { ms: 8000 })
}

function pushLanded(ctx: Ctx) {
  tellPutBack(ctx)
  ctx.toldTooLarge = false
  confirmed(ctx)
  if (!ctx.offlineChanges) return
  ctx.offlineChanges = false
  say(t('Back online and synced with the server.'))
}

function pushFailed(ctx: Ctx, e: unknown) {
  if (isNetworkError(e)) ctx.offlineChanges = true
  failed(ctx, e, { pending: true })
  if ((e as Partial<ApiError>).status !== 413 || ctx.toldTooLarge) return
  ctx.toldTooLarge = true
  say(t('Sync failed: the server refused the upload as too large. Your changes have not reached the server.'))
}

export async function recordPull(ctx: Ctx, tok: Session) {
  if (!(await pullRecords(ctx, tok))) return
  const r = loadRecs(ctx)
  // A batch without an answer goes again even when what it sent was taken back since.
  if (r.inflight || countPending(ctx.get().S, r.known, r.edits)) await ctx.get().pushState()
  else {
    tellPutBack(ctx)
    confirmed(ctx)
  }
}

// One PUT at a time: a push asked for while one is in flight runs after it (once, however
// many asked), and the promise returned covers that follow-up too, so a caller that awaits
// before signing out knows the last change is on the server.
export async function pushState(ctx: Ctx) {
  if (!ctx.get().user) return
  if (ctx.sandbox) {
    ctx.sandbox.owesPush = true
    return
  }
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  if (ctx.adoptHold) return // the sign-in has not decided what this copy is yet (adoptProfile)
  const tok = currentSession(ctx) // before `pushing`: one for an account left behind is not waited on
  if (ctx.pushing) {
    ctx.pushAgain = true
    return ctx.pushing.then(() => ctx.pushing ?? undefined)
  }
  ctx.pushing = recordPush(ctx, tok).finally(() => {
    // A session started since has let go of this push already (newSession), and its own
    // push in flight, if any, is not this one's to clear or to follow up.
    if (tok !== ctx.syncSession) return
    ctx.pushing = null
    if (ctx.pushAgain) {
      ctx.pushAgain = false
      void ctx.get().pushState()
    }
  })
  return ctx.pushing
}

// Ask the server for its copy and settle the difference. Coalesced, and a push still waiting
// in the debounce goes first — the server's answer is then the one that already includes it,
// and the push itself is what catches a conflict.
export async function pullState(ctx: Ctx) {
  if (ctx.adoptHold) return // as pushState: adoptProfile reads the server itself
  if (ctx.sandbox) return
  const tok = currentSession(ctx)
  if (ctx.pulling) return ctx.pulling
  ctx.pulling = (async () => {
    try {
      if (ctx.pushTm) {
        stopTimer(ctx.pushTm)
        ctx.pushTm = null
        await ctx.get().pushState()
      } else if (ctx.pushing) await ctx.pushing
      if (!isCurrent(ctx, tok)) return
      await recordPull(ctx, tok)
    } catch (e) {
      if (isCurrent(ctx, tok)) failed(ctx, e) /* keep local; the poll retries */
    } finally {
      if (tok === ctx.syncSession) ctx.pulling = null
    }
  })()
  return ctx.pulling
}

// "Sync now": what is waiting goes, the server's copy is checked, and the answer is the
// `sync` every screen reads — status 'ok' when the two agree.
export async function syncNow(ctx: Ctx) {
  if (MOBILE) await reloadCfAccess().catch(() => false) // #1529: Try again reads the Access token again first
  if (!ctx.get().user) {
    setSync(ctx, {})
    return ctx.get().sync
  }
  // Held for a sign-in's question: "Sync now" is asking it (again), and the sync follows.
  if (ctx.adoptHold) {
    await ctx.get().resumeAdoption()
    if (ctx.adoptHold) return ctx.get().sync
  }
  if (ctx.pulling) await ctx.pulling
  await ctx.get().pullState()
  return ctx.get().sync
}
