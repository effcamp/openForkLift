/* The server's records in memory, for tests of the app that need no Postgres: what sync.ts answers to a push, a
   pull and an assistant's write, without the tables. The rules are written here a second time, so
   pretend-server.test.ts gives this one and the real one the same random changes and compares every answer. A rule
   that changes in sync.ts changes here in the same pull request. */
import { LIST_KINDS, OTHER_UNIT, inNewForm, listIds, placeList } from '../records.ts'
import type { Kind, ProfileRecord } from '../records.ts'
import { KINDS, invalidChange, recordsOf } from '../sync.ts'
import type { Change, ChangeResult, Heard, SyncedRecord, UnitSwitch } from '../sync.ts'
import { asUnit, dataIn, profileIn } from '../units.ts'
import type { Unit } from '../units.ts'

type Doc = Record<string, unknown>

/** A record as it is stored: `at` is the time of its last edit (null: from the import), as `edited_at` is. */
export interface Stored {
  kind: Kind
  id: string
  version: number
  seq: number
  ord: number | null
  deleted: boolean
  data: unknown
  at: number | null
  unit?: string | null
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canonical((v as Doc)[k])])
        )
      : v
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
const unitOf = (S: Doc) => (typeof S.unit === 'string' ? S.unit : null)
const keyOf = (kind: string, id: string) => kind + ':' + id

const toRecord = (r: Stored): SyncedRecord => ({
  kind: r.kind,
  id: r.id,
  version: r.version,
  seq: r.seq,
  ord: r.ord,
  deleted: r.deleted,
  data: clone(r.data),
  ...(r.unit ? { unit: r.unit } : {})
})

/** sync.ts notMoved. */
function notMoved(ids: string[], was: string[]): (id: string) => boolean {
  const before = new Map(was.map((id, i) => [id, i]))
  const now = new Map(ids.map((id, i) => [id, i]))
  // The item before it is the one that was before it, or it is still the first; and the same for the one after it.
  const beside = (i: number, j: number, step: 1 | -1) => {
    const next = ids[i + step]
    return next === undefined ? was[j + step] === undefined : before.get(next) === j + step
  }
  return id => {
    const [i, j] = [now.get(id), before.get(id)]
    return i !== undefined && j !== undefined && (beside(i, j, -1) || beside(i, j, 1))
  }
}

/** All a server holds: a backup, for `putBack`. `starts: []` in it makes it one from before the server noted those. */
export interface Backup {
  recs: Stored[]
  answers: [string, ChangeResult][]
  seq: number
  starts: { id: string; cursor: number }[]
}

