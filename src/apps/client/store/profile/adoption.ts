import { entryKey, resetIdsOf, type Doc } from '@forklift/core/sync-merge'
import type { State } from '@forklift/core/model'
import { MOBILE } from '../../lib/mobile.ts'
import { runAdopt } from './adopting.ts'
import { setSync } from './connection.ts'
import type { Ctx } from './context.ts'
import { asState } from './defaults.ts'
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

// A copy's workouts, weigh-ins and custom exercises split by the names a sign-in recorded when it
// began (`pre`, see setUser): `before` holds what was there then, `later` — null when nothing
// is — what was logged since, with the custom exercises its workouts use, in this copy's unit.
export const ADOPT_FIELDS = ['workouts', 'bodyweight', 'customEx'] as const

export type Lists = Record<(typeof ADOPT_FIELDS)[number], Doc[]>

export function splitByPre(S: State, pre: Partial<Record<string, string[]>>): { before: State; later: State | null } {
  const before = { ...S } as unknown as Record<string, unknown> & Lists
  const later = { _ts: S._ts, unit: S.unit, ...(S.unitSet ? { unitSet: S.unitSet } : {}) } as unknown as Record<
    string,
    unknown
  > &
    Lists
  let any = false
  for (const f of ADOPT_FIELDS) {
    const had = new Set(Array.isArray(pre?.[f]) ? pre[f] : [])
    const xs = Array.isArray(S[f]) ? (S[f] as (Doc | null)[]).filter(x => x != null) : []
    before[f] = xs.filter(x => had.has(entryKey(f, x)))
    later[f] = xs.filter(x => !had.has(entryKey(f, x)))
    if (later[f].length) any = true
  }
  if (!any) return { before: asState(before), later: null }
  const used = new Set(
    later.workouts.flatMap(w =>
      (Array.isArray(w?.entries) ? (w.entries as ({ id?: unknown } | null)[]) : []).map(e => e?.id)
    )
  )
  later.customEx = [...later.customEx, ...before.customEx.filter(c => used.has(c.id))]
  return { before: asState(before), later: asState(later) }
}

export function preOf(S: State) {
  const ids = resetIdsOf(S)
  return Object.fromEntries(ADOPT_FIELDS.map(f => [f, ids[f] || []]))
}

// Sign-in (and pairing a phone) takes the server's profile as this device's copy — the
// profile is the truth for a signed-in user, whatever the timestamps say. The only thing
// the device may add are the entries it logged while signed out: `ask(extras)` (a dialog,
// supplied by the caller) decides whether those workouts, weigh-ins and custom exercises
// are added to the profile or dropped. A profile with no state yet simply takes the
// device's data, as creating a profile always did. The same account signing in again is
// different: see below.
//
// `alwaysAsk` is for a profile this device joins with a code from another device (#95,
// DeviceLinkRedeemSheet). Nothing proves that profile is this person's own — whoever sends
// the code chooses it — so what a guest logged here is not moved into it unasked, not even
// into one with no state yet, where it would otherwise go without a word. Declined, this
// device takes that empty profile as it is, the way it takes a profile that has state.
//
// Nothing syncs from the sign-in until the answer is in (setUser's `adopt`, Device.adopt): a poll or
// a resume pull in the meantime took the device's copy for a newer one of the account's and
// pushed it over the profile. And the answer is applied to the server's copy as it is once the
// question closes, not as it was when it opened — another device may have written meanwhile.
// Calls made while one is running get that one.
export function adoptProfile(
  ctx: Ctx,
  ask?: AskDeviceData | null,
  opts: { alwaysAsk?: boolean } = {}
): Promise<AdoptResult> {
  const tok = currentSession(ctx) // first: a session another account left drops its adoption
  if (ctx.adopting) return ctx.adopting
  setHold(ctx, true)
  // Whatever throws on the way (the server, the question itself): a sign-in that marked it
  // stays held, and the next check or "Sync now" runs it again; a bare call has nothing to
  // hold for and lets go.
  ctx.adopting = runAdopt(ctx, ask, opts, tok)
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
    const r = await ctx.get().adoptProfile(ask, { alwaysAsk: !!m.alwaysAsk })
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
