// A problem report (docs/PROBLEM_REPORTS.md): what it holds, and getting it to the server, which
// files it. A report that cannot be sent now waits in IndexedDB (a screenshot is too big for
// localStorage) and goes when the server is back.
import { clockOf, dayOf, zoneHere } from '@forklift/core/time'
import type { AppRouterInputs } from './trpc.ts'
import { trpcClient } from './trpc.ts'
import type { ApiError } from './api.ts'
import { MOBILE } from './mobile.ts'
import { cleanRoute, note, scrub, trail, type TrailLine } from './trail.ts'

export type Report = AppRouterInputs['reports']['send']

/* ---------- the Android side (ReportPlugin.java) ---------- */

interface ReportPlugin {
  screenshot(): Promise<{ data: string }>
  info(): Promise<{ info: Record<string, string> }>
  addListener(event: 'screenshotTaken', fn: () => void): Promise<unknown>
}
let plugin: Promise<ReportPlugin | null> | null = null
const native = (): Promise<ReportPlugin | null> =>
  (plugin ??= (async () => {
    if (!MOBILE) return null
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('Report')) return null
    const p = registerPlugin<ReportPlugin>('Report')
    // Not `p` itself: a Capacitor plugin answers any property, `then` too, and awaiting one hangs.
    return {
      screenshot: () => p.screenshot(),
      info: () => p.info(),
      addListener: (event: 'screenshotTaken', fn: () => void) => p.addListener(event, fn)
    }
  })().catch(() => null))

/** The app's own window as it is now, a JPEG as base64; null where the app cannot take one (a browser). */
export async function takeScreenshot(): Promise<string | null> {
  try {
    return (await (await native())?.screenshot())?.data ?? null
  } catch {
    return null
  }
}
/** Calls `fn` when the person takes a screenshot of the app with the phone's buttons (Android 14 and up). */
export async function onScreenshot(fn: () => void): Promise<void> {
  try {
    await (await native())?.addListener('screenshotTaken', fn)
  } catch {
    /* an older APK */
  }
}

/* ---------- what it holds ---------- */

const two = (n: number) => String(n).padStart(2, '0')
/** '2026-12-15 15:13:50', by the device's clock. */
const stamp = (at: number) => `${dayOf(at)} ${clockOf(at)}:${two(Math.floor(at / 1000) % 60)}`
const lineText = (l: TrailLine) => `${stamp(l.at).slice(5)}  ${l.text}`

