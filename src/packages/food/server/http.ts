// The errors an operation refuses with, what each tells the caller, and the rate limit.
import { ZodError } from 'zod'
import { ConversionError } from '@/lib/nutrients/units'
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

export interface Refusal {
  status: number
  code: string
  message: string
  details?: unknown
}

/** What a thrown error tells the caller, or null for a real fault (the gym API logs it and answers 500). */
export function refusal(e: unknown): Refusal | null {
  if (e instanceof HttpError) return { status: e.status, code: e.code, message: e.message, details: e.details }
  if (e instanceof ZodError)
    return { status: 400, code: 'invalid_input', message: 'Invalid input', details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }
  if (e instanceof ConversionError) return { status: 422, code: e.code, message: e.message }
  // Postgres refused a value for its column type (a made-up id that is not a uuid): bad input, not a crash
  if (pgCode(e) === '22P02') return { status: 400, code: 'invalid_input', message: 'Invalid input' }
  return null
}

function pgCode(e: unknown): string | undefined {
  for (let c: unknown = e, i = 0; c && typeof c === 'object' && i < 3; c = (c as { cause?: unknown }).cause, i++) {
    const code = (c as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

export function limit(name: string, key: string, l: Limit) {
  const retry = hit(name, key, l)
  if (retry > 0) throw new HttpError(429, 'rate_limited', 'Too many requests, try again later', { retryAfter: retry })
}
