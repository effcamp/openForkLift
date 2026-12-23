/* One set of body data (docs/design/SYNC.md): the weigh-ins, measurements and day notes are
   the gym's records, and nutrition reads them from there.

   - `weightsKg`, `bodyFatDays` and `dayNoteText` are what nutrition's check-in, history and day view read, and
     `weightsKg` and `bodyDays` what the daily health numbers do.

   The gym keeps a weight in the profile's unit (the `unit` setting, kg or lb), or for a while after a switch in
   the one before it (the record's own `unit`), and a length in cm. */
import { dailyModeOf, daysFrom } from '@forklift/core/weigh-ins'
import type { Db } from './index.ts'
import type { BodyKind } from '@forklift/core/body-values'

const LB_PER_KG = 2.2046226218

/** The profile's weight unit. */
export async function weightUnit(db: Db): Promise<'kg' | 'lb'> {
  const [row] = await db.$client<{ unit: string | null }[]>`
    select data #>> '{}' as unit from gym.settings where id = 'unit' and deleted_at is null`
  return row?.unit === 'lb' ? 'lb' : 'kg'
}

/** The weight of each day from `from` to `to` (YYYY-MM-DD, both included), in kg, oldest first: the one of its readings
    that the profile's daily value picks, as the app shows it (core/weigh-ins.ts). */
export async function weightsKg(db: Db, from: string, to: string): Promise<{ date: string; weightKg: number }[]> {
  const unit = await weightUnit(db)
  const [chosen] = await db.$client<{ data: unknown }[]>`
    select data from gym.settings where id = 'bwDaily' and deleted_at is null`
  const rows = await db.$client<{ date: string; data: Record<string, unknown>; weight: number; unit: string | null }[]>`
    select to_char(date, 'YYYY-MM-DD') as date, data, weight, unit
      from gym.weigh_ins
     where deleted_at is null and weight > 0 and date between ${from} and ${to}`
  // The day's value is worked out in the unit of its readings, as the app does. Where those are of both, in kg.
  const inKg = (w: number, u: string) => (u === 'lb' ? w / LB_PER_KG : w)
  const units = new Set(rows.map(r => r.unit ?? unit))
  const one = units.size === 1 ? [...units].join('') : null
  const days = daysFrom(
    rows.map((r, i) => ({
      id: String(i),
      data: { ...r.data, d: r.date, w: one ? r.weight : inKg(r.weight, r.unit ?? unit) }
    })),
    dailyModeOf({ bwDaily: chosen?.data })
  )
  return days.map(day => ({ date: day.d, weightKg: Math.round(inKg(day.w ?? 0, one ?? 'kg') * 100) / 100 }))
}

/** What a scale said of the body besides the weight, for each day from `from` to `to`, oldest first: of each kind
    (core/body-values.ts has their units) the day's first. It is on a weigh-in (`body`), or by itself from the health hub
    (S.bodyComp), where the phone gave it a day (`d`). None typed in Body measurements. `weighIns` false: not what is on a
    weigh-in, for who may not see those. */
export async function bodyDays(
  db: Db,
  from: string,
  to: string,
  kinds: readonly BodyKind[],
  { weighIns = true }: { weighIns?: boolean } = {}
): Promise<{ date: string; kind: BodyKind; value: number }[]> {
  const rows = await db.$client<{ date: string; kind: BodyKind; value: number }[]>`
    select distinct on (date, kind) date, kind, value from (
      select data ->> 'd' as date, data ->> 'k' as kind, (data ->> 'v')::float as value, (data ->> 't')::float as t
        from gym.map_entries
       where deleted_at is null and map = 'bodyComp' and data ->> 'k' = any(${[...kinds]})
      union all
      select to_char(date, 'YYYY-MM-DD'), b.key, b.value::float, coalesce(data -> 'seen' ->> 't', data ->> 't')::float
        from gym.weigh_ins,
             jsonb_each_text(case jsonb_typeof(data -> 'body') when 'object' then data -> 'body' else '{}' end) b
       where ${weighIns} and deleted_at is null and b.key = any(${[...kinds]}) and b.value is not null
    ) readings
     where date between ${from} and ${to}
     order by date, kind, t`
  return rows.map(r => ({ date: r.date, kind: r.kind, value: r.value }))
}
/** The scale's body fat of each day, in %. */
export const bodyFatDays = async (db: Db, from: string, to: string): Promise<{ date: string; pct: number }[]> =>
  (await bodyDays(db, from, to, ['fat'])).map(r => ({ date: r.date, pct: r.value }))

// The gym's quick picks, for a day note that has no text of its own.
const TAG_LABEL: Record<string, string> = { sick: 'Sick', travel: 'Travelling', rest: 'Rest day', injured: 'Injured' }

/** The day's note as one line of text, or null. */
export async function dayNoteText(db: Db, date: string): Promise<string | null> {
  const [row] = await db.$client<{ data: { text?: unknown; tag?: unknown } | null }[]>`
    select data from core.day_notes where id = ${date} and deleted_at is null`
  const d = row?.data
  if (!d || typeof d !== 'object') return null
  const text = typeof d.text === 'string' ? d.text.trim() : ''
  return text || (typeof d.tag === 'string' ? (TAG_LABEL[d.tag] ?? null) : null)
}
