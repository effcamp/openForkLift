import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { createDb, setDbForTests, type Db } from '@/db'

/** Run one migration file again, as an upgrade would: for tests of migrations that repair existing rows. */
export async function runMigration(db: Db, file: string) {
  const text = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), 'utf8')
  for (const stmt of text.split('--> statement-breakpoint')) if (stmt.trim()) await db.execute(sql.raw(stmt))
}

/** Fresh in-memory PGlite with all migrations applied, installed as the process db. */
export async function freshDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const h = await createDb('pglite:memory', { migrate: true })
  setDbForTests(h)
  return {
    db: h.db,
    close: async () => {
      setDbForTests(undefined)
      await h.close()
    },
  }
}

type AnyHandler = (req: Request, ctx: never) => Promise<Response>

export interface CallOpts {
  body?: unknown
  cookie?: string
  headers?: Record<string, string>
  params?: Record<string, string>
}

/** Invoke a Next route handler directly. */
export async function call(handler: AnyHandler, method: string, path: string, opts: CallOpts = {}) {
  const headers = new Headers(opts.headers)
  if (opts.cookie) headers.set('cookie', opts.cookie)
  let body: BodyInit | undefined
  if (opts.body instanceof FormData) body = opts.body
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body)
    headers.set('content-type', 'application/json')
  }
  const req = new Request(`http://localhost${path}`, { method, headers, body })
  const res = await handler(req, { params: Promise.resolve(opts.params ?? {}) } as never)
  const text = await res.text()
  let json: any = null // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, json, headers: res.headers }
}

export function cookieFrom(res: { headers: Headers }): string {
  const sc = res.headers.get('set-cookie') ?? ''
  return sc.split(';')[0]
}

let n = 0
/**
 * A fresh user and a session cookie for it. Nutrition's own sign-up went with its Next.js app; the
 * one API signs its owner in itself (src/server/host.ts), and a cookie session is how these tests
 * act as different people.
 */
export async function signUp(name = 'user'): Promise<{ cookie: string; id: string; email: string }> {
  const { getDb } = await import('@/db')
  const { createUser } = await import('@/modules/account/service')
  const { createSession, SESSION_COOKIE } = await import('@/server/session')
  const db = await getDb()
  const email = `${name}${++n}-${Date.now()}@example.test`
  const u = await createUser(db, { email, displayName: name })
  const { token } = await createSession(db, u.id, null)
  return { cookie: `${SESSION_COOKIE}=${token}`, id: u.id, email }
}
