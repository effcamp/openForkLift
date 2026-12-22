// The store's start: the saved copy read in, and what wakes the sync up from then on.
import { initHealthSync } from '../../lib/health-sync.ts'
import { initHealthUpload } from '../../lib/health-upload.ts'
import { reloadCfAccess } from '../../lib/cf-access.ts'
import { loadPending } from '../../lib/media-owed.ts'
import { initReminderSync, onAppActive } from '../../lib/mobile.ts'
import { readStored } from '../../lib/stored.ts'
import { registerExerciseAliases } from '@forklift/core/exercise-aliases'
import { healCustomEx, registerCustom } from '@forklift/core/exercises'
import { keptHashes } from '@forklift/core/media-refs'
import { checkRev, flush, schedulePoll } from './checks.ts'
import { statusOf } from './connection.ts'
import type { Ctx } from './context.ts'
import { startInNewDays } from './day-forms.ts'
import { loadState, takeRecsAtStart } from './loading.ts'
import { saveNow } from './phone-file.ts'
import { serverBase } from './session.ts'
import { OLD_SYNC_KEY, RECORDS_KEY, SYNCED_AT_KEY, WID_KEY, readAdopt, storedOwed, userShape } from './storage.ts'
import { followSignIn, ownerChanged, syncFromSaved } from './tabs.ts'
import type { Sync, SyncStatus } from './types.ts'

// Whether the app is being looked at, the network, the phone's "back in the app", another tab.
export function listen(ctx: Ctx) {
  initReminderSync(() => ctx.get().S)
  // What it reads back from the health hub (heart rate, weigh-ins) goes in as any change does.
  initHealthSync(
    () => ctx.get().S,
    fn => ctx.get().update(fn)
  )
  // Everything Health Connect holds, to the server, where that is turned on.
  initHealthUpload(() => ({ S: ctx.get().S, user: ctx.get().user }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkRev(ctx)
  })
  window.addEventListener('focus', () => checkRev(ctx))
  window.addEventListener('pageshow', e => {
    if (e.persisted) void checkRev(ctx)
  })
  window.addEventListener('online', () => checkRev(ctx, true)) // also retries a push that failed offline
  // Back in the app: a Cloudflare Access token the last start could not read (a locked iPhone that
  // started the app in the background, #1529) is read again before the check goes out.
  onAppActive(() => {
    if (ctx.get().unsaved) void saveNow(ctx) // there may be room again
    void reloadCfAccess()
      .catch(() => false)
      .then(() => checkRev(ctx))
  })
  schedulePoll(ctx)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(ctx)
  })
  window.addEventListener('pagehide', () => flush(ctx)) // Safari kills the home-screen app without a visibilitychange at times
  // The phone app: Capacitor's own "going to the background" too, in case the WebView's
  // visibilitychange comes late or not at all before iOS suspends the page.
  document.addEventListener('pause', () => flush(ctx))
  window.addEventListener('storage', e => {
    if (e.key === 'gym_owner') ownerChanged(ctx)
  })
  // Another tab of this browser synced. Its saved copy joins this one's (syncFromSaved), and what
  // it agreed with the server is read from storage at each push and pull (loadRecs), so a tab
  // signed in has nothing to do here; one that is not may now follow the other's sign-in.
  window.addEventListener('storage', e => {
    if (e.key !== RECORDS_KEY || !e.newValue) return
    if (!ctx.get().user) followSignIn(ctx)
  })
  window.addEventListener('storage', e => {
    if (e.key !== WID_KEY || !e.newValue || e.newValue === ctx.seenWid) return
    syncFromSaved(ctx)
  })
}

/** The copy this device starts with, whose it is, and the connection as far as storage knows. */
export function firstCopy(ctx: Ctx) {
  const mended = loadState()
  const { behind, unsaved } = takeRecsAtStart()
  ctx.behind = behind
  if (unsaved) Object.assign(ctx, { recs: unsaved, recsUnsaved: true, storeLag: true })
  const S0 = startInNewDays(ctx, mended)
  S0.customEx = healCustomEx(S0.customEx)
  registerCustom(S0.customEx)
  registerExerciseAliases(S0.exAliases, S0.exShownName)
  // Which photos and videos are still waiting for the server, known before the first sign-out
  // check has to ask (lib/media-owed.ts). A copy without any leaves the media store unopened.
  if (keptHashes(S0).size) loadPending()
  ctx.meta.set(S0, { owed: storedOwed() })
  try {
    localStorage.removeItem(OLD_SYNC_KEY) // left by the whole-document sync, which is gone
  } catch {
    /* storage blocked: nothing reads it anyway */
  }
  const user0 = (() => {
    try {
      return readStored(userShape, 'gym_user')
    } catch {
      return null
    }
  })()
  ctx.adoptHold = !!user0 && readAdopt()?.uid === user0.id
  ctx.syncSession = { uid: user0?.id ?? null, server: serverBase(ctx) }
  const sync0: Omit<Sync, 'status'> & { status?: SyncStatus } = {
    offline: false,
    pending: storedOwed(),
    auth: false,
    lastError: null,
    lastSynced: (() => {
      try {
        return Number(localStorage.getItem(SYNCED_AT_KEY)) || 0
      } catch {
        return 0
      }
    })(),
    server: serverBase(ctx),
    held: ctx.adoptHold
  }
  sync0.status = statusOf(sync0, user0)

  return { S: S0, user: user0, sync: sync0 as Sync }
}
