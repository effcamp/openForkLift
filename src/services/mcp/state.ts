/* opengym-mcp state: the profile a tool call reads. It always comes from the ForkLift api
   (remote.ts), read with a scoped token: the server keeps the profile as records in Postgres, so
   there is no file to read here any more. withProfile() runs a tool call against the profile of
   the request in hand; two requests at once never see each other's (AsyncLocalStorage follows
   each one through its awaits). */
import { AsyncLocalStorage } from 'node:async_hooks'
import { applyExerciseMerges } from '@forklift/core/exercise-merge'
import type { State } from '@forklift/core/model'
import type { ApiConfig } from './api-client.ts'

export type { State }
/** What a scoped token may do, by category ('off', 'view' or 'apply'; src/services/api/tokens.ts). */
export type Scopes = Partial<Record<string, string>>
/** Whose profile a request reads. */
export interface ProfileUser {
  id: string
  name: string
}
/** The profile a tool call runs against (remote.ts snapshot, or a test's). */
export interface Profile {
  state: State | null
  user: ProfileUser | null
  /** The records' cursor it was read at. */
  rev?: number | null
  scopes?: Scopes | null
  api?: ApiConfig
  invalidate?: () => void
}

const profileCtx = new AsyncLocalStorage<Profile>()
// A test's profile, for tool calls made outside withProfile (_seedStateForTests).
let _seeded: Profile | null = null

/** Runs `fn` against `profile`: { state, user: { id, name }, api?: { base, token }, scopes? }. */
export function withProfile<T>(profile: Profile, fn: () => T): T {
  useZoneOf(profile.state)
  return profileCtx.run({ ...profile, state: profile.state ? shaped(profile.state) : null }, fn)
}

// The tools work out "today", weekdays and clock times ("I trained at 18:00") with the local Date
// of the app's own helpers (src/apps/client/lib), which read the process's zone. In a container that
// is UTC, where a Halifax evening is already tomorrow (#92), so the process takes the profile's
// zone before a tool runs: S.tz, which the phone stamps on every load, else a reminder's. Node
// reads process.env.TZ again when it is set. One owner per server, so one zone; a profile without
// one leaves the process's zone as it is (on stdio, the user's own machine's).
const isZone = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try {
    // oxlint-disable-next-line no-new -- built only to see whether the zone is accepted
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}
export function zoneOf(state: unknown): string | null {
  const S = state && typeof state === 'object' ? (state as Record<string, unknown>) : null
  for (const tz of [S?.tz, tzOf(S?.reminder), tzOf(S?.checkinReminder)]) if (isZone(tz)) return tz
  return null
}
// A reminder's zone, when the reminder is an object.
const tzOf = (r: unknown): unknown => (r && typeof r === 'object' && 'tz' in r ? r.tz : undefined)
export function useZoneOf(state: unknown): void {
  const tz = zoneOf(state)
  // oxlint-disable-next-line node/no-process-env -- not a setting: this is how Node is told its zone
  if (tz && process.env.TZ !== tz) process.env.TZ = tz
}
/** The profile of the request in hand, or null outside one. */
export const currentProfile = (): Profile | null => profileCtx.getStore() ?? _seeded

// Returns the state object, or null for a profile with nothing on the server yet.
export function getState(): State | null {
  return currentProfile()?.state ?? null
}

// The profile's revision as the server gave it (the records' cursor), or null.
export function getRevision(): number | null {
  const p = currentProfile()
  if (typeof p?.rev === 'number') return p.rev
  return typeof p?.state?._rev === 'number' ? p.state._rev : null
}

// Returns the user (id + name).
export function getUser(): { id: string | null; name: string; created: null } {
  const p = currentProfile()
  // A profile always has its user; only a test's may come without.
  return p?.user
    ? { id: p.user.id, name: p.user.name || 'Profile', created: null }
    : { id: null, name: 'Profile', created: null }
}

// The profile the request in hand reads, which a write must be for too; null outside a request.
export function localUid(): string | null {
  return currentProfile()?.user?.id || null
}

// Drop the cached profile, so the next read sees a write a tool just made.
export function invalidate(): void {
  profileCtx.getStore()?.invalidate?.()
}

// Test-only: work against a passed-in state.
export function _seedStateForTests(state: State | null): void {
  _seeded = { state, user: { id: 'test-uid', name: 'Test' } }
}

// A stored profile as the tools read it: the app's defaults under it, and an exercise merged into
// another in the app (#656, lib/exercise-merge.ts) read as the one it went into wherever a copy
// still names it, the way the app's own copies are brought in line when they meet.
function shaped(stored: State): State {
  const st: State = Object.assign({}, defaultsShape(), stored)
  try {
    applyExerciseMerges(st)
  } catch {
    /* the copy as stored, then */
  }
  return st
}

function defaultsShape(): State {
  return {
    unit: 'kg',
    restSec: 90,
    sound: true,
    theme: 'dark',
    accent: 'lime',
    body: 'male',
    targetW: null,
    bodyweight: [],
    routines: [],
    week: {},
    dayPlan: {},
    exWeights: {},
    workouts: [],
    customEx: [],
    reminder: { on: false, time: '08:00', tz: null }
  }
}
