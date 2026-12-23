// Backend helpers: requests to the server, and the owner's sign-in (docs/ARCHITECTURE.md).
import { t } from '@forklift/core/i18n'
import { MOBILE } from './mobile.ts'
import { appBase } from './app-base.ts'
import { nativeFetch, inAndroidApp, type FetchLike } from './capacitor-fetch.ts'
import { textOf } from '@forklift/core/text'
import { noteRequest } from './trail.ts'

/** A JSON object the server answered with. */
export type ApiBody = Record<string, unknown>
/** What api() and the media transports reject with. */
export interface ApiError extends Error {
  code?: string
  status?: number
  data?: ApiBody
  retryAfter?: number
}
/** api()'s options: a fetch init, plus a time limit in ms (0 for none). */
export type ApiOpts = RequestInit & { timeout?: number | null }
type Headers_ = Record<string, string>
/** What goes out: a fetch init, gzipped on the way if asked (gzipInit). */
type Sent = RequestInit & { gzip?: boolean }

export const IS_ANDROID = /Android/.test(navigator.userAgent)
// The paired mobile app (lib/remote.ts) is the only caller of these — everywhere else stays on
// same-origin cookies, so remoteBase/remoteToken stay empty and api() behaves exactly as before.
let remoteBase = ''
let remoteToken: string | null = null
// Which server that is, the phone reads from its own storage as it starts (store/profile/boot.ts).
// A screen can be up and asking before then: the account is remembered in localStorage, and a tap on
// a reminder opens a food screen at once. Until the start has said which server, or that there is
// none, "not connected" would be a guess, and nothing asks again after it (#422): a request waits.
let pairingKnown = false
let pairingRead = () => {}
const readingPairing = new Promise<void>(resolve => {
  pairingRead = resolve
})
// How to read the token of the server above from the phone's secure storage, while that has not been done. It can be slow
// or fail for a while, and then the phone is as good as offline: no request goes without the token, since the server would
// answer that it does not know this phone.
let readToken: (() => Promise<string>) | null = null
let reading: Promise<void> | null = null
/** The one the token here was read by; null when it came with a sign-in. */
let lastRead: (() => Promise<string>) | null = null
/** Says which server this phone is paired with; without one (`''`), that it has none. Its token, or how to read that
    (lib/remote.ts readToken: '' when there is none, and it rejects when that cannot be told). */
export function setRemoteAuth(
  base: string | null | undefined,
  token: string | (() => Promise<string>) | null | undefined
): void {
  remoteBase = base || ''
  remoteToken = typeof token === 'string' ? token || null : null
  readToken = typeof token === 'function' ? token : null
  reading = lastRead = null
  pairingKnown = true
  pairingRead()
}
/** Paired, and the token could not be read so far. */
export const tokenUnread = (): boolean => !!remoteBase && !!readToken
async function readOnce(read: () => Promise<string>): Promise<void> {
  const token = await read()
  if (read !== readToken) return // signed in, or away, meanwhile
  remoteToken = token || null
  readToken = null
  lastRead = read
}
/** A phone's request that has no token to go with: made once that is read. */
async function onceRead<R>(request: () => Promise<R>): Promise<R> {
  const read = readToken
  if (!read) throw notPaired()
  reading ??= readOnce(read)
  const mine = reading
  try {
    await mine
  } catch {
    if (reading === mine) reading = null // the next one tries again
    // No status, as for a server that could not be reached: what is waiting goes on waiting.
    throw failure(t('This phone can’t read its saved sign-in right now.'), 'token-unread')
  }
  // Signed in as someone else meanwhile: it was not meant for them.
  if (read !== lastRead) throw failure(t('This phone can’t read its saved sign-in right now.'), 'token-unread')
  return request()
}
/** A phone's request with no server to go to: refused, or made once the phone knows its server. */
const withoutServer = <R>(request: () => Promise<R>): Promise<R> =>
  !pairingKnown ? readingPairing.then(request) : remoteBase ? onceRead(request) : Promise.reject(notPaired())
