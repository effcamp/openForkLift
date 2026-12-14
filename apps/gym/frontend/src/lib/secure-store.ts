// Small secrets on the phone: the platform's secure storage (the Keychain on iOS, the
// Keystore-backed EncryptedSharedPreferences on Android) and nowhere else. Never in S (which syncs
// and exports), never in localStorage (which the WebView evicts and any page on the same origin can
// read). Users: lib/cf-access.ts (the Cloudflare Access service token) and lib/remote.js (the
// device token). Upstream kept the AI Coach's API key and the sister-app link's token here too;
// both are cut.
//
// The plugin is imported lazily and every call is wrapped: on a plain web dev run it stores
// to localStorage by its own admission, and in a test there is no platform at all. In both
// cases the fallback is a process-local map that forgets on reload, which is the honest
// behaviour for a place that cannot keep a secret.
import { textOf } from './text.ts'

// The part of the secure storage plugin this uses.
interface SecurePlugin {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: string, convertDate?: boolean, sync?: boolean, access?: number) => Promise<void>
  remove: (key: string) => Promise<unknown>
}
const memory = new Map<string, string>()

// The loaded plugin travels inside a plain object, never as a promise's own value (no `await`
// or `.then` may ever hand the proxy back bare — the wrapper below is the whole point). Capacitor's
// registerPlugin() hands out a Proxy that answers EVERY property name with a native-method
// wrapper — `then` included — so a promise that resolves to the proxy itself takes it for a
// thenable, calls SecureStorage.then() on the native side ("not implemented on android"), and
// never settles. That one await once hung every caller on the phone (upstream issues #42, #58).
let pluginPromise: Promise<{ store: SecurePlugin | null }> | null = null
function plugin(): Promise<{ store: SecurePlugin | null }> {
  pluginPromise ??= import('@aparajita/capacitor-secure-storage')
    .then(m => ({
      store: typeof m.SecureStorage?.get === 'function' ? (m.SecureStorage as unknown as SecurePlugin) : null
    }))
    .catch(() => ({ store: null }))
  return pluginPromise
}

// A native call that never answers must not hang a screen behind a greyed-out button (upstream
// issue #42, one Android 16 phone). After this long the platform store is treated as unavailable and the process-local map takes over.
const NATIVE_TIMEOUT_MS = 4000
export const withTimeout = <T>(promise: Promise<T>, ms: number = NATIVE_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const tm = setTimeout(() => reject(new Error('secure storage timed out')), ms)
    void promise.then(resolve, reject).finally(() => clearTimeout(tm))
  })

// Any small secret under a key of its own.
export async function secureGet(key: string): Promise<string | null> {
  const { store: p } = await plugin()
  if (p) {
    try {
      const v = await withTimeout(p.get(key))
      return typeof v === 'string' && v ? v : null
    } catch {
      /* fall through */
    }
  }
  return memory.get(key) || null
}
// The same read, except that a platform store which is there and fails (a timeout, the iOS
// Keychain refusing a whenUnlocked item while the phone is locked and the app was started in the
// background) throws instead of answering "nothing saved". A caller that would otherwise forget a
// secret it holds (lib/cf-access.ts, #1529) can tell the two apart.
export class SecureReadError extends Error {}
export async function secureRead(key: string): Promise<string | null> {
  const { store: p } = await plugin()
  if (!p) return memory.get(key) || null
  try {
    const v = await withTimeout(p.get(key))
    if (typeof v === 'string' && v) return v
  } catch (e) {
    if (memory.has(key)) return memory.get(key) ?? null
    throw new SecureReadError((e instanceof Error && e.message) || 'secure storage unreadable')
  }
  return memory.get(key) || null
}
// iOS only, ignored elsewhere: the Keychain's accessibility for an item. AFTER_FIRST_UNLOCK can be
// read while the phone is locked, once it has been unlocked since the restart.
export const AFTER_FIRST_UNLOCK = 2
export async function secureSet(key: string, value: unknown, { access }: { access?: number } = {}): Promise<void> {
  const v = textOf(value || '').trim()
  if (!v) return secureRemove(key)
  const { store: p } = await plugin()
  if (p) {
    try {
      await withTimeout(access != null ? p.set(key, v, false, undefined, access) : p.set(key, v))
      memory.delete(key)
      return
    } catch {
      /* fall through */
    }
  }
  memory.set(key, v)
}
// Whether `key` is held by the platform store itself, not only by the process-local map that
// forgets on restart. A caller that wants to drop its own copy of a secret asks this first.
export async function securePersisted(key: string): Promise<boolean> {
  const { store: p } = await plugin()
  if (!p) return false
  try {
    const v = await withTimeout(p.get(key))
    return typeof v === 'string' && !!v
  } catch {
    return false
  }
}
export async function secureRemove(key: string): Promise<void> {
  const { store: p } = await plugin()
  if (p) {
    try {
      await withTimeout(p.remove(key))
    } catch {
      /* nothing to clear */
    }
  }
  memory.delete(key)
}
