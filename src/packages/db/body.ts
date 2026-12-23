/* One set of body data (docs/design/SYNC.md): the weigh-ins, measurements and day notes are
   the gym's records, and nutrition reads them from there.

   - `weightsKg`, `bodyFatDays` and `dayNoteText` are what nutrition's check-in, history and day view read, and
     `weightsKg` and `bodyDays` what the daily health numbers do.
   - `foldNutritionBody` moves what nutrition kept on its own (`nutrition.body_weights`,
     `body_measurements`, `day_notes`) into the records, once: a day the records already have
     keeps theirs, and the nutrition rows go either way, so a second run finds nothing to do.

   The gym keeps a weight in the profile's unit (the `unit` setting, kg or lb), or for a while after a switch in
   the one before it (the record's own `unit`), and a length in cm. */
import { dailyModeOf, daysFrom } from '@forklift/core/weigh-ins'
import type { Db } from './index.ts'
import { applyChanges, TABLE_NAMES } from './sync.ts'
import type { Change } from './sync.ts'
import type { Kind } from './records.ts'
import type { BodyKind } from '@forklift/core/body-values'

const LB_PER_KG = 2.2046226218
const round1 = (n: number) => Math.round(n * 10) / 10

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

// Nutrition's measurement kinds as the gym's fields: one arm and one thigh go to the right side.
const MEASURE_FIELD: Record<string, string> = {
  waist: 'waist',
  hips: 'hips',
  chest: 'chest',
  neck: 'neck',
  arm: 'upperArmRight',
  thigh: 'thighRight',
  bodyFat: 'bodyFat'
}

async function hasDay(db: Db, kind: Kind, date: string): Promise<boolean> {
  const table = TABLE_NAMES[kind]
  const col = kind === 'day_note' ? 'id' : 'date'
  // A tombstone counts: a day deleted in the app stays deleted.
  const rows = await db.$client.unsafe(`select 1 from ${table} where ${col} = $1 limit 1`, [date])
  return rows.length > 0
}

/** Moves nutrition's own weigh-ins, measurements and day notes into the records, then drops them.
    Returns how many records it wrote. Does nothing while nutrition's tables are not there. */
export async function foldNutritionBody(db: Db): Promise<number> {
  const [exists] = await db.$client<{ ok: boolean }[]>`select to_regclass('nutrition.body_weights') is not null as ok`
  if (!exists?.ok) return 0
  // Nutrition's one user: whom its local mode answers as (the first admin, else the oldest).
  const [owner] = await db.$client<{ id: string }[]>`
    select id from nutrition.users order by case when role = 'admin' then 0 else 1 end, created_at, id limit 1`
  if (!owner) return 0
  const uid = owner.id
  // Not one transaction: applyChanges writes each record in its own. A run cut short is finished
  // by the next one: what it wrote is a day the records have, and each change's opId answers once.
  {
    const t = db
    const unit = await weightUnit(t)
    const changes: Change[] = []
    const add = (kind: Kind, id: string, at: number, data: unknown) =>
      changes.push({ opId: `fold:${kind}:${id}`, kind, id, baseVersion: 0, at, data })

    // Rows copied from openGym (source 'opengym') are the gym's own weigh-ins already.
    const weights = await t.$client<{ date: string; kg: number; at: Date }[]>`
      select to_char(date, 'YYYY-MM-DD') as date, weight_kg as kg, created_at as at
        from nutrition.body_weights where user_id = ${uid} and source = 'manual' order by date`
    for (const w of weights) {
      if (await hasDay(t, 'weigh_in', w.date)) continue
      const at = new Date(w.at).getTime()
      const value = round1(unit === 'lb' ? w.kg * LB_PER_KG : w.kg)
      const id = `${w.date}.n${at.toString(36)}`
      add('weigh_in', id, at, { id, d: w.date, at: null, w: value, t: at, src: 'nutrition' })
    }

    const measures = await t.$client<{ date: string; kind: string; value: number; at: Date }[]>`
      select to_char(date, 'YYYY-MM-DD') as date, kind, value, created_at as at
        from nutrition.body_measurements where user_id = ${uid} order by date, kind`
    const byDay = new Map<string, { at: number; fields: Record<string, number> }>()
    for (const m of measures) {
      const field = MEASURE_FIELD[m.kind]
      if (!field) continue
      const day = byDay.get(m.date) || { at: 0, fields: {} }
      day.fields[field] = round1(m.value)
      day.at = Math.max(day.at, new Date(m.at).getTime())
      byDay.set(m.date, day)
    }
    for (const [date, m] of byDay) {
      if (await hasDay(t, 'measurement', date)) continue
      const id = `${date}|${m.at}`
      add('measurement', id, m.at, { id, d: date, t: m.at, ...m.fields })
    }

    const notes = await t.$client<{ date: string; text: string; at: Date }[]>`
      select to_char(date, 'YYYY-MM-DD') as date, text, updated_at as at
        from nutrition.day_notes where user_id = ${uid} order by date`
    for (const n of notes) {
      if (!n.text.trim() || (await hasDay(t, 'day_note', n.date))) continue
      const at = new Date(n.at).getTime()
      add('day_note', n.date, at, { text: n.text.trim().slice(0, 500), _ts: at })
    }

    const results = changes.length ? await applyChanges(t, changes) : []
    await t.$client`delete from nutrition.body_weights where user_id = ${uid}`
    await t.$client`delete from nutrition.body_measurements where user_id = ${uid}`
    await t.$client`delete from nutrition.day_notes where user_id = ${uid}`
    return results.filter(r => r.status === 'ok').length
  }
}
