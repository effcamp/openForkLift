// Whose data it is. The gym API (src/services/api) signs its owner in and runs nutrition's operations for
// the one local user (modules/account/local.ts); nutrition has no sign-in of its own.
import type { users } from '@/db/schema'

export type User = typeof users.$inferSelect
export type PublicUser = Omit<User, 'passwordHash'>

export function publicUser(u: User): PublicUser {
  const { passwordHash: _ignored, ...rest } = u
  return rest
}
