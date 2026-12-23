import { MOBILE } from '../../lib/mobile.ts'
import { runAdopt } from './adopting.ts'
import { setSync } from './connection.ts'
import type { Ctx } from './context.ts'
import { save, saveNow } from './save.ts'
import { currentSession, isCurrent } from './session.ts'
import type { AdoptMark, AdoptResult, AskDeviceData } from './types.ts'

// The adoption owed by the account signed in now, if there is one.
export function adoptOwed(ctx: Ctx) {
  const m = ctx.device.adopt
  const u = ctx.get()?.user
  return m && u && m.uid === u.id ? m : null
}

// Sync held or not, and the screens told (`sync.held`, status 'held').
export function setHold(ctx: Ctx, on: boolean) {
  ctx.adoptHold = on
  if (ctx.get()?.sync) setSync(ctx, { held: on })
}

/** The question a sign-in asks (Device.adopt), or that it is answered. */
export function noteAdopt(ctx: Ctx, adopt: AdoptMark | null) {
  if (!adopt && !ctx.device.adopt) return
  ctx.device = { ...ctx.device, adopt }
  save(ctx)
}

// The question is answered: sync as usual from here.
export function releaseAdopt(ctx: Ctx) {
  setHold(ctx, false)
  noteAdopt(ctx, null)
}

// Sign-in (and pairing a phone) takes the server's profile as this device's copy — the
// profile is the truth for a signed-in user, whatever the timestamps say. The only thing
// the device may add is what was made on it while signed out: `ask(extras)` (a dialog,
// supplied by the caller) decides whether that is added to the profile or kept aside. A profile
// with no state yet simply takes the device's data, as creating a profile always did. The same
// account signing in again has nothing to ask about (adopting.ts).
//
// Nothing syncs from the sign-in until the answer is in (setUser's `adopt`, Device.adopt): a poll or
// a resume pull in the meantime took the device's copy for a newer one of the account's and
// pushed it over the profile. And the answer is applied to the server's copy as it is once the
// question closes, not as it was when it opened — another device may have written meanwhile.
// Calls made while one is running get that one.
export function adoptProfile(ctx: Ctx, ask?: AskDeviceData | null): Promise<AdoptResult> {
  const tok = currentSession(ctx) // first: a session another account left drops its adoption
  if (ctx.adopting) return ctx.adopting
  setHold(ctx, true)
  // Whatever throws on the way (the server, the question itself): a sign-in that marked it
  // stays held, and the next check or "Sync now" runs it again; a bare call has nothing to
  // hold for and lets go.
  ctx.adopting = runAdopt(ctx, ask, tok)
    .catch(e => {
      if (isCurrent(ctx, tok) && !adoptOwed(ctx)) releaseAdopt(ctx)
      throw e
    })
    .finally(() => {
      if (tok === ctx.syncSession) ctx.adopting = null
    })
  return ctx.adopting
}

// The adoption a sign-in still owes — the app was closed with its question open, or the server
// could not be reached for it: asked again, with the sign-in's own question.
export async function resumeAdoption(ctx: Ctx, ask?: AskDeviceData | null): Promise<AdoptResult | null> {
  const m = adoptOwed(ctx)
  if (!m) {
    if (ctx.adoptHold && !ctx.adopting) releaseAdopt(ctx)
    return null
  }
  if (ctx.adopting) return ctx.adopting
  try {
    if (typeof ask !== 'function') ask = (await import('../../sheets.tsx')).askAddDeviceData
    const r = await ctx.get().adoptProfile(ask)
    if (r?.stale) return null
    // A phone whose pairing ended here: what connectToServer does after its own adoption.
    if (MOBILE) {
      await saveNow(ctx)
      if (ctx.get().needsMobileOnboarding)
        ctx.set(st => ({
          needsMobileOnboarding: false,
          onboardingAgain: false,
          permSteps: st.permSteps || !st.onboardingAgain
        }))
    }
    return r
  } catch {
    return null
  }
}