/** A phone with no server, or with no token for it. */
const isUnready = () => MOBILE && !(remoteBase && remoteToken)
// A Cloudflare Access service token (lib/cf-access.ts): sent only to the origin it was entered
// for, never on a same-origin request, where the browser's own Access session cookie already
// does the job, and never to a server that merely happens to be paired or typed in.
let accessHeaders: Headers_ = {}
let accessOrigin = ''
export function setAccessHeaders(h: Headers_ | null | undefined, origin: string | null | undefined): void {
  accessHeaders = Object.assign({}, h)
  accessOrigin = origin || ''
}
export const accessHeadersActive = (): boolean => !!accessOrigin && Object.keys(accessHeaders).length > 0
const originOf = (base: string): string => {
  try {
    return new URL(base).origin
  } catch {
    return ''
  }
}
const accessFor = (base: string): Headers_ =>
  base && accessOrigin && originOf(base) === accessOrigin ? accessHeaders : {}
const remoteHeaders = (): Headers_ =>
  Object.assign({}, accessFor(remoteBase), remoteToken ? { Authorization: 'Bearer ' + remoteToken } : {})
// The paired server and what a request to it carries (the token, an Access service token for that
// origin), for the phone's background check (lib/nudge-check.ts), which runs with no WebView and
// so has to be handed them. null when this is not a paired phone.
export const remoteAuth = (): { base: string; headers: Headers_ } | null =>
  remoteBase && remoteToken ? { base: remoteBase, headers: remoteHeaders() } : null

export { appBase }

// How long one request may take before it counts as no answer at all. A black-holed connection
// (captive portal, half-open socket, a phone between two networks) never settles on its own, and
// the store runs one push and one pull at a time: a single hung request used to hold every later
// sync behind it, silently, for as long as the socket hung. A GET is small; a PUT carries the
// whole profile over what may be a slow uplink. A caller that knows its request is slow on
// purpose passes its own `timeout`; 0 means none.
const TIMEOUT_GET_MS = 20000
const TIMEOUT_MS = 60000

const failure = (message: string, code: string, status?: number): ApiError =>
  Object.assign(new Error(message), { code, status })
// The message an error answer is shown with. The server's English `error`, except a write the
// origin check refused: a self-hoster whose ORIGIN is not
// the address they opened only ever saw "cross-origin request refused", and nobody could tell
// what to change. The answer names ORIGIN, so the sentence can too (api/verify-error.ts).
function refusal(status: number, body: ApiBody | null): string {
  if (body && body.code === 'origin-mismatch')
    return t(
      'This server only takes changes made at {0}. If you opened ForkLift at another address, whoever runs the server can set ORIGIN to match it (the self-hosting guide shows how).',
      textOf(body.expected || '?')
    )
  // The server's error is a sentence; anything else it sent is shown as it comes.
  return (body && (body.error as string)) || 'HTTP ' + status
}

/**
 * A JSON request to the server. Resolves with its answer, an object; `T` names what the caller
 * expects there (the server's contract, not checked here).
 */
export async function api<T = ApiBody>(path: string, opts?: ApiOpts | null): Promise<T> {
  const { timeout, ...init } = opts ?? {}
  const body = await send(path, init, timeout, jsonAnswer)
  return body as T
}

// One request to this device's server: where it goes, what it carries and how long it may take.
function send<R>(
  path: string,
  init: Sent,
  timeout: number | null | undefined,
  read: (r: FetchLike) => Promise<R>
): Promise<R> {
  // A phone with no server to talk to: local mode, or a pairing that is gone. There is no
  // relative URL to fall back on here — the WebView's own origin is Capacitor's local asset
  // server, which answers ANY path, PUT included, with index.html and a 200, so a push "landed"
  // there and the change was marked as synced while the server never saw it. status 0, not
  // undefined: this is not "offline", and the store must not show it as such.
  if (isUnready()) return withoutServer(() => send(path, init, timeout, read))
  const headers: Headers_ = Object.assign(
    { 'Content-Type': 'application/json' },
    init.headers as Headers_ | undefined,
    remoteHeaders()
  )
  // A paired phone has an absolute base of its own; everyone else is relative to where the app
  // is served, so a subpath deployment reaches its own API instead of the proxy's root.
  const url = remoteBase ? remoteBase + path : appBase().replace(/\/$/, '') + path
  const ms = timeout ?? ((init.method || 'GET').toUpperCase() === 'GET' ? TIMEOUT_GET_MS : TIMEOUT_MS)
  // For a problem report (lib/trail.ts): the path and what came of it.
  const t0 = Date.now()
  let status: number | null = null
  const noted = (r: FetchLike) => {
    status = r.status
    return read(r)
  }
  return request(url, Object.assign({}, init, { headers }), ms, noted).finally(() =>
    noteRequest((init.method || 'GET').toUpperCase(), path, status, Date.now() - t0)
  )
}

