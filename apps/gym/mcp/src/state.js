/* opengym-mcp state: the profile a tool call reads. It always comes from the openGym api
   (remote.js), read with a scoped token: the server keeps the profile as records in Postgres, so
   there is no file to read here any more. withProfile() runs a tool call against the profile of
   the request in hand; two requests at once never see each other's (AsyncLocalStorage follows
   each one through its awaits). */
import { AsyncLocalStorage } from 'node:async_hooks'
import { applyExerciseMerges } from '../../frontend/src/lib/exercise-merge.js'

const profileCtx = new AsyncLocalStorage()
// A test's profile, for tool calls made outside withProfile (_seedStateForTests).
let _seeded = null

/** Runs `fn` against `profile`: { state, user: { id, name }, api?: { base, token }, scopes? }. */
export function withProfile(profile, fn) {
  return profileCtx.run({ ...profile, state: profile.state ? shaped(profile.state) : null }, fn)
}
/** The profile of the request in hand, or null outside one. */
export const currentProfile = () => profileCtx.getStore() || _seeded

// Returns the state object, or null for a profile with nothing on the server yet.
export function getState() {
  return currentProfile()?.state ?? null
}

// The profile's revision as the server gave it (the records' cursor), or null.
export function getRevision() {
  const p = currentProfile()
  if (typeof p?.rev === 'number') return p.rev
  return typeof p?.state?._rev === 'number' ? p.state._rev : null
}

// Returns the user (id + name).
export function getUser() {
  const p = currentProfile()
  return p ? { id: p.user.id, name: p.user.name || 'Profile', created: null } : { id: null, name: 'Profile', created: null }
}

// The profile the request in hand reads, which a write must be for too; null outside a request.
export function localUid() {
  return currentProfile()?.user?.id || null
}

// Drop the cached profile, so the next read sees a write a tool just made.
export function invalidate() {
  profileCtx.getStore()?.invalidate?.()
}

// Test-only: work against a passed-in state.
export function _seedStateForTests(state) {
  _seeded = { state, user: { id: 'test-uid', name: 'Test' } }
}

// A stored profile as the tools read it: the app's defaults under it, and an exercise merged into
// another in the app (#656, lib/exercise-merge.js) read as the one it went into wherever a copy
// still names it, the way the app's own copies are brought in line when they meet.
function shaped(stored) {
  const st = Object.assign({}, defaultsShape(), stored)
  try { applyExerciseMerges(st) } catch { /* the copy as stored, then */ }
  return st
}

function defaultsShape() {
  return {
    unit: 'kg', restSec: 90, sound: true, lang: 'en',
    theme: 'dark', accent: 'lime', body: 'male', targetW: null,
    bodyweight: [], routines: [], week: {}, dayPlan: {},
    exWeights: {}, workouts: [], customEx: [], gifSize: 'full',
    reminder: { on: false, time: '08:00', tz: null }
  }
}
