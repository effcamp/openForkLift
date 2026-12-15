// Settings → About & updates → Network log (phone app): every request this copy of the app made
// since it started, so anyone can see for themselves that a phone kept on its own talks to nobody.
//
// What counts: fetch and XMLHttpRequest from the page, EventSource and WebSocket, sendBeacon, the
// native calls that skip the WebView (lib/capacitor-fetch.ts nativeFetch: the Coach, WebDAV, the
// gym search), and everything the page loads by itself (pictures
// such as map tiles, frames), which the browser's resource timing reports.
// What does not: the app's own files (same origin, data:, blob:), which never leave the phone.
//
// Only the address is kept, without its query string or fragment (a token can sit there), and
// only in memory: closing the app starts the count again at 0. Nothing is sent anywhere, of course.

import { textOf } from '@forklift/core/text'

const MAX = 300
/** One request, as the log keeps it. */
export interface NetEntry {
  at: number
  method: string
  via: string
  origin: string
  host: string
  path: string
}
let entries: NetEntry[] = []
let total = 0
let startedAt = 0
let started = false
const subs = new Set<() => void>()

const notify = (): void =>
  subs.forEach(fn => {
    try {
      fn()
    } catch {
      /* a listener's own trouble */
    }
  })

/** The page's own origin: what the app serves itself (https://localhost, capacitor://localhost). */
const ownOrigin = () => {
  try {
    return globalThis.location?.origin || ''
  } catch {
    return ''
  }
}

/** `raw` as { origin, host, path } for the log, or null for the app's own files. */
export function addressOf(
  raw: unknown,
  own: string = ownOrigin()
): { origin: string; host: string; path: string } | null {
  let u
  try {
    u = new URL(textOf(raw), own && own !== 'null' ? own : undefined)
  } catch {
    return null
  }
  if (!/^(https?|wss?):$/.test(u.protocol)) return null
  if (own && u.origin === own) return null
  return { origin: u.origin, host: u.host, path: u.pathname || '/' }
}

/** Notes one request. `via` says how it went out: fetch, xhr, native, img, iframe, ... */
export function logRequest(
  url: unknown,
  { method = 'GET', via = 'fetch', at = Date.now() }: { method?: unknown; via?: string; at?: number } = {}
): boolean {
  const a = addressOf(url)
  if (!a) return false
  total++
  entries.push({ at, method: textOf(method || 'GET').toUpperCase(), via, ...a })
  if (entries.length > MAX) entries = entries.slice(-MAX)
  notify()
  return true
}

/** { total, entries (oldest first, the last MAX), since } for the page. */
export function netLog(): { total: number; entries: NetEntry[]; since: number } {
  return { total, entries, since: startedAt }
}

export function subscribeNetLog(fn: () => void): () => boolean {
  subs.add(fn)
  return () => subs.delete(fn)
}

/** The log by host, most requests first: [{ host, count, last }]. */
export function hostsOf(list: readonly NetEntry[] | null | undefined): { host: string; count: number; last: number }[] {
  const m = new Map<string, { host: string; count: number; last: number }>()
  for (const e of list ?? []) {
    const h = m.get(e.host) ?? { host: e.host, count: 0, last: 0 }
    h.count++
    if (e.at > h.last) h.last = e.at
    m.set(e.host, h)
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.last - a.last)
}

// Resource-timing entries the wrappers below already counted.
const WRAPPED = new Set(['fetch', 'xmlhttprequest', 'beacon', 'other'])

// What startNetLog wraps, loosely: the tests hand in a stand-in with only some of these.
type Ctor = new (url: string | URL, opts?: unknown) => unknown
interface NetWindow {
  fetch?: typeof fetch
  XMLHttpRequest?: { prototype?: { open?: (...a: unknown[]) => unknown } }
  navigator?: { sendBeacon?: (url: string | URL, data?: unknown) => boolean }
  EventSource?: Ctor
  WebSocket?: Ctor
  PerformanceObserver?: typeof PerformanceObserver
}

/** Starts listening (start.tsx, phone app). Safe to call twice. `win` for the tests. */
export function startNetLog(win: NetWindow | null | undefined = globalThis as NetWindow): void {
  if (started || !win) return
  started = true
  startedAt = Date.now()

  const f = win.fetch
  if (typeof f === 'function') {
    win.fetch = function (...args: Parameters<typeof fetch>) {
      try {
        const [input, init] = args
        const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url
        logRequest(url, { method: init?.method || (input as Partial<Request>).method || 'GET', via: 'fetch' })
      } catch {
        /* never in the way of the request */
      }
      return f.apply(win, args)
    }
  }
  const X = win.XMLHttpRequest
  const open = X?.prototype?.open
  if (X?.prototype && open) {
    X.prototype.open = function (this: unknown, ...args: unknown[]) {
      try {
        logRequest(args[1], { method: args[0], via: 'xhr' })
      } catch {
        /* as above */
      }
      return open.apply(this, args)
    }
  }
  const nav = win.navigator
  const beacon = nav?.sendBeacon
  if (nav && typeof beacon === 'function') {
    try {
      nav.sendBeacon = function (this: unknown, ...args: [string | URL, unknown?]) {
        try {
          logRequest(args[0], { method: 'POST', via: 'beacon' })
        } catch {
          /* as above */
        }
        return beacon.apply(this, args)
      }
    } catch {
      /* read-only in this browser */
    }
  }
  for (const [name, via] of [
    ['EventSource', 'eventsource'],
    ['WebSocket', 'websocket']
  ] as const) {
    const C = win[name]
    if (typeof C !== 'function') continue
    const Wrapped = function (url: string | URL, opts?: unknown) {
      try {
        logRequest(url, { via })
      } catch {
        /* as above */
      }
      return new C(url, opts)
    }
    Wrapped.prototype = C.prototype as unknown
    Object.assign(Wrapped, C)
    try {
      win[name] = Wrapped as unknown as Ctor
    } catch {
      /* read-only */
    }
  }
  const PO = win.PerformanceObserver
  if (typeof PO === 'function') {
    try {
      new PO(list => {
        for (const e of list.getEntries() as PerformanceResourceTiming[]) {
          if (!WRAPPED.has(e.initiatorType)) logRequest(e.name, { via: e.initiatorType || 'load' })
        }
      }).observe({ type: 'resource', buffered: true })
    } catch {
      /* no resource timing here */
    }
  }
}

/** For the tests. */
export function _resetNetLog(): void {
  entries = []
  total = 0
  startedAt = 0
  started = false
  subs.clear()
}
