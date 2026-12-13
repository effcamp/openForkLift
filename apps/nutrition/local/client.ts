// The page's side of the on-phone server: a fetch that asks the worker instead of the network.
// Only /api/ paths of this app go there; everything else is a normal fetch.
import type { FromWorker, LocalRequest, ToWorker } from './protocol'

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { resolve: (r: Response) => void; reject: (e: unknown) => void }>()
const bootListeners = new Set<(step: string) => void>()
let bootStep = 'opening'
let bootError: string | null = null

function start(): Worker {
  if (worker) return worker
  const w = new Worker('/local/w/worker.js', { type: 'module', name: 'openNutrition' })
  w.addEventListener('message', (ev: MessageEvent<FromWorker>) => {
    const m = ev.data
    if (m.type === 'boot') {
      bootStep = m.step
      bootListeners.forEach((fn) => fn(bootStep))
    } else if (m.type === 'boot-error') {
      bootError = m.message
      bootListeners.forEach((fn) => fn('error'))
    } else if (m.type === 'response') {
      const p = waiting.get(m.res.id)
      if (!p) return
      // when the first answer came, in ms since the page began (read by the tests)
      const g = window as unknown as { __onFirstAnswer?: number }
      g.__onFirstAnswer ??= Math.round(performance.now())
      waiting.delete(m.res.id)
      // a body is not allowed on these statuses
      const empty = m.res.status === 204 || m.res.status === 205 || m.res.status === 304
      p.resolve(new Response(empty ? null : m.res.body, { status: m.res.status, headers: m.res.headers }))
    }
  })
  w.addEventListener('error', (ev) => {
    bootError = ev.message || 'The app could not start its database'
    bootListeners.forEach((fn) => fn('error'))
    for (const p of waiting.values()) p.reject(new TypeError('local server failed'))
    waiting.clear()
  })
  worker = w
  return w
}

/** Start the database before the first screen asks for anything. */
export function warmUp() {
  start()
}

export function bootState(): { step: string; error: string | null } {
  return { step: bootError ? 'error' : bootStep, error: bootError }
}

export function onBoot(fn: (step: string) => void): () => void {
  bootListeners.add(fn)
  return () => bootListeners.delete(fn)
}

export function isLocalApi(input: RequestInfo | URL): boolean {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  try {
    const u = new URL(raw, window.location.origin)
    return u.origin === window.location.origin && u.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

export async function localFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!isLocalApi(input)) return fetch(input, init)
  // a Request does the encoding for us: JSON, or a form with a photo and its boundary header
  const req = new Request(input, init)
  const signal = init?.signal ?? null
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const url = new URL(req.url)
  const body = ['GET', 'HEAD'].includes(req.method) ? null : await req.arrayBuffer()
  const id = nextId++
  const msg: LocalRequest = { id, method: req.method, url: url.pathname + url.search, headers: [...req.headers.entries()], body: body && body.byteLength ? body : null }
  const w = start()
  return new Promise<Response>((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    signal?.addEventListener(
      'abort',
      () => {
        if (!waiting.delete(id)) return
        w.postMessage({ type: 'abort', id } satisfies ToWorker)
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    w.postMessage({ type: 'request', req: msg } satisfies ToWorker, msg.body ? [msg.body] : [])
  })
}

// for the browser tests (e2e/.tmp): ask the on-phone server directly
if (typeof window !== 'undefined') (window as unknown as { __onLocalFetch?: typeof localFetch }).__onLocalFetch = localFetch
