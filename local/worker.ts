// The server, inside the app: a Web Worker that answers the page's /api requests with the very
// route handlers a real server uses (src/app/api), over a database in IndexedDB.
import './shims/globals'
import { ROUTES } from './routes.gen'
import { backup, bootTimes, getDb, onBootStep, restore } from './shims/db'
import type { FromWorker, LocalRequest, LocalResponse, ToWorker } from './protocol'

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response
type RouteModule = Partial<Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS', Handler>>

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)

onBootStep((step) => post({ type: 'boot', step }))

const table = ROUTES.map(([pattern, load]) => {
  const names: string[] = []
  const source = pattern
    .split('/')
    .map((seg) => {
      const m = /^\[(\.\.\.)?(.+)\]$/.exec(seg)
      if (!m) return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      names.push(m[2])
      return m[1] ? '(.+)' : '([^/]+)'
    })
    .join('/')
  return { re: new RegExp(`^${source}/?$`), names, load, dynamic: names.length }
  // a fixed path wins over one with a placeholder: /foods/search before /foods/[id]
}).sort((a, b) => a.dynamic - b.dynamic)

const json = (status: number, code: string, message: string) => new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

const running = new Map<number, AbortController>()

/** Two answers only the phone has: the whole database as a file, and taking one back. */
async function phoneOnly(r: LocalRequest, url: URL): Promise<Response | null> {
  if (url.pathname === '/api/local/boot' && r.method === 'GET') return new Response(JSON.stringify({ times: bootTimes }), { headers: { 'content-type': 'application/json' } })
  if (url.pathname === '/api/local/backup' && r.method === 'GET') {
    const file = await backup()
    const day = new Date().toISOString().slice(0, 10)
    return new Response(file, { headers: { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="opennutrition-backup-${day}.tar.gz"` } })
  }
  if (url.pathname === '/api/local/restore' && r.method === 'POST') {
    if (!r.body || r.body.byteLength < 1000) return json(400, 'not_a_backup', 'That file is not an openNutrition backup')
    try {
      await restore(new Blob([r.body]))
    } catch (e) {
      if ((e as Error).message === 'not_a_backup') return json(400, 'not_a_backup', 'That file is not an openNutrition backup')
      throw e
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json; charset=utf-8' } })
  }
  return null
}

async function handle(r: LocalRequest): Promise<Response> {
  const url = new URL(r.url, self.location.origin)
  const own = await phoneOnly(r, url)
  if (own) return own
  const hit = table.find((t) => t.re.test(url.pathname))
  if (!hit) return json(404, 'not_found', 'No such route')
  const m = hit.re.exec(url.pathname)!
  const params: Record<string, string> = {}
  hit.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])))
  const mod = (await hit.load()) as RouteModule
  const handler = mod[r.method.toUpperCase() as keyof RouteModule]
  if (!handler) return json(405, 'method_not_allowed', 'Method not allowed')
  const abort = new AbortController()
  running.set(r.id, abort)
  const headers = new Headers(r.headers)
  // same origin by construction: the page and this worker are one app
  headers.set('host', url.host)
  headers.delete('origin')
  const req = new Request(url, { method: r.method, headers, body: r.body && !['GET', 'HEAD'].includes(r.method.toUpperCase()) ? r.body : undefined, signal: abort.signal })
  return handler(req, { params: Promise.resolve(params) })
}

async function answer(r: LocalRequest) {
  let res: Response
  try {
    res = await handle(r)
  } catch (e) {
    console.error('local server:', e)
    res = json(500, 'internal', 'Something went wrong')
  } finally {
    running.delete(r.id)
  }
  const body = res.body ? await res.arrayBuffer() : null
  const out: LocalResponse = { id: r.id, status: res.status, headers: [...res.headers.entries()], body }
  post({ type: 'response', res: out }, body ? [body] : [])
}

self.addEventListener('message', (ev: MessageEvent<ToWorker>) => {
  const m = ev.data
  if (m.type === 'request') void answer(m.req)
  else if (m.type === 'abort') running.get(m.id)?.abort()
})

// open the database right away, so the first screen does not wait for the first question
getDb().catch((e) => post({ type: 'boot-error', message: String((e as Error)?.message ?? e) }))