// One exchange, bounded by `ms`. No status on the timeout, like a fetch that failed outright: to
// the store both mean the server could not be reached, and the device says it is offline instead
// of waiting forever.
async function request<R>(url: string, init: Sent, ms: number, read: (r: FetchLike) => Promise<R>): Promise<R> {
  init.signal?.throwIfAborted()
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  // The caller's own signal still counts beside the time limit's.
  const given = init.signal
  const giveUp = () => ctl?.abort(given?.reason)
  if (given?.aborted) giveUp()
  else given?.addEventListener('abort', giveUp, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    if (ms > 0)
      timer = setTimeout(() => {
        if (ctl) ctl.abort()
        reject(failure(t('The server did not answer in time.'), 'timeout'))
      }, ms)
  })
  const answer = transport(url, ctl ? Object.assign({}, init, { signal: ctl.signal }) : init).then(read)
  answer.catch(() => {}) // it may still settle after the timeout has answered; nobody is listening then
  try {
    return await Promise.race([answer, expired])
  } finally {
    clearTimeout(timer)
    given?.removeEventListener('abort', giveUp)
  }
}

// Every route of the API answers JSON (src/services/api/server.ts json()). A 2xx whose body is not JSON is
// therefore someone else's answer: Capacitor's local server on a phone that lost its pairing, an
// auth proxy's login page, a proxy that sends /api/* to the app's index.html. Reading it as {}
// made a push look accepted by a server "from before revisions" — the change was marked synced
// and dropped from the queue. It is an error, with the status it came with.
// Servers the Android WebView could not reach and the app's own network stack could (#870):
// requests to them go the native way for the rest of the run. The WebView is a browser with rules
// of its own: newer ones keep a page from reaching addresses on the home network, and a private
// CA or plain http can be refused there while the app itself, under its network security config,
// talks to the same server fine. Only a request that never got an answer is retried; an answer of
// any kind, or an abort, stands.
const viaNative = new Set<string>()
export const _viaNativeForTests = viaNative
async function transport(url: string, opts: Sent | null | undefined): Promise<FetchLike> {
  const { gzip, ...init } = opts ?? {}
  const origin = /^https?:\/\//i.test(url) ? originOf(url) : ''
  if (origin && viaNative.has(origin)) return nativeFetch(url, init)
  try {
    return await fetch(url, gzip ? await gzipInit(init) : init)
  } catch (e) {
    if (!origin || (e as Error | null)?.name === 'AbortError' || init?.signal?.aborted || !(await inAndroidApp()))
      throw e
    let r: FetchLike
    try {
      r = await nativeFetch(url, init)
    } catch {
      throw e
    } // unreachable both ways: the WebView's error explains it
    viaNative.add(origin)
    return r
  }
}

// `gzip: true` is the sync push to a server whose /api/config says `gzip_body` (#1489): the whole
// profile goes up after every set, and gzipped it is about a tenth of the bytes. A WebView or
// browser without CompressionStream sends it plain, and so does the native retry above, whose
// transport only takes a string body. The server caps what the body unzips to, same 5 MiB.
export async function gzipInit(init: RequestInit): Promise<RequestInit> {
  if (typeof CompressionStream !== 'function' || typeof init.body !== 'string') return init
  try {
    const stream = new Blob([init.body]).stream().pipeThrough(new CompressionStream('gzip'))
    const body = new Uint8Array(await new Response(stream).arrayBuffer())
    return { ...init, body, headers: { ...(init.headers as Headers_ | undefined), 'Content-Encoding': 'gzip' } }
  } catch {
    return init
  }
}

// An answer from Cloudflare Access rather than from ForkLift: a 401/403 whose body is not ForkLift's
// JSON from a Cloudflare edge (cf-ray) or with Access's own markers, or any answer that ended on
// Access's sign-in page (the redirect a request without a valid token gets).
type Answered =
  { url?: string; status?: number; headers?: { get?: (k: string) => string | null } | null } | null | undefined
