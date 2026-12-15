/* The nutrition API inside this one (docs/WAVE3.md, step 2.4): nutrition's route handlers, built
 * into one file by apps/nutrition/scripts/build-api.mjs, answer under /api/nutrition/v1/* on the
 * same database, behind this server's sign-in. Only the owner reaches them; a handler sees the
 * owner as nutrition's one local user and never reads a cookie or a token itself.
 *
 * The bundle is FORKLIFT_NUTRITION_API in the image (/opt/forklift-nutrition/api.mjs), else the
 * build in the repo. Without one these routes answer 503 and the rest of the server runs as before.
 */
import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { HttpError } from './http-error.ts'
import type { CallFood, FoodOp } from './trpc/food/ops.ts'

type Handler = (request: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>
interface Match {
  fn: Handler | null
  params: Record<string, string>
}
/* What the bundle (apps/nutrition/scripts/build-api.mjs) exports. The body and training sources
 * are nutrition's own types (BodySource, TrainingSource in apps/nutrition/src/modules); the bundle
 * takes them as they are, so they pass through here unchecked. */
interface Bundle {
  open(url: string): Promise<unknown>
  useBodySource(source: object): void
  useTrainingSource(source: object): void
  seedIfEmpty?: (log: (line: string) => void) => Promise<boolean>
  match(method: string, rest: string): Match | null
  handle(fn: Handler, request: Request, params: Record<string, string>, signedIn: boolean): Promise<Response>
  routes: string[]
  /** One operation, for the owner, its input already parsed (apps/nutrition/src/ops.ts). */
  callFood(op: FoodOp, input?: unknown): Promise<unknown>
  /** What an error an operation threw tells the caller; null for a real fault. */
  refusal(e: unknown): { status: number; code: string; message: string; details?: unknown } | null
}
interface Log {
  log(msg: string): void
  warn(msg: string): void
  error(msg: string): void
}
export interface NutritionOptions {
  url: string
  origin: string
  body?: object
  training?: object
  log?: Log
}

export const PREFIX = '/api/nutrition/v1'
const BUNDLE =
  process.env.FORKLIFT_NUTRITION_API || fileURLToPath(new URL('../../nutrition/dist/api.mjs', import.meta.url))
// The largest body a nutrition route takes: a recipe import or a food with its photo.
const MAX_BODY = 12 * 1024 * 1024

let api: Bundle | null = null
let failed: string | null = null

// Loads the bundle and migrates nutrition's tables. Retried by the caller's own loop: a database
// that is not up yet is the same wait as for the gym's tables.
export async function openNutrition({
  url,
  origin,
  body,
  training,
  log = console
}: NutritionOptions): Promise<boolean> {
  if (!fs.existsSync(BUNDLE)) {
    failed = 'the nutrition API is not built (pnpm --filter opennutrition build:api)'
    log.warn(`gym-api: ${failed}; /api/nutrition answers 503`)
    return false
  }
  // nutrition's config reads these; the one API's own values hold for it too.
  process.env.APP_URL ||= origin
  const mod = (await import(pathToFileURL(BUNDLE).href)) as Bundle
  await mod.open(url)
  // Weigh-ins and day notes come from the gym's records (docs/WAVE3.md, step 2.2).
  if (body) mod.useBodySource(body)
  // Training-day targets and the check-in's lifts read the gym's workouts (step 3, area 6).
  if (training) mod.useTrainingSource(training)
  api = mod
  failed = null
  log.log(`gym-api: nutrition API on ${PREFIX} (${mod.routes.length} routes)`)
  // A new server gets the bundled catalogue (USDA Foundation Foods, a few NIH supplement labels)
  // the first time it starts, in the background, so food search works without a one-off job. On
  // in the image (NODE_ENV=production); NUTRITION_SEED_ON_START=1 or 0 says so elsewhere.
  const seed = process.env.NUTRITION_SEED_ON_START ?? (process.env.NODE_ENV === 'production' ? '1' : '0')
  if (seed === '1' && mod.seedIfEmpty) {
    mod
      .seedIfEmpty(line => log.log(`gym-api: seeded ${line}`))
      .catch((e: unknown) =>
        log.error(
          `gym-api: the food catalogue was not seeded (next start tries again): ${e instanceof Error ? e.message : String(e)}`
        )
      )
  }
  return true
}

export const nutritionReady = () => !!api

/* Runs one of nutrition's operations for the owner: what the `food.*` procedures call
 * (trpc/food/router.ts). A refusal comes out as an HttpError, with nutrition's own code and
 * details; before the bundle is loaded, the same 503 the REST routes answer. The types are the
 * contract's (trpc/food/ops.ts), which nutrition's own code is checked against. */
export const callFood = (async (op: FoodOp, input?: unknown) => {
  if (!api) throw new HttpError(503, failed || 'the nutrition API is starting', { code: 'nutrition-not-ready' })
  try {
    return await api.callFood(op, input)
  } catch (e) {
    const r = api.refusal(e)
    if (!r) throw e
    // How long to wait goes where every other 429 of this API has it.
    const wait = r.status === 429 ? (r.details as { retryAfter?: number } | undefined)?.retryAfter : undefined
    if (wait !== undefined)
      throw new HttpError(429, r.message, {
        code: r.code,
        extra: { retryAfter: wait },
        headers: { 'Retry-After': String(wait) }
      })
    throw new HttpError(r.status, r.message, {
      code: r.code,
      ...(r.details === undefined ? {} : { extra: { details: r.details } })
    })
  }
}) as CallFood

function readRaw(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

// Headers a handler may see: not the caller's credentials (this server already checked them) nor
// its Origin (checked here too, see csrfOk in server.ts).
const DROP = new Set(['cookie', 'authorization', 'origin', 'host', 'connection', 'content-length', 'transfer-encoding'])

/* Answers a request under PREFIX. `signedIn` is whether the caller is the owner. Returns false when
 * no route matches, so the caller answers 404 the way it does for any other path. */
export async function serveNutrition(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  signedIn: boolean
): Promise<boolean> {
  if (!api) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ error: failed || 'the nutrition API is starting', code: 'nutrition-not-ready' }))
    return true
  }
  const method = req.method ?? 'GET'
  const hit = api.match(method, url.pathname.slice(PREFIX.length))
  if (!hit) return false
  if (!hit.fn) {
    res.writeHead(405, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { code: 'method_not_allowed', message: 'Method not allowed' } }))
    return true
  }
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (DROP.has(k) || v === undefined) continue
    headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  }
  const hasBody = !['GET', 'HEAD'].includes(method)
  let body: Uint8Array<ArrayBuffer> | undefined
  if (hasBody) {
    try {
      body = new Uint8Array(await readRaw(req))
    } catch (e) {
      res.writeHead((e as { status?: number }).status || 400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { code: 'body_too_large', message: 'The request is too large' } }))
      return true
    }
  }
  const request = new Request(`http://localhost/api/v1${url.pathname.slice(PREFIX.length)}${url.search}`, {
    method,
    headers,
    ...(body ? { body } : {})
  })
  const response = await api.handle(hit.fn, request, hit.params, signedIn)
  const out: Record<string, string> = {}
  response.headers.forEach((v, k) => {
    if (k !== 'set-cookie') out[k] = v
  })
  // nutrition's own cookies (its session, its setup screen) mean nothing here.
  res.writeHead(response.status, out)
  res.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()))
  return true
}
