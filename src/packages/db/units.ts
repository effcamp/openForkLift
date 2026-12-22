/* The records in kg or lb. After a switch made by an app that converts by itself, some are still in the unit before
   it, and each says which one its numbers are in (`unit`, docs/design/SYNC.md). They are converted one by one with
   core's convertStateUnit, as the app converts its copy, so that both get the same numbers. */
import { withCustom } from '@forklift/core/exercises'
import type { State } from '@forklift/core/model'
import { convertStateUnit } from '@forklift/core/units'
import { LIST_KINDS, MAP_KINDS, joinProfile } from './records.ts'
import type { Kind, ProfileRecord } from './records.ts'

export type Unit = 'kg' | 'lb'
type Doc = Record<string, unknown>
interface InUnit {
  kind: Kind
  id: string
  data: unknown
  unit?: string | null
}

/** A unit as it is stored: a profile that says none is in kg. */
export const asUnit = (v: unknown): Unit => (v === 'lb' ? 'lb' : 'kg')

/** Where a record is in the profile document: its field, and its place in that. */
function placeOf({ kind, id }: InUnit): { field: string; key: string | null } {
  if (kind === 'setting') return { field: id, key: null }
  if (kind === 'map_entry') return { field: id.slice(0, id.indexOf(':')), key: id.slice(id.indexOf(':') + 1) }
  if (kind in MAP_KINDS) return { field: MAP_KINDS[kind as keyof typeof MAP_KINDS], key: id }
  return { field: LIST_KINDS[kind as keyof typeof LIST_KINDS], key: '0' }
}

/** The data in `to` of each of the `records` that is in the other unit; one that does not say is in `profile`, the
    profile's. Undefined where the new unit has no such record: a bar that is now the usual one for its exercise.
    One that cannot be read is left out, and so stays in the unit it says: an app sets it aside (its saved-data.ts),
    and it must not keep the rest from being converted. The unit itself is left out too: who switches writes that. */
export function dataIn<R extends InUnit>(records: R[], to: Unit, profile: Unit): Map<R, unknown> {
  const from = to === 'kg' ? 'lb' : 'kg'
  const old = records.filter(
    r => asUnit(r.unit ?? profile) === from && !(r.kind === 'setting' && (r.id === 'unit' || r.id === 'unitSet'))
  )
  const out = new Map<R, unknown>()
  if (!old.length) return out
  // What the conversion of one record reads of the others: exercises with a unit of their own, and the bars.
  const pins = records.filter(r => r.kind === 'map_entry' && r.id.startsWith('exUnit:'))
  const exUnit = Object.fromEntries(pins.map(r => [placeOf(r).key, r.data]))
  const barDefaults = records.find(r => r.kind === 'setting' && r.id === 'barDefaults')?.data
  const customEx = records.filter(r => r.kind === 'exercise').map(r => r.data)
  withCustom(customEx, () => {
    for (const r of old) {
      const { field, key } = placeOf(r)
      const own = key === null ? r.data : r.kind in LIST_KINDS ? [r.data] : { [key]: r.data }
      const part = { barDefaults, exUnit, [field]: own, unit: from } as unknown as State
      try {
        const turned = (convertStateUnit(part, to) as unknown as Doc)[field]
        out.set(r, key === null ? turned : (turned as Doc)[key])
      } catch {
        /* not to be read */
      }
    }
  })
  return out
}

/** The document the records make, in the unit their `unit` setting says. */
export function profileIn(records: (ProfileRecord & { unit?: string | null })[]): Doc {
  const unit = asUnit(records.find(r => r.kind === 'setting' && r.id === 'unit')?.data)
  const turned = dataIn(records, unit, unit)
  const inUnit = records.map(r => (turned.has(r) ? { ...r, data: turned.get(r) } : r))
  return joinProfile(inUnit.filter(r => r.data !== undefined))
}