const header = (r: NonNullable<Answered>, k: string): string => {
  try {
    return (r.headers && typeof r.headers.get === 'function' && r.headers.get(k)) || ''
  } catch {
    return ''
  }
}
export function cfAccessRefusal(r: Answered, body: ApiBody | null | undefined): boolean {
  const url = textOf((r && r.url) || '')
  if (/\.cloudflareaccess\.com\//i.test(url) || /\/cdn-cgi\/access\//i.test(url)) return true
  if (!r || (r.status !== 401 && r.status !== 403)) return false
  if (body && typeof body.error === 'string') return false // ForkLift's own refusal
  return !!(
    header(r, 'cf-ray') ||
    header(r, 'cf-access-domain') ||
    /cloudflareaccess/i.test(header(r, 'www-authenticate'))
  )
}

// What an answer says, if it is JSON holding an object (or a batch's list); null for anything else.
// A connection lost halfway through it is no answer at all, and fails like one.
async function bodyOf(r: FetchLike): Promise<ApiBody | null> {
  try {
    const data = await r.json()
    return data && typeof data === 'object' ? (data as ApiBody) : null
  } catch (e) {
    if ((e as Error | null)?.name === 'SyntaxError') return null
    throw e
  }
}

async function jsonAnswer(r: FetchLike): Promise<ApiBody> {
  return restAnswer(r, await bodyOf(r))
}
function restAnswer(r: FetchLike, body: ApiBody | null): ApiBody {
  // Cloudflare Access at the edge, not ForkLift, said no (#1529): it was shown as a plain server
  // error, or as "not ForkLift" for its login page. Its own words say what to look at.
  if (cfAccessRefusal(r, body)) throw failure(t('Cloudflare Access refused the request'), 'cf-access', r.status)
  // The body rides along on the error: a 409 from /api/data carries the server's document.
  if (!r.ok) {
    const e: ApiError = new Error(refusal(r.status, body))
    e.status = r.status
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- any falsy JSON body (0, '', false) becomes {}
    e.data = body || {}
    throw e
  }
  if (!body) throw failure(t('The server answered with something other than ForkLift data.'), 'bad-response', r.status)
  return body
}

/** One call's part of a tRPC answer: its result, or its error with the status it stands for
 * (src/services/api/trpc/init.ts). A proxy's JSON error has no such status, and is not one. */
const isTrpcPart = (v: unknown): boolean => {
  const part = v as { result?: unknown; error?: { data?: { httpStatus?: unknown } | null } | null } | null
  return !!part && typeof part === 'object' && ('result' in part || typeof part.error?.data?.httpStatus === 'number')
}
const isTrpcAnswer = (body: unknown): boolean =>
  Array.isArray(body) ? body.length > 0 && body.every(isTrpcPart) : isTrpcPart(body)

/**
 * The fetch of the tRPC client (lib/trpc.ts): to the same server api() talks to, carrying and
 * refusing the same things. Resolves with any answer in tRPC's shape, its errors included, for the
 * client to read. Everything else fails as api() fails it: no answer, Cloudflare Access, a login
 * page, the server's own origin check, and a server from before tRPC, which has no such route
 * (status 404, code 'no-trpc').
 */
export function trpcFetch(
  url: string | URL | Request,
  init: RequestInit | undefined,
  { timeout, gzip }: { timeout?: number | undefined; gzip?: boolean | undefined } = {}
): Promise<{ ok: boolean; json: () => Promise<unknown> }> {
  // send() says the content type itself, under another spelling: both would go out, as one header
  // with two values, which the server refuses.
  const headers = Object.fromEntries(
    Object.entries((init?.headers ?? {}) as Headers_).filter(([k]) => k.toLowerCase() !== 'content-type')
  )
  return send(url as string, { ...init, headers, ...(gzip ? { gzip } : {}) }, timeout, async r => {
    const body = await bodyOf(r)
    if (!isTrpcAnswer(body)) {
      // 0.3.0 is the first server with the route; ForkLift's own 404 is the JSON of one before it.
      if (r.status === 404 && typeof body?.error === 'string')
        throw failure(t('Your server is older than this app. Update the server to use this.'), 'no-trpc', 404)
      try {
        restAnswer(r, body)
      } catch (e) {
        const err = e as ApiError
        // api() leaves the server's code in the body; the tRPC client's errors have it on top.
        if (!err.code) err.code = textOf(err.data?.code || '') || undefined
        throw err
      }
      throw failure(t('The server answered with something other than ForkLift data.'), 'bad-response', r.status)
    }
    return { ok: r.ok, json: () => Promise.resolve(body) }
  })
}

// A "left" signal sent as the page goes: sendBeacon outlives a closing tab, where fetch may not.
// Only the web app sends one, to its own origin with its session cookie. A beacon carries no
// Authorization header, so a paired phone's server could not tell whose it is, and the phone's own
// origin is Capacitor's asset server, which answers every path with index.html: the phones sent
// every "left" to https://localhost. The tRPC call beside it reaches the server.
// `procedure` is a mutation by its path ('activity'), which takes its input as the plain body.
export function beacon(procedure: string, body: unknown): boolean {
  if (MOBILE) return false
  try {
    if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return false
    return !!navigator.sendBeacon(
      appBase().replace(/\/$/, '') + '/api/trpc/' + procedure,
      new Blob([JSON.stringify(body)], { type: 'application/json' })
    )
  } catch {
    return false
  }
}

/* ------------------------------------------------ photos and videos of custom exercises ------
   Two transports beside api(), for the one kind of body that is not JSON. Both go to the same
   base api() uses and carry the paired phone's Bearer token the same way (the server's CORS
   answer allows it for GET and PUT); both refuse to run on a phone without a server, like api(). */

const mediaUrl = (path: string): string => (remoteBase ? remoteBase + path : appBase().replace(/\/$/, '') + path)
const mediaHeaders = remoteHeaders
const notPaired = () => failure(t('This phone is not connected to a server.'), 'not-paired', 0)
const timedOut = () => failure(t('The server did not answer in time.'), 'timeout')

type IdleWatch = ReturnType<typeof idleWatch>

// A download that stalls: `idleMs` without a byte aborts it. The stall is raced against every
// await, not left to the abort alone: a WebView whose reader does not settle on abort would
// otherwise hang the download for good.
function idleWatch(idleMs: number, ctl: AbortController | null) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let idle = false
  let stalled: (e: unknown) => void = () => {}
  const stall = new Promise<never>((_, reject) => {
    stalled = reject
  })
  stall.catch(() => {})
  return {
    arm: () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        idle = true
        ctl?.abort()
        stalled(timedOut())
      }, idleMs)
    },
    // What loses the race may still reject afterwards, with nobody left listening.
    orStall: <T>(p: Promise<T>): Promise<T> => {
      p.catch(() => {})
      return Promise.race([p, stall])
    },
    idle: () => idle,
    stop: () => clearTimeout(timer)
  }
}

