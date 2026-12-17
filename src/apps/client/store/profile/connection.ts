import { type ApiError } from '../../lib/api.ts'
import { type Ctx } from './context.ts'
import { SYNCED_AT_KEY } from './storage.ts'
import { type Sync, type SyncError, type SyncStatus, type User } from './types.ts'

/* The connection as the screens show it (components/SyncBanner.tsx, Settings). The flags are set
   where each outcome is known; `status` is derived from them here, once, so no screen has to
   rank them:
     'local'   no server: an unpaired phone, a guest, nobody signed in
     'auth'    the server refuses this device (a 401), or the phone has lost its pairing
     'offline' the server could not be reached at all (no network, DNS, a timeout)
     'error'   it answered with a failure: 5xx, 403, 413, a page that is not ForkLift's
     'held'    signed in, but the question about this device's own entries is still open
     'pending' reachable, and a change is still waiting to reach it
     'ok'      this device holds what the server holds
   `pending`: a change is owed and the last attempt did not land. `lastSynced`: when this device
   and the server last held the same copy. `lastError`: { status, code } of the failure behind
   'auth', 'offline' or 'error' (status 0 without an HTTP answer). `server`: the base URL this
   device syncs with, or null on a phone that has none. */
// 'held': a sign-in's question about this device's own entries is still open (adoptProfile), and
// nothing syncs until it is answered — said after a failed connection, which is why it is held.
export function statusOf(x: Omit<Sync, 'status'>, user: User | null): SyncStatus {
  return x.auth
    ? 'auth'
    : !user
      ? 'local'
      : x.offline
        ? 'offline'
        : x.lastError
          ? 'error'
          : x.held
            ? 'held'
            : x.pending
              ? 'pending'
              : 'ok'
}

export function sameError(a: SyncError | null | undefined, b: SyncError | null | undefined) {
  return a && b ? a.status === b.status && a.code === b.code : a === b
}

export function setSync(ctx: Ctx, patch: Partial<Sync>) {
  const cur = ctx.get().sync
  const next: Sync = { ...cur, ...patch }
  next.status = statusOf(next, ctx.get().user)
  const was = cur as unknown as Record<string, unknown>,
    now = next as unknown as Record<string, unknown>
  if (Object.keys(now).some(k => (k === 'lastError' ? !sameError(next.lastError, cur.lastError) : now[k] !== was[k])))
    ctx.set({ sync: next })
}

export function isNetworkError(e: unknown) {
  return !!e && (e as Partial<ApiError>).status == null
}

// Cloudflare Access saying no is not the server refusing this device: the pairing is fine (#1529).
export function refused(e: Partial<ApiError> | null | undefined) {
  return (e?.status === 401 && e?.code !== 'cf-access') || e?.code === 'not-paired'
}

// The server answered: whatever was wrong with the connection is over.
export function reached(ctx: Ctx, extra = {}) {
  return setSync(ctx, { offline: false, auth: false, lastError: null, ...extra })
}

// What a failed request says about the connection. A refused token and a phone without a
// pairing are the same thing to the person holding it — the device has to be paired or signed
// in again, and nothing on it is lost meanwhile.
export function failed(ctx: Ctx, e0: unknown, extra: Partial<Sync> = {}) {
  const e = e0 as Partial<ApiError> | null | undefined
  const lastError: SyncError = {
    status: e?.status ?? 0,
    code: e?.code || (e?.status === 401 ? 'auth' : isNetworkError(e) ? 'network' : 'http')
  }
  if (refused(e)) setSync(ctx, { auth: true, offline: false, lastError, ...extra })
  else if (isNetworkError(e)) setSync(ctx, { offline: true, lastError, ...extra })
  else setSync(ctx, { offline: false, lastError, ...extra })
}

// This device and the server hold the same copy: a push landed, a pull adopted, or a check found
// that nothing moved on either side.
export function confirmed(ctx: Ctx) {
  const at = Date.now()
  try {
    localStorage.setItem(SYNCED_AT_KEY, String(at))
  } catch {
    /* storage refused: only the time is lost */
  }
  reached(ctx, { pending: false, lastSynced: at })
}
