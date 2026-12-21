/* What the app counts of its own use (docs/USAGE_STATS.md): added up by day in core.usage_daily, and
   read back as one list of screens and one of buttons. */
import type { Db } from './index.ts'

/** One screen (`name` '') or one button on it, and how often it was used that day. */
export interface UsageCount {
  /** The device's own calendar day. */
  day: string
  screen: string
  name: string
  count: number
}
const KEEP_DAYS = 400

/** Adds a device's counts to what is there, and drops what is too old on `today` (YYYY-MM-DD). */
export async function addUsage(
  db: Db,
  client: 'app' | 'web',
  counts: readonly UsageCount[],
  today: string
): Promise<void> {
  await db.$client.begin(async sql => {
    for (const c of counts)
      await sql`insert into core.usage_daily (day, client, screen, name, count)
        values (${c.day}, ${client}, ${c.screen}, ${c.name}, ${c.count})
        on conflict (day, client, screen, name) do update set count = core.usage_daily.count + excluded.count`
    await sql`delete from core.usage_daily where day < ${today}::date - ${KEEP_DAYS}::int`
  })
}

/** The last `days` days up to `today` (YYYY-MM-DD), most used first. */
export async function usageSummary(db: Db, days: number, today: string) {
  const rows = await db.$client<
    { screen: string; name: string; app: number; web: number; days_used: number; last_day: string }[]
  >`select screen, name,
      coalesce(sum(count) filter (where client = 'app'), 0)::int as app,
      coalesce(sum(count) filter (where client = 'web'), 0)::int as web,
      count(distinct day)::int as days_used, max(day)::text as last_day
    from core.usage_daily where day > ${today}::date - ${days}::int
    group by screen, name order by sum(count) desc, screen, name`
  const [first] = await db.$client<{ day: string | null }[]>`select min(day)::text as day from core.usage_daily`
  return {
    /** The first day anything was counted: what is missing from a short history is not unused. */
    counting_since: first?.day ?? null,
    screens: rows
      .filter(r => !r.name)
      .map(({ screen, app, web, days_used, last_day }) => ({ screen, app, web, days_used, last_day })),
    buttons: rows.filter(r => r.name)
  }
}