// The body read chunk by chunk, refused (`tooBig`) once past `max` bytes.
async function readCapped(
  reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>,
  max: number,
  watch: IdleWatch,
  tooBig: () => Error
): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = []
  let n = 0
  for (;;) {
    watch.arm()
    const { done, value } = await watch.orStall(reader.read())
    if (done) break
    n += value.length
    if (n > max) throw tooBig()
    parts.push(value)
  }
  return new Blob(parts)
}

// A response whose Content-Length is already past `max`.
const announcedOver = (r: Response, max: number): boolean => {
  const announced = Number(r.headers?.get?.('content-length'))
  return Number.isFinite(announced) && announced > max
}

// The error for a download the server refused, with its JSON body when it sent one.
async function refusedWith(r: Response): Promise<Error> {
  let body: ApiBody | null = null
  try {
    body = (await r.json()) as ApiBody | null
  } catch {
    /* not JSON: a proxy's page */
  }
  return Object.assign(new Error(refusal(r.status, body)), {
    status: r.status,
    code: (body && body.code) || 'http',
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- any falsy JSON body becomes {}
    data: body || {}
  })
}

/**
 * GET a file as a Blob (lib/media-sync.ts fetchToStore, which checks its hash before keeping it).
 * An answer that announces more than `expectSize` (+1 KB) is refused before a byte is read, and
 * one that turns out longer is cut off: a login page or a proxy's error is never read into
 * memory. There is no total time limit — a video on a slow line takes what it takes — only an
 * idle one: no bytes for `idleMs` and the download counts as offline (code 'timeout').
 * Errors carry { status, code } like api()'s: the server's code on a refusal (media-missing).
 */
