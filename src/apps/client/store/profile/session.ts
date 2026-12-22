import { appBase } from '../../lib/app-base.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { type Ctx } from './context.ts'
import { save, stopTimer } from './save.ts'
import { type Session } from './types.ts'

// The server this device syncs with: the paired address on a phone, the page's own origin and
// subpath (#238) in a browser. null on a phone without one — local mode, or a pairing lost
// under an earlier version, which kept no address.
export function serverBase(ctx: Ctx) {
  if (MOBILE) return ctx.device.pairing?.base ?? null
  try {
    return location.origin && location.origin !== 'null' ? location.origin + appBase().replace(/\/$/, '') : null
  } catch {
    return null
  }
}

// The requests in flight belong to the session that is over: nobody waits on them any more.
export function openSession(ctx: Ctx) {
  ctx.syncSession = { uid: ctx.get()?.user?.id ?? null, server: serverBase(ctx) }
  ctx.pushing = null
  ctx.pushAgain = false
  ctx.pulling = null
  ctx.adopting = null
}

// The session of the account and server this device syncs with now. Every way to another
// account starts one on its own (newSession: setUser, a new pairing); one that changed the
// account some other way is caught here, the first time anyone asks. Only what was in flight is let go then: what was armed since is the new account's.
export function currentSession(ctx: Ctx) {
  if (ctx.syncSession.uid !== (ctx.get()?.user?.id ?? null) || ctx.syncSession.server !== serverBase(ctx))
    openSession(ctx)
  return ctx.syncSession
}

export function isCurrent(ctx: Ctx, tok: Session) {
  return tok === currentSession(ctx)
}

// Another account, or another server: what was armed for the previous one goes too.
export function newSession(ctx: Ctx) {
  openSession(ctx)
  stopTimer(ctx.pushTm)
  ctx.pushTm = null
  ctx.pushPending = false
  ctx.forceNext = false
  ctx.replaceRev = null
  ctx.importRead = null
  ctx.lastCheck = 0
}

// The address a phone syncs with changed: what was in flight was for the previous server.
export function setPairedBase(ctx: Ctx, base: string | null) {
  if (base === serverBase(ctx)) return
  ctx.device = { ...ctx.device, pairing: base ? { base } : null }
  save(ctx)
  newSession(ctx)
}
