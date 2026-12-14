// Mobile build only: the phone signed in to your own ForkLift server. There is no phone-only mode
// any more (the food screens need the server): an unpaired phone shows the connect screen.
//
// The app signs in with the owner's password and gets a device token, which it sends as a
// Bearer from then on (api/server.js POST /api/login/device, docs/WAVE2_DESIGN.md). The server
// signs a device out after 180 days unused and replaces its token once a month (adoptDeviceToken);
// Settings lists it and can sign it out.
//
// The token lives in the platform's secure storage (lib/secure-store.js: the Keystore on Android),
// not in the pairing file, which keeps only the server and the account. Only when the secure store
// will not hold it (a plain web run, or a phone whose Keystore refuses) does the file keep it, so a
// paired phone is never unpaired by a failed write. A pairing made before this moves on the next
// start (loadRemote).
import { deviceSignIn, setRemoteAuth } from './api.js'
import { secureRead, secureSet, secureRemove, securePersisted, AFTER_FIRST_UNLOCK } from './secure-store.js'
import { loadRemoteFile, saveRemoteFile } from './mobile.js'
import { clearCfAccess } from './cf-access.js'
import { httpsOnlyBuild } from './channel.js'
import { t } from './i18n-core.js'

// A release APK talks to its server over https only: Android refuses cleartext for it
// (res/xml/network_security_config.xml) and the WebView refuses mixed content (MainActivity).
// Said here before any request, so pairing fails with a reason instead of a network error.
// The phone itself (localhost) is no network, and a debug APK may use plain http for development.
export function httpsRequired(base, httpsOnly) {
  if (!httpsOnly || !/^http:\/\//i.test(base)) return false
  return !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(new URL(base).hostname)
}

// Accepts what someone actually types: bare host, no scheme, trailing slash, stray whitespace.
// Defaults to https:// (self-hosting docs already push for HTTPS; the one exception, localhost,
// still parses fine without a scheme). Returns null for anything that isn't a usable URL at all.
export function normalizeServerUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s
  try {
    const u = new URL(withScheme)
    if (!u.hostname) return null
    return u.origin + u.pathname.replace(/\/+$/, '')
  } catch (e) { return null }
}

const TOKEN_KEY = 'forklift.deviceToken'
const READ_RETRY_MS = 1000

// The token goes into the secure store; the file keeps it only when that store did not take it.
async function savePairing({ token, ...rest }) {
  await secureSet(TOKEN_KEY, token, { access: AFTER_FIRST_UNLOCK })
  const held = !!token && await securePersisted(TOKEN_KEY)
  await saveRemoteFile(held ? rest : { ...rest, token })
}

// A read that fails once is tried again after a moment. If it still fails the pairing comes back
// without a token: the server then refuses this phone and the app says so, with the pairing and
// everything owed kept, so signing in again picks up from there.
async function readToken() {
  for (let i = 0; i < 2; i++) {
    try { return (await secureRead(TOKEN_KEY)) || '' } catch {
      if (i === 0) await new Promise(r => setTimeout(r, READ_RETRY_MS))
    }
  }
  return ''
}

export async function loadRemote() {
  const data = await loadRemoteFile()
  if (!data || data.mode !== 'remote') return data
  // Still in the file: paired before the token moved, or the secure store would not take it
  // last time. Tried again now; the file lets go of it only once the store holds it.
  if (data.token) {
    await savePairing(data)
    return data
  }
  return { ...data, token: await readToken() }
}

// A replacement token from the server (GET /api/me's `deviceToken`, after a rotation): stored
// where the old one was, then used for every request. Saved first, so a crash in between leaves
// the old token, which the server still takes until the new one is used.
export async function adoptDeviceToken(token) {
  if (typeof token !== 'string' || !token) return
  const data = await loadRemoteFile()
  if (!data || data.mode !== 'remote') return
  const { token: _old, ...rest } = data
  await savePairing({ ...rest, token })
  setRemoteAuth(data.base, token)
}

// Unpairs the phone (Disconnect): the connect screen comes next. The server's Cloudflare Access
// token goes with it (lib/cf-access.js). A file from before the local mode was cut says
// { mode: 'local' }; boot() treats it the same: not paired.
export async function forgetRemote() {
  await secureRemove(TOKEN_KEY)
  await saveRemoteFile({ mode: 'unpaired' })
  setRemoteAuth('', null)
  await clearCfAccess()
}

// What the phone is called in the server's list of signed-in devices.
export function deviceLabel(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent) {
  const m = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(String(ua || ''))
  const model = m && m[1] && !/^(K|wv)$/.test(m[1].trim()) ? m[1].trim() : ''
  return (model ? model : 'Phone').slice(0, 60)
}

// Signs in with the password (or, with `name`, makes the owner on a new server), wires api.js
// at the resolved base, and persists the connection so boot() can restore it on the next launch.
export async function connect(rawUrl, password, { name = '' } = {}) {
  const base = normalizeServerUrl(rawUrl)
  if (!base) throw new Error('Enter a valid server address')
  if (httpsRequired(base, await httpsOnlyBuild())) throw new Error(t('This app only connects to servers over https://.'))
  const { token, user } = await deviceSignIn(base, String(password || ''), { name: String(name || '').trim(), label: deviceLabel() })
  setRemoteAuth(base, token)
  await savePairing({ mode: 'remote', base, token, user })
  return user
}
