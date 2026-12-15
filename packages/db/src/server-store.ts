/* The gym API's own state in `core` (root docs/WAVE3.md, step 2.3): the owner and the other
   profiles (core.users), every session (core.sessions), and the rest of what it used to keep in
   db.json, one row per collection (core.server_state).

   The API keeps all of it in memory and changes it synchronously, as it did with db.json; after
   each change it hands the whole object here, and `saveServerDb` writes only the rows that differ
   from the last save, in one transaction. */
import type { Db } from './index.ts'

type Row = Record<string, unknown>
export interface ServerDb {
  users: Row[]
  sessions: Row[]
  [collection: string]: unknown
}

/** What a save takes: the API's own state, whatever the types of its rows. */
export interface ServerDbInput {
  users: readonly object[]
  sessions: readonly object[]
}

/** What was last written, to compare the next save with: each row as JSON with its place. */
export interface Saved {
  users: Map<string, string>
  sessions: Map<string, string>
  state: Map<string, string>
}

const ROWS = ['users', 'sessions'] as const
const keyed = (list: unknown, key: (r: Row) => unknown) => {
  const out = new Map<string, string>()
  if (Array.isArray(list))
    list.forEach((r, i) => {
      if (!r || typeof r !== 'object') return
      const id = key(r as Row)
      if (typeof id === 'string' && id && !out.has(id)) out.set(id, JSON.stringify([i, r]))
    })
  return out
}

/** The state as it would be written: what `saveServerDb` compares. */
export function snapshotOf(S: ServerDbInput): Saved {
  const state = new Map<string, string>()
  for (const [k, v] of Object.entries(S))
    if (!(ROWS as readonly string[]).includes(k) && v !== undefined) state.set(k, JSON.stringify(v))
  return { users: keyed(S.users, r => r.id), sessions: keyed(S.sessions, r => r.id), state }
}

/** The state from `core`, or null when there is none yet (a new server, or one still on db.json). */
export async function loadServerDb(db: Db): Promise<ServerDb | null> {
  const sql = db.$client
  const [users, sessions, state] = await Promise.all([
    sql<{ data: Row }[]>`select data from core.users order by ord`,
    sql<{ data: Row }[]>`select data from core.sessions order by ord`,
    sql<{ name: string; data: unknown }[]>`select name, data from core.server_state`
  ])
  if (!users.length && !sessions.length && !state.length) return null
  const out: ServerDb = { users: users.map(r => r.data), sessions: sessions.map(r => r.data) }
  for (const r of state) out[r.name] = r.data
  return out
}

/** Writes what changed since `prev` (null: everything), in one transaction, and returns what is
    now saved. */
export async function saveServerDb(db: Db, prev: Saved | null, next: ServerDbInput): Promise<Saved> {
  const now = snapshotOf(next)
  const before = prev || { users: new Map(), sessions: new Map(), state: new Map() }
  await db.$client.begin(async sql => {
    for (const [id] of before.sessions) if (!now.sessions.has(id)) await sql`delete from core.sessions where id = ${id}`
    for (const [id] of before.users) if (!now.users.has(id)) await sql`delete from core.users where id = ${id}`
    for (const [name] of before.state)
      if (!now.state.has(name)) await sql`delete from core.server_state where name = ${name}`
    for (const [id, json] of now.users) {
      if (before.users.get(id) === json) continue
      const [ord, r] = JSON.parse(json) as [number, Row]
      await sql`insert into core.users (id, ord, name, data, updated_at) values (${id}, ${ord}, ${typeof r.name === 'string' ? r.name : null}, ${JSON.stringify(r)}::jsonb, now())
        on conflict (id) do update set ord = excluded.ord, name = excluded.name, data = excluded.data, updated_at = now()`
    }
    for (const [id, json] of now.sessions) {
      if (before.sessions.get(id) === json) continue
      const [ord, r] = JSON.parse(json) as [number, Row]
      await sql`insert into core.sessions (id, ord, user_id, token_hash, data, updated_at) values (${id}, ${ord}, ${String(r.userId ?? '')}, ${String(r.h ?? id)}, ${JSON.stringify(r)}::jsonb, now())
        on conflict (id) do update set ord = excluded.ord, user_id = excluded.user_id, token_hash = excluded.token_hash, data = excluded.data, updated_at = now()`
    }
    for (const [name, json] of now.state) {
      if (before.state.get(name) === json) continue
      await sql`insert into core.server_state (name, data, updated_at) values (${name}, ${json}::jsonb, now())
        on conflict (name) do update set data = excluded.data, updated_at = now()`
    }
  })
  return now
}