export async function apiBlob(
  path: string,
  opts: { expectSize?: number; idleMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<Blob> {
  if (isUnready()) return withoutServer(() => apiBlob(path, opts))
  const { expectSize, idleMs = 30000, fetchImpl = globalThis.fetch } = opts
  const max = typeof expectSize === 'number' && expectSize >= 0 ? expectSize + 1024 : Infinity
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  const watch = idleWatch(idleMs, ctl)
  const { arm, orStall } = watch
  const tooBig = (status: number): ApiError => failure('HTTP ' + status, 'too-large', status)
  arm()
  try {
    const r = await orStall(
      fetchImpl(mediaUrl(path), { headers: mediaHeaders(), cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}) })
    )
    if (!r.ok) throw await refusedWith(r)
    if (announcedOver(r, max)) {
      ctl?.abort()
      throw tooBig(r.status)
    }
    const reader = r.body && typeof r.body.getReader === 'function' ? r.body.getReader() : null
    if (!reader) {
      const b = await orStall(r.blob())
      if (b.size > max) throw tooBig(r.status)
      return b
    }
    return await readCapped(reader, max, watch, () => {
      ctl?.abort()
      return tooBig(r.status)
    })
  } catch (e) {
    if (watch.idle()) throw timedOut()
    throw e
  } finally {
    watch.stop()
  }
}

/**
 * PUT a file (XMLHttpRequest, because only it reports upload progress). `mime` is the type the
 * MediaRef records, sent explicitly — a Blob read back from a phone's file carries whatever the
 * local server guessed. Resolves with the server's JSON answer. Rejects with { status, code }:
 * the server's own code on a refusal, plus `retryAfter` on a 429; 'proxy-too-large' for a 413
 * that is not the API's JSON (nginx's client_max_body_size, Cloudflare's 100 MB); 'timeout' after
 * `idleMs` without progress; no status at all when the network failed.
 */
export function apiUpload(
  path: string,
  blob: Blob,
  mime: string,
  opts: {
    onProgress?: (loaded: number, total: number) => void
    idleMs?: number
    XHR?: typeof XMLHttpRequest
    headers?: Headers_ | null
  } = {}
): Promise<ApiBody> {
  if (isUnready()) return withoutServer(() => apiUpload(path, blob, mime, opts))
  const { onProgress, idleMs = 60000, XHR = globalThis.XMLHttpRequest, headers = null } = opts
  return new Promise((resolve, reject) => {
    const xhr = new XHR()
    let timer: ReturnType<typeof setTimeout> | undefined
    let idle = false
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        idle = true
        xhr.abort()
      }, idleMs)
    }
    xhr.open('PUT', mediaUrl(path))
    xhr.setRequestHeader('Content-Type', mime)
    for (const [k, v] of Object.entries(mediaHeaders())) xhr.setRequestHeader(k, v)
    // The account the upload is meant for (GHSA-699c-6p5r-q574), and anything else the caller adds.
    if (headers) for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    if (xhr.upload)
      xhr.upload.onprogress = e => {
        arm()
        if (onProgress && e.lengthComputable) onProgress(e.loaded, e.total)
      }
    xhr.onprogress = arm
    xhr.onload = () => {
      clearTimeout(timer)
      let body: ApiBody | null = null
      try {
        body = JSON.parse(xhr.responseText) as ApiBody | null
      } catch {
        /* not JSON */
      }
      if (body && typeof body !== 'object') body = null
      if (xhr.status >= 200 && xhr.status < 300) {
        if (body) resolve(body)
        else
          reject(failure(t('The server answered with something other than ForkLift data.'), 'bad-response', xhr.status))
        return
      }
      if (xhr.status === 413 && !body) {
        reject(failure('HTTP 413', 'proxy-too-large', 413))
        return
      }
      const e: ApiError = Object.assign(new Error(refusal(xhr.status, body)), {
        status: xhr.status,
        code: textOf((body && body.code) || 'http'),
        // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- any falsy JSON body becomes {}
        data: body || {}
      })
      if (xhr.status === 429) {
        // A test's fake XHR may have no getResponseHeader.
        const header = Number(
          (xhr as Partial<XMLHttpRequest>).getResponseHeader && xhr.getResponseHeader('Retry-After')
        )
        e.retryAfter = Number(body && body.retryAfter) || (Number.isFinite(header) && header > 0 ? header : 60)
      }
      reject(e)
    }
    xhr.onerror = () => {
      clearTimeout(timer)
      reject(Object.assign(new Error('network'), { code: 'network' }))
    }
    xhr.onabort = () => {
      clearTimeout(timer)
      reject(idle ? timedOut() : Object.assign(new Error('aborted'), { code: 'network' }))
    }
    arm()
    xhr.send(blob)
  })
}

