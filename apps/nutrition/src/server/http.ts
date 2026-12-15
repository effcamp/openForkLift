// Route-handler plumbing: JSON responses, typed errors, request validation, CSRF origin check.
import { ZodError, type ZodType } from 'zod'
import { ConversionError } from '@/lib/nutrients/units'
import { config } from './config'
import { hit, type Limit } from './ratelimit'

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public details?: unknown,
  ) {
    super(message ?? code)
  }
}

export const notFound = (what = 'resource') => new HttpError(404, 'not_found', `${what} not found`)

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers)
  headers.set('content-type', 'application/json; charset=utf-8')
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store')
  return new Response(JSON.stringify(data), { ...init, headers })
}

export interface Refusal {
  status: number
  code: string
  message: string
  details?: unknown
}

/** What a thrown error tells the caller, or null for a real fault: that one is logged, and answered as a 500. */
export function refusal(e: unknown): Refusal | null {
  if (e instanceof HttpError) return { status: e.status, code: e.code, message: e.message, details: e.details }
  if (e instanceof ZodError)
    return { status: 400, code: 'invalid_input', message: 'Invalid input', details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }
  if (e instanceof ConversionError) return { status: 422, code: e.code, message: e.message }
  // Postgres refused a value for its column type (a made-up id that is not a uuid): bad input, not a crash
  if (pgCode(e) === '22P02') return { status: 400, code: 'invalid_input', message: 'Invalid input' }
  return null
}

export function errorResponse(e: unknown): Response {
  const r = refusal(e)
  if (r) return json({ error: { code: r.code, message: r.message, details: r.details } }, { status: r.status })
  console.error(e)
  return json({ error: { code: 'internal', message: 'Something went wrong' } }, { status: 500 })
}

function pgCode(e: unknown): string | undefined {
  for (let c: unknown = e, i = 0; c && typeof c === 'object' && i < 3; c = (c as { cause?: unknown }).cause, i++) {
    const code = (c as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>

/** Wrap a route handler: converts thrown errors and enforces a same-origin check on writes. */
export function route<C = unknown>(fn: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) checkOrigin(req)
      return await fn(req, ctx)
    } catch (e) {
      return errorResponse(e)
    }
  }
}

/**
 * Cookie-authenticated writes must come from our own origin. SameSite=Lax already stops most
 * cross-site POSTs; this closes the rest. Requests with a bearer token are exempt because they
 * do not ride on ambient cookies.
 */
function checkOrigin(req: Request) {
  if (req.headers.get('authorization')?.startsWith('Bearer ')) return
  const origin = req.headers.get('origin')
  if (!origin) return // non-browser clients (curl, tests) send no Origin and carry no ambient cookie risk
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  let ok = false
  try {
    const o = new URL(origin)
    ok = o.host === host || origin === new URL(config().APP_URL).origin
  } catch {
    ok = false
  }
  if (!ok) throw new HttpError(403, 'bad_origin', 'Cross-origin request rejected')
}

export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let data: unknown
  try {
    data = await req.json()
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body must be JSON')
  }
  return schema.parse(data)
}

export function query<T>(req: Request, schema: ZodType<T>): T {
  const u = new URL(req.url)
  return schema.parse(Object.fromEntries(u.searchParams.entries()))
}

export function clientIp(req: Request): string {
  if (config().TRUST_PROXY) {
    const cf = req.headers.get('cf-connecting-ip')
    if (cf) return cf
    const xff = req.headers.get('x-forwarded-for')
    if (xff) return xff.split(',')[0].trim()
    const real = req.headers.get('x-real-ip')
    if (real) return real
  }
  return 'local'
}

export function limit(name: string, key: string, l: Limit) {
  const retry = hit(name, key, l)
  if (retry > 0) throw new HttpError(429, 'rate_limited', 'Too many requests, try again later', { retryAfter: retry })
}
