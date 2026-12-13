// Updates of the Android app from inside the app (the OnUpdate plugin, mobile/android): the app asks
// the project site which build is the newest, downloads that APK and hands it to Android's
// installer. Nothing here does anything outside the Android app.
import { callNative, hasPlugin } from './native'

export interface UpdateState {
  version: string
  build: number
  latest?: { version: string; build: number; size: number; notes: string }
  available?: boolean
  /** a newer build exists, but it needs a newer Android than this phone has */
  tooOld?: boolean
}

export type UpdateErrorCode = 'offline' | 'server' | 'space' | 'checksum' | 'package' | 'permission' | 'busy' | 'current' | 'installer' | 'unknown'

const CODES: UpdateErrorCode[] = ['offline', 'server', 'space', 'checksum', 'package', 'permission', 'busy', 'current', 'installer']

/** Capacitor rejects with { code, message }; anything else is "unknown". */
export function updateErrorCode(e: unknown): UpdateErrorCode {
  const code = (e as { code?: unknown } | null)?.code
  return CODES.includes(code as UpdateErrorCode) ? (code as UpdateErrorCode) : 'unknown'
}

export const canUpdateInApp = () => hasPlugin('OnUpdate')

const CACHE = 'on-update-check'
const CACHE_MS = 6 * 3600_000

type Cached = { at: number; state: UpdateState }

function readCache(): Cached | null {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as Cached | null
    return c && typeof c.at === 'number' && c.state ? c : null
  } catch {
    return null
  }
}

/** Ask the project site. `fresh` skips the answer remembered from the last few hours. */
export async function checkUpdate(fresh = false): Promise<UpdateState> {
  const cached = readCache()
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) {
    // the remembered answer is only good while the same build is installed
    const now = await callNative<UpdateState>('OnUpdate', 'info')
    if (now.build === cached.state.build) return cached.state
  }
  const state = await callNative<UpdateState>('OnUpdate', 'check')
  try {
    localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), state } satisfies Cached))
  } catch {
    // private mode or full storage: it simply asks again next time
  }
  return state
}

/** Was the app opened by tapping the "update available" notification? True once. */
export async function openedFromUpdateNotification(): Promise<boolean> {
  if (!canUpdateInApp()) return false
  try {
    return !!(await callNative<{ fromNotification?: boolean }>('OnUpdate', 'opened')).fromNotification
  } catch {
    return false
  }
}

type ListenerBridge = { addListener?: (plugin: string, event: string, cb: (data: { percent?: number }) => void) => { remove?: () => void } | undefined }

/**
 * Download and open Android's installer. Resolves when the installer is on screen; the app is
 * replaced and restarted by Android after the person confirms there.
 */
export async function installUpdate(onProgress: (percent: number) => void): Promise<void> {
  const cap = (window as unknown as { Capacitor?: ListenerBridge }).Capacitor
  const sub = cap?.addListener?.('OnUpdate', 'progress', (d) => {
    if (typeof d?.percent === 'number') onProgress(d.percent)
  })
  try {
    await callNative('OnUpdate', 'install')
  } finally {
    sub?.remove?.()
  }
}

export function megabytes(bytes: number): string {
  return bytes > 0 ? `${Math.max(1, Math.round(bytes / 1_000_000))} MB` : ''
}