// "Failed to fetch" is all the WebView says when pairing never got an answer (#329), and it says
// the same for a wrong address and for a reverse proxy that answered the CORS preflight itself
// without letting the app's origin in (a Traefik `headers` middleware with an allow-list, which
// never passes the OPTIONS on to ForkLift). A no-cors request needs no preflight and tells the two
// apart: it settles when the server is there at all. Its answer cannot be read, nor needs to be.
const PROBE_MS = 5000
const hostOfBase = (base: string): string => {
  try {
    const u = new URL(base)
    return u.host + u.pathname.replace(/\/$/, '')
  } catch {
    return base || ''
  }
}
// What /api/health says when it can be read (the app's native fetch reads it past CORS):
// 'opengym', 'front' when something in front of ForkLift answered in its place (a redirect, a
// 401/403 or an HTML page: an SSO login, forward-auth, a proxy rule), 'other' for an answer that
// is just not ForkLift's (another app's JSON, a proxy's plain "404 page not found"), and null
// when nothing readable came back.
async function healthAnswer(base: string, ms: number): Promise<'opengym' | 'front' | 'other' | null> {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const res = await Promise.race([
      nativeFetch(base + '/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(ctl ? { signal: ctl.signal } : {})
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          if (ctl) ctl.abort()
          reject(new Error('timeout'))
        }, ms)
      })
    ])
    const text = await res.text()
    let body: unknown = null
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
    if (res.ok && body && typeof body === 'object' && (body as ApiBody).ok === true) return 'opengym'
    const type = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || ''
    const html = /html/i.test(type) || /^\s*</.test(text || '')
    if (
      (res.status >= 300 && res.status < 400) ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 407 ||
      html
    )
      return 'front'
    return 'other'
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
/** The Android app's own error for a server it cannot reach, in the system's words; '' elsewhere. */
async function nativeWhy(base: string, ms: number): Promise<string> {
  if (!(await inAndroidApp())) return ''
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      nativeFetch(base + '/api/health', { method: 'GET', headers: { Accept: 'application/json' } }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms)
      })
    ])
    return ''
  } catch (e) {
    return textOf((e as Error | null)?.message || e || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
  } finally {
    clearTimeout(timer)
  }
}
async function whyUnreachable(base: string, ms: number): Promise<ApiError> {
  let reached = false
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      fetch(base + '/api/health', { mode: 'no-cors', cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}) }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          if (ctl) ctl.abort()
          reject(new Error('timeout'))
        }, ms)
      })
    ])
    reached = true
  } catch {
    /* not reachable either */
  } finally {
    clearTimeout(timer)
  }
  // Something answered. Whether it is ForkLift needs a readable answer: in the app the native
  // fetch reads /api/health past CORS. A login page or a proxy rule answering in ForkLift's place
  // is not a wrong address, and a page that is simply not ForkLift's is (#329). No readable
  // answer at all leaves the CORS explanation.
  const answer = reached ? await healthAnswer(base, ms) : null
  if (answer === 'front') {
    return failure(
      t(
        'That address answers, but a login page or proxy rule replied instead of ForkLift. Let /api/ through to ForkLift unchanged. See “Phone app and CORS” in docs/SELF_HOSTING.md.'
      ),
      'proxy-answered'
    )
  }
  if (answer === 'other') {
    return failure(t('That address answers, but it isn’t a ForkLift server. Check the URL.'), 'not-opengym')
  }
  if (reached) {
    const origin = globalThis.location?.origin || 'https://localhost'
    return failure(
      t(
        'Your server was reached, but it refused the app’s request (CORS). If a reverse proxy such as Traefik adds CORS headers, let requests from {0} through to ForkLift unchanged. See “Phone app and CORS” in docs/SELF_HOSTING.md.',
        origin
      ),
      'cors'
    )
  }
  // What the app's own network stack said (#870): "Unable to resolve host", "Trust anchor for
  // certification path not found", "Failed to connect to /192.168.1.5:443". The WebView only ever
  // says "Failed to fetch", so without this a phone that cannot reach a server its browser opens
  // (another DNS, a VPN the app is not in, a certificate store of the browser's own) cannot say why.
  const detail = await nativeWhy(base, ms)
  const said = (msg: string): ApiError => failure(detail ? `${msg} (${detail})` : msg, 'unreachable')
  // An address typed without a scheme is tried as https://. A home server on plain http gives
  // that try nothing to talk to, while the phone's browser, which tries http, opens it (#428).
  let u: URL | null = null
  try {
    u = new URL(base)
  } catch {
    /* said as it is below */
  }
  if (u && u.protocol === 'https:' && looksLocal(u.hostname)) {
    return said(
      t(
        'Could not reach {0} over https://. If your server runs on plain http (common at home), type http://{0} instead.',
        hostOfBase(base)
      )
    )
  }
  return said(t('Could not reach {0}. Check the address and that this phone can reach it.', hostOfBase(base)))
}

