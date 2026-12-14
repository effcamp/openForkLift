/* The one way the MCP server reads and writes: through the openGym api, with a scoped token
   (ogt_…, Settings → API tokens). The api keeps the profile as records in Postgres; its token
   routes (/api/token/*) hand the token only its categories and write a change as records, over
   the exact revision it read.

   The token only ever travels over https (plain http to this machine aside), and it is never put
   into a result or an error message. */

import { currentProfile } from './state.js'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
// What a session token is made of (api/server.ts makeSession: `uid:exp:ver` and a base64url MAC).
// Checked before it goes into a header, because the header check's own error quotes the value.
const TOKEN_CHARS = /^[A-Za-z0-9._:~+/=-]+$/
const TIMEOUT_MS = 15000

function fail(code, message, extra) {
  const err = new Error(message)
  err.code = code
  if (extra) Object.assign(err, extra)
  return err
}

/** The server's base URL, checked: https, or http to this machine. Throws ENOCONFIG. */
export function apiBase(raw) {
  let u
  try { u = new URL(String(raw || '').trim()) } catch {
    throw fail('ENOCONFIG', 'FORKLIFT_URL is not a URL: the address you open ForkLift at, e.g. https://gym.example.com')
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) {
    throw fail('ENOCONFIG', 'FORKLIFT_URL must be https:// (plain http only for localhost): the token it carries is a full sign-in to your profile')
  }
  // A subpath install (/gym) keeps its path; the routes hang off it.
  return u.origin + u.pathname.replace(/\/+$/, '')
}

/** Whether a token is a scoped one (Settings → API tokens, api/tokens.js). */
export const isScoped = token => typeof token === 'string' && token.startsWith('ogt_')

/** The routes a token reads and writes the profile through (/api/token/*, which hand it only
 *  its categories). */
export const profilePaths = () => ({ me: '/api/token/me', data: '/api/token/data', rev: '/api/token/data/rev' })

/** { base, token } from the environment, or ENOCONFIG saying what to set. Inside a request the
 *  HTTP server took (http.js), the token that request carried, whatever the environment says. */
export function apiConfig(env = process.env) {
  const ctx = currentProfile()
  if (ctx?.api) return ctx.api
  // OPENGYM_*: the 0.1.0 names, still read when the new ones are unset or blank.
  const url = env.FORKLIFT_URL?.trim() || env.OPENGYM_URL?.trim() || ''
  const token = env.FORKLIFT_TOKEN?.trim() || env.OPENGYM_TOKEN?.trim() || ''
  if (!url || !token) {
    throw fail('ENOCONFIG', 'this MCP server reads and writes through your ForkLift server: set FORKLIFT_URL and FORKLIFT_TOKEN (an API token from Settings → API tokens) in its config (mcp/README.md)')
  }
  if (!TOKEN_CHARS.test(token)) {
    throw fail('ENOCONFIG', 'FORKLIFT_TOKEN has characters a token never has (a line break or space from copying it?): paste it again as one line')
  }
  const base = apiBase(url)
  if (!isScoped(token)) {
    throw fail('ENOCONFIG', 'FORKLIFT_TOKEN must be an API token (it starts with ogt_): make one in Settings → API tokens. The ForkLift server no longer serves the whole profile to a signed-in session.')
  }
  return { base, token }
}

/**
 * One request. Resolves { status, body } for 2xx and 409 (a conflict is the caller's to merge);
 * throws EAUTH, ETOOBIG, EAPI otherwise. `fetchImpl` is for tests.
 */
export async function apiFetch(cfg, path, { method = 'GET', body, timeoutMs = TIMEOUT_MS, fetchImpl = fetch } = {}) {
  let res
  try {
    res = await fetchImpl(cfg.base + path, {
      method,
      headers: { authorization: 'Bearer ' + cfg.token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      // Never followed: a redirect to http:// or to another host would replay the profile (or,
      // there, whatever FORKLIFT_URL promised.
      redirect: 'manual',
    })
  } catch (e) {
    // Only a code or a name, never the exception's text: some of them quote what was sent.
    const why = e?.name === 'TimeoutError' ? `no answer within ${timeoutMs / 1000} s` : (e?.cause?.code || e?.name || 'network error')
    throw fail('EAPI', `could not reach the ForkLift server at ${cfg.base} (${why})`)
  }
  if (res.status >= 300 && res.status < 400) {
    throw fail('EAPI', `the ForkLift server at ${cfg.base} redirects (${res.status}); set FORKLIFT_URL to the https address ForkLift is actually served at`, { status: res.status })
  }
  let data = null
  try { data = await res.json() } catch { /* an HTML error page from a proxy: the status says enough */ }
  if (res.ok || res.status === 409) return { status: res.status, body: data }
  if (res.status === 401) {
    throw fail('EAUTH', 'the ForkLift server did not accept this token: it was revoked, it expired, or the profile signed out everywhere. Make a new one in Settings → API tokens.')
  }
  if (res.status === 403 && data?.code === 'scope') {
    throw fail('ESCOPE', 'this token may not make that change: give it "Change directly" for that category in Settings → API tokens (a new token), or make the change in the app. Nothing was saved.', { status: 403 })
  }
  if (res.status === 429) throw fail('ERATE', 'the ForkLift server says this token made too many requests; wait a minute and try again', { status: 429 })
  if (res.status === 413) throw fail('ETOOBIG', 'the profile is larger than the server accepts in one write (MAX_BODY); nothing was saved')
  const said = data && typeof data.error === 'string' ? `: ${data.error.slice(0, 200)}` : ''
  throw fail('EAPI', `the ForkLift server answered ${res.status}${said}`, { status: res.status })
}
