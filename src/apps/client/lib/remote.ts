// Mobile build only: the phone signed in to your own ForkLift server. There is no phone-only mode
// any more (the food screens need the server): an unpaired phone shows the connect screen.
//
// The app signs in with the owner's password and gets a device token, which it sends as a
// Bearer from then on (src/services/api/server.ts POST /api/login/device, docs/ARCHITECTURE.md). The server
// signs a device out after 180 days unused; Settings lists it and can sign it out.
//
// The token lives in the platform's secure storage (lib/secure-store.ts: the Keystore on Android);
// which server it is for, and whose account, is in the app's save (store/profile/save.ts). Only when the
// secure store will not hold it (a plain web run, or a phone whose Keystore refuses) does a file of its own
// keep it, which stays out of Android's backups (backup_rules.xml): a backup is no place for a credential.
import { deviceSignIn, setRemoteAuth } from './api.ts'
import { secureRead, secureSet, secureRemove, securePersisted, AFTER_FIRST_UNLOCK } from './secure-store.ts'
import { dropFile, readFile, writeFile } from './save-file.ts'
import { clearCfAccess } from './cf-access.ts'
import { pauseFood } from './food-waiting.ts'
import { httpsOnlyBuild } from './build-info.ts'
import { t } from '@forklift/core/i18n'

// A release APK talks to its server over https only: Android refuses cleartext for it
// (res/xml/network_security_config.xml) and the WebView refuses mixed content (MainActivity).
// Said here before any request, so pairing fails with a reason instead of a network error.
// The phone itself (localhost) is no network, and a debug APK may use plain http for development.
export function httpsRequired(base: string, httpsOnly: boolean): boolean {
  if (!httpsOnly || !/^http:\/\//i.test(base)) return false
  return !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(new URL(base).hostname)
}

// Accepts what someone actually types: bare host, no scheme, trailing slash, stray whitespace.
// Defaults to https:// (self-hosting docs already push for HTTPS; the one exception, localhost,
// still parses fine without a scheme). Returns null for anything that isn't a usable URL at all.
export function normalizeServerUrl(raw: unknown): string | null {
  const s = String(raw || '').trim()
  if (!s) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s
  try {
    const u = new URL(withScheme)
    if (!u.hostname) return null
    return u.origin + u.pathname.replace(/\/+$/, '')
  } catch {
    return null
  }
}

const TOKEN_KEY = 'forklift.deviceToken'
const READ_RETRY_MS = 1000

const TOKEN_FILE = 'forklift-token.json'

/** Keeps the token for the next start, with the server it is for: in the secure store, and only when that did not take it in
    the file. The save names the server too, a moment later: an app closed in between has another one there. */
export async function keepToken(token: string, server: string): Promise<void> {
  await secureSet(TOKEN_KEY, JSON.stringify({ token, server }), { access: AFTER_FIRST_UNLOCK })
  if (await securePersisted(TOKEN_KEY)) await dropFile(TOKEN_FILE).catch(() => {})
  else await writeFile(TOKEN_FILE, JSON.stringify({ token, server })).catch(() => {}) // no room: signed in until the app closes
}

/** What `keepToken` kept, for `server`: '' when it is another one's. The versions up to v0.71 kept the token by itself. */
function tokenFor(server: string, kept: string): string {
  let of: { token?: unknown; server?: unknown } = { token: kept }
  try {
    const read: unknown = JSON.parse(kept)
    if (read && typeof read === 'object') of = read
  } catch {
    // the token by itself
  }
  return typeof of.token === 'string' && (of.server === undefined || of.server === server) ? of.token : ''
}

/** The token for `server`, '' when this phone has none. A read that fails is tried once more after a moment. Rejects when that fails too:
    a secure store that is slow or locked does not say that there is none, so the caller asks again (lib/api.ts). */
export async function readToken(server: string): Promise<string> {
  let failed: unknown = null
  for (let i = 0; i < 2; i++) {
    try {
      const kept = await secureRead(TOKEN_KEY)
      const token = tokenFor(server, kept ?? '')
      if (token) return token
      failed = null // none, or another server's: this one's may be in the file
      break
    } catch (e) {
      failed = e
      if (i === 0) await new Promise(r => setTimeout(r, READ_RETRY_MS))
    }
  }
  const token = tokenFor(server, (await readFile(TOKEN_FILE).catch(() => null)) ?? '')
  if (!token && failed) throw failed as Error
  return token
}

// Unpairs the phone (Disconnect): the connect screen comes next. The server's Cloudflare Access
// token goes with it (lib/cf-access.ts).
export async function forgetRemote(): Promise<void> {
  await secureRemove(TOKEN_KEY)
  await dropFile(TOKEN_FILE).catch(() => {})
  setRemoteAuth('', null)
  await clearCfAccess()
}

// What the phone is called in the server's list of signed-in devices.
export function deviceLabel(ua: unknown = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  const m = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(String(ua || ''))
  const model = m && m[1] && !/^(K|wv)$/.test(m[1].trim()) ? m[1].trim() : ''
  return (model ? model : 'Phone').slice(0, 60)
}

// Signs in with the password (or, with `name`, makes the owner on a new server), wires api.ts
// at the resolved base, and persists the connection so boot() can restore it on the next launch.
export async function connect(
  rawUrl: unknown,
  password: unknown,
  { name = '' }: { name?: unknown } = {}
): Promise<unknown> {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  if (httpsRequired(base, await httpsOnlyBuild()))
    throw new Error(t('This app only connects to servers over https://.'))
  const { token, user } = await deviceSignIn(base, String(password || ''), {
    name: String(name || '').trim(),
    label: deviceLabel()
  })
  await keepToken(token, base)
  // Last: until the account is switched over, right after this, requests are still the one's before. Food that waits may
  // go again once the store has said whose it is.
  pauseFood()
  setRemoteAuth(base, token)
  return user
}