// An address that only makes sense on a home network: a private or link-local IP, a name
// without a dot ("nas"), or a LAN-only suffix (.local, .lan, .home.arpa, .internal). Those are
// where a server most often runs on plain http, so an https:// try that got nowhere is worth a
// hint about http:// (#428). A public name gets the plain "could not reach" instead.
export function looksLocal(hostname: unknown): boolean {
  const h = textOf(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (!h) return false
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
  if (v4) {
    const a = Number(v4[1]),
      b = Number(v4[2])
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    )
  }
  if (h.includes(':')) return h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h)
  return !h.includes('.') || /\.(local|lan|home|home\.arpa|internal|localdomain)$/.test(h)
}

// Signs the phone app in, or makes the owner on a server that has none yet (`name` given): the
// base isn't configured yet (that's what this call decides), so it talks straight to the server
// the user typed in, with no Authorization header, and gets a device token back. A Cloudflare
// Access token goes along when it was entered for that server: without it Access never lets
// the request through, and to any other server it would be handed to a stranger.
/** A device's sign-in: its token and who it is. */
export interface DeviceSignIn extends ApiBody {
  token: string
  user: unknown
}
export async function deviceSignIn(
  serverBase: string,
  password: string,
  { name = '', label = '', probeMs = PROBE_MS }: { name?: string; label?: string; probeMs?: number } = {}
): Promise<DeviceSignIn> {
  let data: ApiBody
  const path = name ? '/api/register/device' : '/api/login/device'
  try {
    data = await request(
      serverBase + path,
      {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, accessFor(serverBase)),
        body: JSON.stringify({ password, label, ...(name ? { name } : {}) })
      },
      TIMEOUT_GET_MS,
      jsonAnswer
    )
  } catch (e) {
    // The server answered (any status) or did not answer in time: that error says it already.
    const err = e as ApiError | null
    if (err && (err.status != null || err.code)) throw e
    throw await whyUnreachable(serverBase, probeMs)
  }
  // Anything that is not a sign-in would be saved as one, and the phone would then send every
  // change to a server that never gave it a token.
  if (!data.token || !data.user)
    throw failure(t('The server answered with something other than ForkLift data.'), 'bad-response', 200)
  return data as DeviceSignIn
}

// A browser's sign-in, and the owner made from a browser: both answer with the session cookie.
const post = (path: string, body: unknown) =>
  api<{ user: SignedInUser }>(path, { method: 'POST', body: JSON.stringify(body) })
/** The signed-in owner, as the sign-in routes answer it (a type, so it fits the store's User). */
export type SignedInUser = {
  id: string
  name: string
}
/** Signs in with the password; resolves with the signed-in user as the server describes them. */
export async function passwordLogin(password: string): Promise<SignedInUser> {
  return (await post('/api/login/password', { password })).user
}
export async function passwordRegister(name: string, password: string): Promise<SignedInUser> {
  return (await post('/api/register/password', { name, password })).user
}
