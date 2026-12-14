// Who is calling. Served by the one API (apps/gym/api), the caller is the owner the gym API signed in,
// and that is the one local user. Nutrition's own tests sign in with a session cookie instead: the
// database keeps only the SHA-256 of its token.
import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, lt } from 'drizzle-orm'
import type { Db } from '@/db'
import { sessions, users } from '@/db/schema'
import { config } from './config'
import { hostAuth } from './host'
import { HttpError } from './http'

export const SESSION_COOKIE = 'on_session'
const DAY = 86_400_000

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')

export type User = typeof users.$inferSelect
export type PublicUser = Omit<User, 'passwordHash'>

export function publicUser(u: User): PublicUser {
  const { passwordHash: _ignored, ...rest } = u
  return rest
}

export async function createSession(
  db: Db,
  userId: string,
  userAgent: string | null
): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken()
  const expiresAt = new Date(Date.now() + config().SESSION_DAYS * DAY)
  await db
    .insert(sessions)
    .values({ id: sha256(token), userId, expiresAt, userAgent: userAgent?.slice(0, 300) ?? null })
  // opportunistic cleanup of expired sessions
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  return { token, expiresAt }
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

export interface AuthContext {
  user: User
  via: 'session'
  sessionId?: string
}

/** Resolve the caller: the one API's signed-in owner, else a session cookie. Null when anonymous. */
export async function authenticate(db: Db, req: Request): Promise<AuthContext | null> {
  // Served by the one API: it signed the caller in, and the owner is the one local user.
  const host = hostAuth.getStore()
  if (host) {
    if (!host.signedIn) return null
    const { localUser } = await import('@/modules/account/local')
    return { user: await localUser(db), via: 'session' }
  }
  const token = readCookie(req, SESSION_COOKIE)
  return token ? await sessionUser(db, token) : null
}

async function sessionUser(db: Db, token: string): Promise<AuthContext | null> {
  const id = sha256(token)
  const rows = await db
    .select({ user: users, session: sessions })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date())))
    .limit(1)
  const row = rows[0]
  if (!row) return null
  // sliding expiry, written at most once an hour
  if (Date.now() - row.session.lastSeenAt.getTime() > 3_600_000) {
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + config().SESSION_DAYS * DAY) })
      .where(eq(sessions.id, id))
  }
  return { user: row.user, via: 'session', sessionId: id }
}

export async function requireUser(db: Db, req: Request): Promise<AuthContext> {
  const ctx = await authenticate(db, req)
  if (!ctx) throw new HttpError(401, 'unauthenticated', 'Sign in required')
  return ctx
}

export async function requireAdmin(db: Db, req: Request): Promise<AuthContext> {
  const ctx = await requireUser(db, req)
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Admins only')
  return ctx
}
