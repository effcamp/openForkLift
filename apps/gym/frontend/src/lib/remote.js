// Mobile build only: "connect to my server" mode (see mobile.js's header comment for why the
// mobile flavor has no backend at all by default). This is the alternative: signing the app in to
// your own ForkLift server instead of keeping data device-local.
//
// The app signs in with the owner's password and gets a device token, which it sends as a
// Bearer from then on (api/server.js POST /api/login/device, docs/WAVE2_DESIGN.md). The token
// does not expire while it is used; Settings in a browser lists it and can sign it out.
import { deviceSignIn, setRemoteAuth } from './api.js'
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

export async function loadRemote() {
  return loadRemoteFile()
}

export async function chooseLocal() {
  await saveRemoteFile({ mode: 'local' })
}

// The server's Cloudflare Access token goes with it (lib/cf-access.js).
export async function forgetRemote() {
  await saveRemoteFile({ mode: 'local' })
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
  await saveRemoteFile({ mode: 'remote', base, token, user })
  return user
}