/** The screen that is open, from the app's address (a HashRouter: everything is after the #). */
export function routeNow(hash: string = location.hash): string {
  const [path = '/', search = ''] = hash.replace(/^#/, '').split('?')
  return cleanRoute(path || '/', search)
}

/** Versions, the device, and (Android) how the app's last runs ended. */
export async function deviceInfo(): Promise<Record<string, string>> {
  const root = document.documentElement
  let fromPhone: Record<string, string> = {}
  try {
    fromPhone = (await (await native())?.info())?.info ?? {}
  } catch {
    /* an older APK: what the page knows has to do */
  }
  return {
    App: `${__APP_VERSION__} (${MOBILE ? 'Android app' : 'web'})`,
    ...fromPhone,
    Browser: navigator.userAgent,
    Window: `${innerWidth}x${innerHeight} at ${devicePixelRatio}`,
    'Font size': getComputedStyle(root).fontSize,
    Theme: root.dataset.theme ?? '?',
    Online: navigator.onLine ? 'yes' : 'no'
  }
}

/** What the sheet collects the moment it is asked for, so that opening it is not part of the report. */
export interface Moment {
  at: number
  route: string
  trail: string[]
  screenshot: string | null
}
export async function captureMoment(withScreenshot: boolean): Promise<Moment> {
  const at = Date.now()
  const moment = { at, route: routeNow(), trail: trail().map(lineText) }
  // Never in a picture that may be published: a new API token, on the screen in full once, and one's own picture and note of
  // where the tape goes (components/SpotPlace.tsx).
  const secret = document.querySelector('.intg-secret, .own-place')
  return { ...moment, screenshot: withScreenshot && !secret ? await takeScreenshot() : null }
}

export function buildReport(
  m: Moment,
  info: Record<string, string>,
  text: string,
  id: string = crypto.randomUUID()
): Report {
  return {
    id,
    at: m.at,
    when: `${stamp(m.at)} (${zoneHere()})`,
    route: m.route.slice(0, 300),
    info: Object.fromEntries(Object.entries(info).map(([k, v]) => [k.slice(0, 60), scrub(v).slice(0, 500)])),
    trail: m.trail,
    ...(text.trim() ? { note: text.trim().slice(0, 5000) } : {}),
    ...(m.screenshot ? { screenshot: { data: m.screenshot } } : {})
  }
}

/* ---------- sending ---------- */

const DB = 'forklift-reports'
const STORE = 'waiting'

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    const fail = (r: IDBRequest) => () => reject(r.error ?? new Error('indexedDB request failed'))
    open.addEventListener('upgradeneeded', () => open.result.createObjectStore(STORE, { keyPath: 'id' }))
    open.addEventListener('error', fail(open))
    open.addEventListener('success', () => {
      const db = open.result
      const tx = db.transaction(STORE, mode)
      const r = run(tx.objectStore(STORE))
      tx.addEventListener('complete', () => {
        db.close()
        resolve(r.result)
      })
      tx.addEventListener('abort', () => {
        db.close()
        reject(tx.error ?? new Error('indexedDB transaction failed'))
      })
    })
  })
}
/** The reports that still wait on this device. */
export const waitingReports = (): Promise<Report[]> =>
  store<Report[]>('readonly', s => s.getAll() as IDBRequest<Report[]>).catch(() => [])

// Longer than other calls: a screenshot over a slow uplink.
const send = (r: Report) => trpcClient.reports.send.mutate(r, { context: { alone: true, timeout: 120_000 } })

let sending: Promise<void> | null = null
const refused = new Set<string>()
/** Sends what waits, oldest first, until the server cannot be reached. */
export function sendWaiting(): Promise<void> {
  sending ??= (async () => {
    for (const r of (await waitingReports()).sort((a, b) => a.at - b.at)) {
      try {
        await send(r)
      } catch (e) {
        const { status } = e as ApiError
        // Refused for what it is: sending it again would be refused again. A proxy may allow less
        // than the server does, so one that is too large goes once more without its picture.
        if (status === 413 && r.screenshot) {
          const { screenshot: _left, ...rest } = r
          await store('readwrite', s =>
            s.put({ ...rest, note: `${r.note ?? ''}\n(The screenshot was too large to send.)` })
          )
        } else if (status === 400 || status === 413) {
          refused.add(r.id)
          await store('readwrite', s => s.delete(r.id))
        }
        note(`report not sent: ${status ?? 'no answer'}`)
        return
      }
      await store('readwrite', s => s.delete(r.id))
    }
  })()
    .catch(() => {})
    .finally(() => {
      sending = null
    })
  return sending
}

/** Keeps the report on the device, then tries to send it. Throws when the server refuses it. */
export async function submitReport(r: Report): Promise<'sent' | 'waiting'> {
  try {
    await store('readwrite', s => s.put(r))
  } catch {
    // No IndexedDB (a private window): now or never.
    await send(r)
    return 'sent'
  }
  await sending // one already going may have read the list before this one was in it
  await sendWaiting()
  if (refused.has(r.id)) throw new Error('the server refused the report')
  return (await waitingReports()).some(x => x.id === r.id) ? 'waiting' : 'sent'
}

/** Sends what waits now and whenever the app has a chance to (start.tsx, once signed in). */
export function startReports(signedIn: () => boolean): void {
  const go = () => {
    if (signedIn() && !document.hidden) void sendWaiting()
  }
  setTimeout(go, 5000)
  window.addEventListener('online', go)
  document.addEventListener('visibilitychange', go)
}