export function pretendServer({ now = Date.now }: { now?: () => number } = {}) {
  let seq = 0
  const recs = new Map<string, Stored>()
  const answers = new Map<string, ChangeResult>()
  let starts: Backup['starts'] = []
  let started = 0 // not put back with the rest: the id of a start never comes again

  const profileUnit = (): string | null => {
    const r = recs.get('setting:unit')
    return r && !r.deleted ? ((r.data as string | null) ?? null) : null
  }
  const relabel = (unit: string | null) => {
    for (const r of recs.values()) r.unit = unit
  }

  /** One record written: the next version, the next place in the sequence. */
  function write(c: Omit<Change, 'opId' | 'baseVersion'>, cur: Stored | null): { version: number; seq: number } {
    const version = (cur?.version || 0) + 1
    const deleted = !!c.deleted
    const { data = null, unit = null } = (deleted ? cur : c) ?? {}
    recs.set(keyOf(c.kind, c.id), {
      kind: c.kind,
      id: c.id,
      version,
      seq: ++seq,
      ord: c.ord !== undefined ? c.ord : (cur?.ord ?? null),
      deleted,
      data: clone(data),
      at: Math.max(c.at, cur?.at ?? c.at),
      unit
    })
    return { version, seq }
  }

  function applyOne(raw: Partial<Change>): ChangeResult {
    const error = invalidChange(raw)
    if (error) return { opId: typeof raw?.opId === 'string' ? raw.opId : '', status: 'invalid', error }
    const c = { ...(raw as Change), at: Math.min((raw as Change).at, now()) }
    if (!c.deleted) c.data = inNewForm(c.kind, c.data)
    const first = answers.get(c.opId)
    if (first) return clone(first)
    const unit = profileUnit()
    if (c.unit && unit && c.unit !== unit) return { opId: c.opId, status: 'invalid', error: OTHER_UNIT }
    const cur = recs.get(keyOf(c.kind, c.id)) ?? null
    const answer = decide(c, cur, unit)
    answers.set(c.opId, clone(answer))
    return answer
  }

  function decide(c: Change, cur: Stored | null, unit: string | null): ChangeResult {
    const { opId } = c
    // The one rule: made on the version that is there, or the later edit.
    if (cur && cur.version !== c.baseVersion && c.at < (cur.at ?? -Infinity))
      return { opId, status: 'kept', record: toRecord(cur) }
    if (c.deleted && (!cur || cur.deleted)) {
      if (cur && c.at > (cur.at ?? -Infinity)) cur.at = c.at
      return { opId, status: 'ok', version: cur?.version ?? 0, seq: cur?.seq ?? 0 }
    }
    const how = c.kind === 'setting' && c.id === 'unitSet' && !c.deleted
    if (how && cur && !cur.deleted && cur.unit === unit && (cur.data as { convert?: boolean } | null)?.convert)
      c.data = { ...(c.data as object), convert: true }
    const written = write({ ...c, unit: c.unit ?? unit }, cur)
    if (how && (c.data as { convert?: boolean } | null)?.convert === false) relabel(unit)
    return { opId, status: 'ok', ...written }
  }

  /** `switchUnit`: kg or lb for all of it. What a number becomes is the one thing not written a second time. */
  function switchUnit(to: Unit, convert: boolean): UnitSwitch {
    const is = asUnit(profileUnit())
    if (is !== to) {
      const [at, unit] = [now(), convert ? to : is]
      const live = [...recs.values()].filter(r => !r.deleted).sort((a, b) => a.seq - b.seq)
      const set = recs.get('setting:unitSet') ?? null
      const last = Number((set?.data as { at?: number } | null)?.at) || 0
      write({ kind: 'setting', id: 'unit', at, data: to, unit: to }, recs.get('setting:unit') ?? null)
      write({ kind: 'setting', id: 'unitSet', at, data: { at: Math.max(at, last + 1), convert }, unit: to }, set)
      for (const [r, data] of dataIn(live, unit, is))
        if (!same(r.data, data)) write({ kind: r.kind, id: r.id, at: 0, data, unit, deleted: data === undefined }, r)
      if (!convert) relabel(to)
    }
    return unitSwitch()
  }
  function unitSwitch(): UnitSwitch {
    const [unit, set] = ['unit', 'unitSet'].map(id => recs.get('setting:' + id)).map(r => (r?.deleted ? undefined : r))
    return {
      unit: asUnit(unit?.data),
      convert: !!(set?.data as { convert?: boolean } | null | undefined)?.convert,
      seq: unit?.seq ?? 0
    }
  }

  /** `noteStart`: the server starts, with all it has. */
  function noteStart(): void {
    starts.push({ id: String(++started).padStart(6, '0'), cursor: Math.max(0, ...[...recs.values()].map(r => r.seq)) })
  }

  function restore(b: Backup): void {
    const from = clone(b)
    recs.clear()
    answers.clear()
    for (const r of from.recs) recs.set(keyOf(r.kind, r.id), r)
    for (const [opId, a] of from.answers) answers.set(opId, a)
    seq = from.seq
    starts = from.starts
  }

  noteStart()

  return {
    recs,
    /** One record written as it is said to be, over what is there: for a test that sets the scene. */
    write,
    /** Every record in this unit, its numbers as they are. */
    relabel,
    /** `applyChanges`: a device's changes, one after the other. */
    applyChanges: (changes: Partial<Change>[]): ChangeResult[] => changes.map(applyOne),

    switchUnit,
    unitSwitch,

    /** `changesSince`: what was written after a cursor, a page at a time. */
    changesSince(since: number, limit = 1000): { records: SyncedRecord[]; cursor: number; more: boolean } {
      const all = [...recs.values()].filter(r => r.seq > since).sort((a, b) => a.seq - b.seq)
      const records = all.slice(0, limit).map(toRecord)
      return { records, cursor: records.at(-1)?.seq ?? since, more: all.length > limit }
    },

    /** `writeProfile`: a whole document in place of what is there. */
    writeProfile(S: Doc, at = now()): number {
      const want = new Map(recordsOf(S).map(r => [keyOf(r.kind, r.id), r]))
      let n = 0
      for (const kind of KINDS) {
        for (const [key, cur] of Array.from(recs)) {
          if (cur.kind !== kind || cur.deleted || want.has(key)) continue
          write({ kind, id: cur.id, at, deleted: true }, cur)
          n++
        }
        for (const [key, r] of want) {
          const cur = recs.get(key) ?? null
          if (r.kind !== kind || (cur && !cur.deleted && same(cur.data, r.data ?? null) && cur.ord === r.ord)) continue
          write({ kind, id: r.id, at, ord: r.ord, data: r.data, unit: unitOf(S) }, cur)
          n++
        }
      }
      relabel(unitOf(S))
      return n
    },

    /** `writeDiff`: what a writer of the document (an assistant, through an API token) changed in it. */
    writeDiff(before: Doc, after: Doc, at = now()): number {
      const old = new Map(recordsOf(before).map(r => [keyOf(r.kind, r.id), r]))
      const next = recordsOf(after)
      const keys = new Set(next.map(r => keyOf(r.kind, r.id)))
      const places = new Map<string, Map<string, number>>()
      for (const [kind, field] of Object.entries(LIST_KINDS)) {
        const list = Array.isArray(after[field]) ? (after[field] as unknown[]) : []
        if (!list.length) continue
        const ids = listIds(list)
        const stay = notMoved(ids, Array.isArray(before[field]) ? listIds(before[field] as unknown[]) : [])
        const placeOf = (id: string) => {
          const r = recs.get(keyOf(kind, id))
          return r && !r.deleted ? r.ord : undefined
        }
        places.set(
          kind,
          placeList(ids, id => (stay(id) ? placeOf(id) : undefined))
        )
      }
      const unit = unitOf(after)
      let n = 0
      for (const r of next) if (writeChanged(r, old.get(keyOf(r.kind, r.id)), places.get(r.kind)?.get(r.id))) n++
      for (const [key, r] of old) {
        const cur = recs.get(key)
        if (keys.has(key) || !cur || cur.deleted) continue
        write({ kind: r.kind, id: r.id, at, deleted: true }, cur)
        n++
      }
      if (unit !== unitOf(before)) relabel(unit)
      return n

      function writeChanged(r: ProfileRecord, prev: ProfileRecord | undefined, place: number | undefined): boolean {
        const left = prev && same(prev.data, r.data)
        if (left && place === undefined) return false
        const cur = recs.get(keyOf(r.kind, r.id)) ?? null
        const ord = place ?? (r.kind in LIST_KINDS ? (cur?.ord ?? r.ord) : null)
        const live = cur && !cur.deleted ? cur : null
        const is = left && live ? { data: live.data, unit: live.unit ?? null } : { data: r.data, unit }
        const inUnit = !live?.unit || !is.unit || live.unit === is.unit
        if (live && inUnit && same(live.data, is.data) && live.ord === ord) return false
        write({ kind: r.kind, id: r.id, at, ord, ...is }, cur)
        return true
      }
    },

    /** `currentCursor`. */
    cursor: () => seq,
    /** `loadProfile`: the document as the records make it now. */
    profile: (): Doc => profileIn([...recs.values()].filter(r => !r.deleted).map(r => ({ ...r, data: clone(r.data) }))),

    noteStart,
    /** `serverStart`: its last start, and whether it was put back since what a device heard. */
    serverStart(heard?: Heard): { start: string | null; putBackTo: number | null } {
      const start = starts.at(-1)?.id ?? null
      if (!heard) return { start, putBackTo: null }
      const later = starts.filter(s => s.id > heard.start).map(s => s.cursor)
      const began = later.length ? Math.min(...later) : null
      const lost = !starts.some(s => s.id === heard.start) || (began !== null && began < heard.read)
      return { start, putBackTo: lost ? (began ?? 0) : null }
    },

    /** All it holds now, and that put in place of what it holds, as if nothing had been written since. */
    snapshot: (): Backup => clone({ recs: [...recs.values()], answers: [...answers], seq, starts }),
    restore,
    /** The database put back from a backup, and the server started on it. */
    putBack(b: Backup): void {
      restore(b)
      noteStart()
    }
  }
}
