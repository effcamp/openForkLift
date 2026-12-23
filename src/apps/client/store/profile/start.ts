// The store's start: the save read in, and what wakes the sync up from then on.
import { initHealthSync } from '../../lib/health-sync.ts'
import { initHealthUpload } from '../../lib/health-upload.ts'
import { reloadCfAccess } from '../../lib/cf-access.ts'
import { countWaiting } from '../../lib/edit-list.ts'
import { asideGuestsFood, claimFood, whoseKey } from '../../lib/food-waiting.ts'
import { loadPending } from '../../lib/media-owed.ts'
import { initReminderSync, onAppActive } from '../../lib/mobile.ts'
import { keptHashes } from '@forklift/core/media-refs'
import { checkRev, flush, schedulePoll } from './checks.ts'
import { statusOf } from './connection.ts'
import type { Ctx } from './context.ts'
import { takeStart } from './loading.ts'
import { letGoOfOld } from './move.ts'
import { deletedOf } from './records.ts'
import { save } from './save.ts'
import { register } from './saving.ts'
import { serverBase, tellFood } from './session.ts'
import { tellOldFood, tellSetAside } from './set-aside.ts'
import type { Sync } from './types.ts'

// Whether the app is being looked at, the network, the phone's "back in the app".
export function listen(ctx: Ctx) {
  initReminderSync(() => ctx.get().S)
  // What it reads back from the health hub (heart rate, weigh-ins) goes in as any change does.
  initHealthSync(
    () => ctx.get().S,
    fn => ctx.get().update(fn),
    () => deletedOf(ctx)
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
}

/** What this device starts with: the copy, whose it is, and the connection as far as the save knows. */
export function firstCopy(ctx: Ctx) {
  const { save: saved, aside, moved } = takeStart()
  const { S, user, sync: recs, lastSynced, skew, taken, lately: _l, v: _, ...device } = saved
  register(S)
  // Which photos and videos are still waiting for the server, known before the first sign-out
  // check has to ask (lib/media-owed.ts). A copy without any leaves the media store unopened.
  if (keptHashes(S).size) loadPending()
  Object.assign(ctx, { device, recs, clockSkew: skew, taken })
  ctx.adoptHold = !!user && device.adopt?.uid === user.id
  const server = serverBase(ctx)
  ctx.syncSession = { uid: user?.id ?? null, server }
  const kept = Object.values(device.stashes).map(e => whoseKey(e?.server, e?.uid ?? ''))
  claimFood(server, device.owner, kept)
  const guests = user && !ctx.adoptHold ? asideGuestsFood(user.id) : 0
  tellFood(ctx, user?.id ?? '')
  const sync: Omit<Sync, 'status'> = {
    offline: false,
    pending: !!user && !!recs && countWaiting(recs) > 0,
    auth: false,
    lastError: null,
    lastSynced,
    server,
    held: ctx.adoptHold
  }
  // Once the store is there.
  queueMicrotask(() => {
    tellOldFood(ctx, guests)
    tellSetAside(ctx, aside)
    if (moved) save(ctx)
    // Nobody is signed in, so no sync will say that the old save can go. That this one was read does.
    else if (!user) void letGoOfOld(ctx)
  })
  return { S, user, sync: { ...sync, status: statusOf(sync, user) } }
}
