import { type ApiError } from '../../lib/api.ts'
import { reloadCfAccess } from '../../lib/cf-access.ts'
import { MOBILE } from '../../lib/mobile.ts'
import {
  type Change,
  applyResults,
  countPending,
  editedSince,
  keyOf,
  knownForReplace,
  pendingChanges
} from '../../lib/record-sync.ts'
import { pushBatch } from '../../lib/sync-transport.ts'
import { confirmed, failed, isNetworkError, setSync } from './connection.ts'
import { type Ctx } from './context.ts'
import { DEF } from './defaults.ts'
import { markOwed } from './owed.ts'
import { loadRecs, newOpId, pullRecords, saveRecs, serverDoc, serverNow, takeRecords, timed } from './records.ts'
import { stopTimer } from './saving.ts'
import { currentSession, isCurrent } from './session.ts'
import { readableRecords } from './set-aside.ts'
import { say } from './say.ts'
import type { Recs, Session } from './types.ts'
import { t } from '@forklift/core/i18n'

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
      saveRecs(ctx)
    }
    if (!r.cursor && !Object.keys(r.known).length && !r.inflight && !(await pullRecords(ctx, tok))) return
    // Each pass settles what it sent, so this ends; the cap only stops a bug from looping.
    for (let pass = 0; pass < 200; pass++) {
      const batch =
        r.inflight ||
        pendingChanges(ctx.get().S, r.known, ctx.lastEditAt || serverNow(ctx), newOpId, { defaults: DEF }).slice(0, 500)
      if (!batch.length) break
      if (!(await sendBatch(ctx, tok, r, batch))) return
    }
    pushLanded(ctx)
  } catch (e) {
    if (isCurrent(ctx, tok)) pushFailed(ctx, e)
  }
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
  saveRecs(ctx)
  return true
}

// One batch there and its answer taken in. The batch is kept until it is answered, and sent again as it is
// (`inflight`). False when the answer came for an account or a server this device has left.
async function sendBatch(ctx: Ctx, tok: Session, r: Recs, batch: Change[]): Promise<boolean> {
  r.inflight = batch
  saveRecs(ctx)
  const res = await timed(ctx, () => pushBatch(batch))
  if (!isCurrent(ctx, tok)) return false
  if (!Array.isArray(res?.results) || res.results.length !== batch.length)
    throw new Error('The server did not answer every change.')
  const kept = res.results.map(x => (x.status === 'kept' ? { ...x, record: readableRecords(ctx, [x.record])[0]! } : x))
  // A record that won over this copy's may be in a unit another device switched to. Pulled
  // first, so this copy is converted before the record is in it and not along with it (#322).
  let edited: Set<string> | undefined
  if (kept.some(x => x.status === 'kept')) {
    const S = ctx.get().S
    edited = editedSince(S, r.known, batch)
    if (!(await pullRecords(ctx, tok))) return false
    // And while that pull was under way; but a copy it converted was not edited by that.
    if (ctx.get().S.unit === S.unit) edited = editedSince(ctx.get().S, r.known, batch)
  }
  takeRecords(ctx, applyResults(ctx.get().S, r.known, batch, kept, edited))
  batch.forEach((c, i) => {
    const x = kept[i]
    if (!x || x.status === 'invalid') return
    const version = x.status === 'ok' ? x.version : x.record.version
    for (const pull of ctx.settled) pull.set(keyOf(c.kind, c.id), version)
  })
  r.inflight = null
  saveRecs(ctx)
  return true
}

function pushLanded(ctx: Ctx) {
  markOwed(ctx, false)
  ctx.toldTooLarge = false
  confirmed(ctx)
  if (!ctx.offlineChanges) return
  ctx.offlineChanges = false
  say(t('Back online and synced with the server.'))
}

function pushFailed(ctx: Ctx, e: unknown) {
  markOwed(ctx, true)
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
  if (r.inflight || countPending(ctx.get().S, r.known)) await ctx.get().pushState()
  else {
    markOwed(ctx, false)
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
