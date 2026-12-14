// The one API (docs/WAVE3.md, step 2.4): the gym API serves these route handlers under
// /api/nutrition/v1/* and does the sign-in itself. Around each request it hands over only whether
// the caller is the owner; authenticate() then answers with the one local user and never reads a
// cookie or a token of its own.
import { AsyncLocalStorage } from 'node:async_hooks'

export interface HostAuth {
  signedIn: boolean
}

export const hostAuth = new AsyncLocalStorage<HostAuth>()
