import { readFileSync } from 'node:fs'
import { eq, sql } from 'drizzle-orm'
import type { ZodType } from 'zod'
import type { FoodOp, FoodOps } from '@forklift/contract/food/ops'
import { addDays } from '@forklift/core/time'
import { logMealInput, writeFoodInput, writeRecipeInput } from '@forklift/contract/food/schemas'
import { createDb, getDb, useDb, type Db } from '@/db'
import { users, type UserSettings } from '@/db/schema'
import { exportFile, type ExportAsked } from '@/export'
import { DEFAULT_SETTINGS } from '@/modules/account/service'
import { refusal, runOp } from '@/ops'
import { body, useBodySource } from '@/modules/body/source'
import type { User } from '@/server/user'

/** Run one migration file again, as an upgrade would: for tests of migrations that repair existing rows. */
export async function runMigration(db: Db, file: string) {
  const text = readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8')
  for (const stmt of text.split('--> statement-breakpoint')) if (stmt.trim()) await db.execute(sql.raw(stmt))
}

/** Fresh in-memory PGlite with all migrations applied, installed as the process db. */
export async function freshDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const h = await createDb('pglite:memory', { migrate: true })
  useDb(h)
  return {
    db: h.db,
    close: async () => {
      useDb(undefined)
      await h.close()
    },
  }
}

/** The scale, as the gym's records give it: `kg` for a day of the range, or null. */
export const weighed = (from: string, days: number, kg: (n: number) => number | null) => {
  const all = Array.from({ length: days }, (_, n) => ({ date: addDays(from, n), weightKg: kg(n) })).filter((d): d is { date: string; weightKg: number } => d.weightKg != null)
  useBodySource({ ...body(), weights: (_db, _user, a, b) => Promise.resolve(all.filter((d) => d.date >= a && d.date <= b)) })
}

export interface Person {
  id: string
  email: string
}

let n = 0
/** A fresh person. The app has one user; the tests use several, to see that nobody's data shows up in another's. */
export async function signUp(name = 'user'): Promise<Person> {
  const email = `${name}${++n}-${Date.now()}@example.test`
  const [u] = await (await getDb()).insert(users).values({ email, displayName: name, settings: { ...DEFAULT_SETTINGS } }).returning({ id: users.id })
  return { id: u.id, email }
}

/** The person's row, as an operation gets it. */
export async function userOf(who: Person): Promise<User> {
  const [user] = await (await getDb()).select().from(users).where(eq(users.id, who.id))
  return user
}

/** What `runOp` reads of an input itself; the rest is each operation's own. */
type Input = { id?: string; key?: string } | undefined
// The gym API's own router, by its path: an import would have tsc check the whole gym API as well.
const { foodRouter } = (await import(new URL('../../../services/api/trpc/food/router.ts', import.meta.url).href)) as {
  foodRouter: { _def: { procedures: Record<string, { _def: { inputs: ZodType<Input>[] } }> } }
}
/** The `food.*` procedures' input schemas, by operation: what the gym API checks before it runs one. */
export const inputs: Record<string, ZodType<Input> | undefined> = {
  ...Object.fromEntries(Object.entries(foodRouter._def.procedures).map(([name, p]) => [name, p._def.inputs[0]])),
  // only a token's (trpc/token-food.ts log)
  'diary.logMeal': logMealInput,
  'recipes.write': writeRecipeInput,
  'foods.write': writeFoodInput,
}

/**
 * Runs an operation as this person, the way the gym API does: the input is checked, a refusal becomes its
 * status and code, and the answer is read back as JSON. `input` is loose, so a test can send a wrong one.
 */
export async function run(who: Person, op: FoodOp, input?: unknown) {
  const db = await getDb()
  const user = await userOf(who)
  const parsed = inputs[op]?.safeParse(input)
  const answer = (status: number, data: unknown) => ({ status, json: JSON.parse(JSON.stringify(data)) })
  if (parsed && !parsed.success) return answer(400, { error: { code: 'invalid_input', details: parsed.error.issues } })
  try {
    return answer(200, await runOp({ db, user }, op, parsed?.data))
  } catch (e) {
    const r = refusal(e)
    if (!r) throw e
    return answer(r.status, { error: r })
  }
}

/** The food export of this person. */
export async function exported(who: Person, asked: ExportAsked = {}) {
  return exportFile({ db: await getDb(), user: await userOf(who) }, asked)
}

/** The whole export of this person, read back. */
export async function exportedJson(who: Person): Promise<Record<string, unknown>> {
  return JSON.parse((await exported(who)).text) as Record<string, unknown>
}

/** Sets what the app has no switch for here, but an account may hold: the weight goal, a country. */
export async function setOld(who: Person, change: Partial<UserSettings>): Promise<void> {
  const { settings } = await userOf(who)
  await (await getDb()).update(users).set({ settings: { ...settings, ...change } }).where(eq(users.id, who.id))
}

/** An operation that has to work, with the answer the contract says it has. */
export async function ask<K extends FoodOp>(who: Person, op: K, input: object = {}): Promise<FoodOps[K]['out']> {
  const r = await run(who, op, input)
  if (r.status !== 200) throw new Error(`${op} answered ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`)
  return r.json as FoodOps[K]['out']
}
