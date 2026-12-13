import { getDb, type Db } from '@/db'
import { requireAdmin, requireUser, type AuthContext, type User } from './session'

export interface Ctx {
  db: Db
  auth: AuthContext
  user: User
}

export async function withUser(req: Request, scope?: string): Promise<Ctx> {
  const db = await getDb()
  const auth = await requireUser(db, req, scope)
  return { db, auth, user: auth.user }
}

export async function withAdmin(req: Request): Promise<Ctx> {
  const db = await getDb()
  const auth = await requireAdmin(db, req)
  return { db, auth, user: auth.user }
}

/** Route context type for dynamic segments in Next 16 (params is a promise). */
export type Params<T extends Record<string, string>> = { params: Promise<T> }
