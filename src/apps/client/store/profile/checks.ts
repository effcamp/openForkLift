import { adoptOwed } from './adoption.ts'
import { type Ctx } from './context.ts'
import { applyStash } from './kept.ts'
import { saveNow, stopTimer, tellPhone } from './save.ts'
import { localTZ } from '@forklift/core/format'

export const CHECK_MIN_MS = 3000 // rev checks closer together than this are the same event (focus + visibility)

export const POLL_MS = 30000 // while the app is open and signed in, ask the server for its revision this often

// The phone's timezone, on the profile (S.tz) and on the reminders that keep their own: the
// server and the MCP work out "today" and a reminder's time in it (#92), so it must follow the
// phone. Stamped on every load and on every return to the app, so a trip needs no visit to
// Settings. Nothing changes, and nothing syncs, while the zone stays the same.
export function restampTz(ctx: Ctx) {
  const tz = localTZ()
  const S = ctx.get().S
  type Reminder = { on?: boolean; tz?: string; [key: string]: unknown }
  const stale = (r: unknown): r is Reminder => !!(r as Reminder | null)?.on && (r as Reminder).tz !== tz
  if (S.tz === tz && !stale(S.reminder) && !stale(S.checkinReminder)) return
  ctx.get().update(s => {
    s.tz = tz
    if (stale(s.reminder)) s.reminder = { ...s.reminder, tz }
    if (stale(s.checkinReminder)) s.checkinReminder = { ...s.checkinReminder, tz }
  })
}

// A signed-in device shows what the server has. Coming back — to the tab, the window, the app,
// the network — and every half minute while open, it asks the server for what was
// written since, and what is still owed to it goes along. A phone that sat in a pocket all afternoon and a
// desktop tab left open all week used to show, and then push, whatever they last had.
export async function checkRev(ctx: Ctx, force = false) {
  if (ctx.get().unsaved) void saveNow(ctx) // there may be room again, also for one who is signed out
  if (ctx.sandbox) return
  if (!ctx.get().user || !ctx.get().ready || document.visibilityState === 'hidden') return
  // Back in the app: a trip may have moved the phone's zone. (The first stamp is the load's.)
  if (!ctx.adoptHold && ctx.get().S.tz) restampTz(ctx)
  // Before the last one: this device's clock was put back since, and says nothing of how long ago that was.
  const since = Date.now() - ctx.lastCheck
  if (!force && since >= 0 && since < CHECK_MIN_MS) return
  ctx.lastCheck = Date.now()
  // A sign-in still deciding what becomes of this copy: no check of its own. One whose adoption
  // never ran or did not get through (no server, a pairing that failed on the way to it) runs it
  // here, question and all; one already running is left to answer.
  if (ctx.adoptHold) {
    if (!ctx.adopting && adoptOwed(ctx)) void ctx.get().resumeAdoption()
    return
  }
  if (ctx.syncing) {
    await ctx.syncing
    return
  }
  await ctx.get().pullState() // the call itself is the small check
  // What was kept here at a sign-out, when the start had no connection to add it back.
  if (!ctx.get().sync.lastError) await applyStash(ctx)
}

export function schedulePoll(ctx: Ctx) {
  stopTimer(ctx.pollTm)
  ctx.pollTm = setTimeout(() => {
    void checkRev(ctx)
    schedulePoll(ctx)
  }, POLL_MS)
}

// A setting changed right before switching away/closing the tab must not get lost mid-debounce
// (e.g. setting the reminder time then immediately backgrounding to test it): backgrounding is
// often the last thing before the OS kills the app. A save that failed is tried once more too.
export function flush(ctx: Ctx) {
  if (ctx.phoneTm) tellPhone(ctx, true)
  if (ctx.saveDue || ctx.saveIdle || ctx.get().unsaved) void saveNow(ctx)
  if (ctx.pushTm) {
    stopTimer(ctx.pushTm)
    ctx.pushTm = null
    void ctx.get().pushState()
  }
}
