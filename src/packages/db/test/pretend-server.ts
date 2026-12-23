/* The server's records in memory, for tests of the app that need no Postgres: what sync.ts answers to the one sync call,
   a push, a pull and an assistant's write, without the tables. The rules are written here a second time, so
   pretend-server.test.ts gives this one and the real one the same random changes and compares every answer. A rule
   that changes in sync.ts changes here in the same pull request. */
import { SYNCED, type ListOf } from '@forklift/core/synced'
import { OTHER_UNIT, hasPlace, inNewForm, listIds, namesIn, placeList, placedLists } from '../records.ts'
import type { Kind, ProfileRecord } from '../records.ts'
import { AHEAD, KINDS, invalidChange, invalidEdit, nameOf, recordsOf, withDayEdits } from '../sync.ts'
import type {
  Change,
  ChangeResult,
  Exchange,
  Exchanged,
  Heard,
  RecordEdit,
  SyncedRecord,
  TimedRecord,
  UnitSwitch
} from '../sync.ts'
import { fixedMeasurements, fixedWeighIns, goneDays } from '../weigh-in-ids.ts'
import { asUnit, dataIn, profileIn } from '../units.ts'
import type { Unit } from '../units.ts'

type Doc = Record<string, unknown>

/** A record as it is stored: `at` is the time of its last edit (null: from the import), as `edited_at` is, and `movedAt`
    when it was last given another place. */
export interface Stored {
  kind: Kind
  id: string
  version: number
  seq: number
  ord: number | null
  deleted: boolean
  data: unknown
  at: number | null
  movedAt?: number | null
  unit?: string | null
}
type Contents = Pick<Change, 'kind' | 'id' | 'ord' | 'data' | 'deleted' | 'unit'>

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

  /** The records that were told converted to `unit`, and are told as they stand from now on. */
  function tellAgain(unit: Unit) {
    const live = [...recs.values()].filter(r => !r.deleted).sort((a, b) => a.seq - b.seq)
    for (const [r, data] of dataIn(live, unit, unit)) if (!same(r.data, data)) r.seq = ++seq
  }

  /** One record written: the next version, the next place in the sequence. */
  function put(c: Contents, cur: Stored | null, at: number | null, movedAt: number | null): Stored {
    const deleted = !!c.deleted
    const { data = null, unit = null } = (deleted ? cur : c) ?? {}
    const r: Stored = {
      kind: c.kind,
      id: c.id,
      version: (cur?.version || 0) + 1,
      seq: ++seq,
      ord: c.ord !== undefined ? c.ord : (cur?.ord ?? null),
      deleted,
      data: clone(data),
      at,
      movedAt,
      unit
    }
    recs.set(keyOf(c.kind, c.id), r)
    return r
  }
  /** The time of an edit made on top of the one at `was`. */
  const onTop = (at: number, was: number | null | undefined) => Math.max(at, (was ?? 0) + 1)
  const holds = (r: Stored, c: Contents) =>
    c.deleted ? r.deleted : !r.deleted && same(r.data, c.data ?? null) && (!r.unit || !c.unit || r.unit === c.unit)

  /** The one rule: the later edit, and apart from it the later place. */
  function weigh(c: Contents & { at: number; movedAt: number | null }, cur: Stored | null) {
    const [at, movedAt] = [cur?.at ?? 0, cur?.movedAt ?? 0]
    const edited = !cur || c.at > at
    const moved = c.ord !== undefined && (!cur || (c.movedAt ?? 0) > movedAt)
    let lost = false
    if (cur && !edited) lost = c.at < at || !holds(cur, c)
    if (cur && !moved && c.ord !== undefined) lost ||= (c.movedAt ?? 0) < movedAt || c.ord !== cur.ord
    if (cur && !edited && !moved) return { rec: cur, written: false, lost }
    if (cur?.deleted && c.deleted && !moved) {
      cur.at = c.at
      cur.seq = ++seq
      return { rec: cur, written: true, lost }
    }
    const { data, deleted, unit } = edited || !cur ? c : cur
    const is = { kind: c.kind, id: c.id, data, deleted, unit, ...(moved ? { ord: c.ord } : {}) }
    const rec = put(is, cur, edited ? c.at : (cur?.at ?? null), moved ? c.movedAt : (cur?.movedAt ?? null))
    return { rec, written: true, lost }
  }

  /** For a test that sets the scene: one record written as it is said to be, over what is there. */
  function write(c: Omit<Change, 'opId' | 'baseVersion'>, cur: Stored | null): { version: number; seq: number } {
    const moved = c.ord !== undefined && c.ord !== cur?.ord
    const at = Math.max(c.at, cur?.at ?? c.at)
    return put(c, cur, at, moved ? Math.max(c.at, cur?.movedAt ?? c.at) : (cur?.movedAt ?? null))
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
    const answer = decide({ ...c, unit: c.unit ?? unit }, cur, unit)
    answers.set(c.opId, clone(answer))
    return answer
  }

  function decide(c: Change, cur: Stored | null, unit: string | null): ChangeResult {
    const { opId } = c
    const how = c.kind === 'setting' && c.id === 'unitSet' && !c.deleted
    if (how && cur && !cur.deleted && cur.unit === unit && (cur.data as { convert?: boolean } | null)?.convert)
      c.data = { ...(c.data as object), convert: true }
    const { rec, written, lost } = change(c, cur)
    if (written && how && (c.data as { convert?: boolean } | null)?.convert === false) {
      tellAgain(asUnit(unit))
      relabel(unit)
    }
    if (written && c.kind === 'setting' && c.id === 'unit' && asUnit(profileUnit()) !== asUnit(unit))
      tellAgain(asUnit(unit))
    if (lost || !written) return { opId, status: 'kept', record: toRecord(rec) }
    return { opId, status: 'ok', version: rec.version, seq: rec.seq }
  }
  /** A change with a version: made on the one that is there it is later than that, and one at 0 is no edit. */
  function change(c: Change, cur: Stored | null) {
    if (!cur) return weigh({ ...c, movedAt: c.ord === undefined ? null : c.at }, null)
    const onIt = c.baseVersion === cur.version
    if (onIt && c.at === 0 && !(c.deleted && cur.deleted))
      return { rec: put(c, cur, cur.at, cur.movedAt ?? null), written: true, lost: false }
    const moved = c.ord !== undefined && c.ord !== cur.ord
    const only = moved && holds(cur, c) // given another place, and nothing else
    const when = (was: number | null | undefined) => (onIt ? onTop(c.at, was) : c.at)
    const at = only ? (cur.at ?? 0) : when(cur.at)
    return weigh({ ...c, at, movedAt: moved ? when(cur.movedAt) : (cur.movedAt ?? null) }, cur)
  }

  /** `exchange`: the whole sync in one call. */
  function exchange({ unit, since, limit = 1000, edits, heard }: Exchange): Exchanged {
    const { start, putBackTo } = serverStart(heard)
    const putBack = putBackTo !== null
    const refused: Exchanged['refused'] = []
    const sent = new Map<string, { rec: Stored; lost: boolean }>()
    let written = 0
    for (const e of asUnit(profileUnit() ?? (recs.size ? 'kg' : unit)) === unit ? edits : []) {
      const done = take(e, unit)
      if (typeof done === 'string') refused.push({ ...nameOf(e), error: done })
      else {
        if (done.written) written++
        sent.set(keyOf(done.rec.kind, done.rec.id), done)
      }
    }
    const from = putBack ? 0 : since
    const all = [...recs.values()].filter(r => r.seq > from).sort((a, b) => a.seq - b.seq)
    const page = all.slice(0, limit)
    const [mine, cursor] = [[...sent.values()], page.at(-1)?.seq ?? from]
    const told = [...page.filter(r => !mine.some(s => s.rec === r)), ...mine.filter(s => s.lost).map(s => s.rec)]
    return clone({
      records: timed(told),
      cursor,
      more: all.length > limit,
      written,
      refused,
      unit: recs.size ? unitSwitch() : null,
      start,
      read: Math.max(
        all.length > limit ? lastSeq() : 0,
        putBack ? 0 : (heard?.read ?? 0),
        cursor,
        recs.size ? unitSwitch().seq : 0,
        ...mine.map(s => s.rec.seq)
      ),
      putBackTo
    })
  }
  function take(e: Partial<RecordEdit>, unit: Unit) {
    const error = invalidEdit(e)
    if (error) return error
    const { kind, id, at, deleted, ord, movedAt } = e as RecordEdit
    const cur = recs.get(keyOf(kind, id)) ?? null
    if (Math.max(at, movedAt ?? 0) > Math.max(now(), cur?.at ?? 0, cur?.movedAt ?? 0) + 10_000) return AHEAD
    if (profileUnit() === null) {
      const last = recs.get('setting:unit') ?? null
      const when = onTop(recs.size ? 0 : now(), last?.at)
      put({ kind: 'setting', id: 'unit', data: unit, unit }, last, when, last?.movedAt ?? null)
    }
    const data = deleted ? undefined : inNewForm(kind, e.data)
    return weigh({ kind, id, at, data, deleted, unit, ord: ord ?? undefined, movedAt: movedAt ?? null }, cur)
  }
  /** Records as `exchange` tells them, in the profile's unit. */
  function timed(rs: Stored[]): TimedRecord[] {
    const unit = asUnit(profileUnit())
    const live = [...recs.values()].filter(r => !r.deleted)
    const turned = dataIn(live, unit, unit)
    return rs.map(r => {
      const data = turned.has(r) ? turned.get(r) : r.data
      const deleted = r.deleted || data === undefined
      const { kind, id, at, ord, movedAt = null } = r
      return { kind, id, at: at ?? 0, deleted, data: deleted ? null : data, ord, movedAt }
    })
  }

  /** `switchUnit`: kg or lb for all of it. What a number becomes is the one thing not written a second time. */
  function switchUnit(to: Unit, convert: boolean, madeAt?: number): UnitSwitch {
    const is = asUnit(profileUnit())
    if (madeAt === undefined ? is !== to : madeAt > unitSwitch().at) {
      const [at, unit] = [Math.min(madeAt ?? now(), now()), convert ? to : is]
      const live = [...recs.values()].filter(r => !r.deleted).sort((a, b) => a.seq - b.seq)
      const set = recs.get('setting:unitSet') ?? null
      const last = Number((set?.data as { at?: number } | null)?.at) || 0
      const says = (id: string, data: unknown, cur: Stored | null) =>
        put({ kind: 'setting', id, data, unit: to }, cur, onTop(at, cur?.at), cur?.movedAt ?? null)
      says('unit', to, recs.get('setting:unit') ?? null)
      says('unitSet', { at: Math.max(at, last + 1), convert }, set)
      const told = convert && is !== to ? dataIn(live, is, is) : []
      for (const [r, data] of dataIn(live, unit, is))
        if (!same(r.data, data))
          put({ kind: r.kind, id: r.id, data, unit, deleted: data === undefined }, r, r.at, r.movedAt ?? null)
        else r.unit = unit
      if (!convert) relabel(to)
      for (const [r, data] of told) if (!same(r.data, data)) r.seq = ++seq
    }
    return unitSwitch()
  }
  function unitSwitch(): UnitSwitch {
    const [unit, set] = ['unit', 'unitSet'].map(id => recs.get('setting:' + id)).map(r => (r?.deleted ? undefined : r))
    return {
      unit: asUnit(unit?.data),
      convert: !set || !!(set.data as { convert?: boolean } | null)?.convert,
      seq: unit?.seq ?? 0,
      at: unit?.at ?? 0
    }
  }

  /** `serverStart`: its last start, and whether it was put back since what a device heard. */
  function serverStart(heard?: Heard): { start: string | null; putBackTo: number | null } {
    const start = starts.at(-1)?.id ?? null
    if (!heard) return { start, putBackTo: null }
    const later = starts.filter(s => s.id > heard.start).map(s => s.cursor)
    const began = later.length ? Math.min(...later) : null
    const lost = !starts.some(s => s.id === heard.start) || (began !== null && began < heard.read)
    return { start, putBackTo: lost ? (began ?? 0) : null }
  }

  const lastSeq = () => Math.max(0, ...[...recs.values()].map(r => r.seq))
  /** `noteStart`: the server starts, with all it has. */
  function noteStart(): void {
    starts.push({ id: String(++started).padStart(6, '0'), cursor: lastSeq() })
  }

  /** weigh-in-ids.ts, on what a version up to v0.71 left. */
  function fixWeighInIds(): void {
    const rowsOf = (kind: Kind) =>
      [...recs.values()]
        .filter(r => r.kind === kind)
        .sort((x, y) => x.seq - y.seq)
        .map(r => ({
          id: r.id,
          data: r.data,
          unit: r.unit ?? null,
          edited_at: r.at,
          deleted_at: r.deleted ? new Date(0) : null
        }))
    const named = (r: { id: string; data: unknown; deleted_at: Date | null }) =>
      !!r.deleted_at || (r.data as { id?: unknown } | null)?.id === r.id
    const [weighIns, measurements] = [rowsOf('weigh_in'), rowsOf('measurement')]
    if ([...weighIns, ...measurements].every(named)) return
    noteStart()
    const live = measurements.filter(r => !r.deleted_at)
    const mode = recs.get('setting:bwDaily')
    const next = [
      ...fixedWeighIns(weighIns, typeof mode?.data === 'string' ? mode.data : 'first').map(r => ({
        ...r,
        kind: 'weigh_in' as const
      })),
      ...fixedMeasurements(live).map(r => ({ ...r, kind: 'measurement' as const }))
    ]
    for (const r of weighIns) recs.delete(keyOf('weigh_in', r.id))
    for (const { d, at } of goneDays(weighIns)) {
      const id = 'weighInsGone:' + d
      const isNew = { kind: 'map_entry' as const, id, data: { _ts: at }, unit: null, at: 0, version: 1, seq: ++seq }
      if (!recs.has(keyOf('map_entry', id))) recs.set(keyOf('map_entry', id), { ...isNew, ord: null, deleted: false })
    }
    for (const r of live) recs.delete(keyOf('measurement', r.id))
    for (const { kind, id, data, unit, editedAt: at, deletedAt } of next)
      recs.set(keyOf(kind, id), {
        kind,
        id,
        data,
        unit,
        at,
        version: 1,
        seq: ++seq,
        ord: null,
        movedAt: null,
        deleted: deletedAt !== null
      })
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
    write,
    /** Every record in this unit, its numbers as they are. */
    relabel,
    /** `applyChanges`: a device's changes, one after the other. */
    applyChanges: (changes: Partial<Change>[]): ChangeResult[] => changes.map(applyOne),
    exchange,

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
          put({ kind, id: cur.id, deleted: true }, cur, onTop(at, cur.at), cur.movedAt ?? null)
          n++
        }
        for (const [key, r] of want) {
          const cur = recs.get(key) ?? null
          if (r.kind !== kind || (cur && !cur.deleted && same(cur.data, r.data ?? null) && cur.ord === r.ord)) continue
          const is = { kind, id: r.id, ord: r.ord, data: r.data, unit: unitOf(S) }
          const moved = r.ord !== null && r.ord !== cur?.ord
          const last = cur?.movedAt ?? null
          put(is, cur, cur && holds(cur, is) ? cur.at : onTop(at, cur?.at), moved ? onTop(at, last) : last)
          n++
        }
      }
      relabel(unitOf(S))
      return n
    },

    /** `writeDiff`: what a writer of the document (an assistant, through an API token) changed in it. */
    writeDiff(before: Doc, after: Doc, at = now()): number {
      const old = new Map(recordsOf(before).map(r => [keyOf(r.kind, r.id), r]))
      const next = recordsOf(withDayEdits(before, after, at))
      const keys = new Set(next.map(r => keyOf(r.kind, r.id)))
      const places = new Map<string, number>()
      for (const field of placedLists()) {
        const list = Array.isArray(after[field]) ? (after[field] as unknown[]) : []
        if (!list.length) continue
        const { kind } = namesIn(field, SYNCED[field] as ListOf)
        const ids = listIds(field, list)
        const stay = notMoved(ids, Array.isArray(before[field]) ? listIds(field, before[field] as unknown[]) : [])
        const placeOf = (id: string) => {
          const r = recs.get(keyOf(kind, id))
          return r && !r.deleted ? r.ord : undefined
        }
        for (const [id, ord] of placeList(ids, id => (stay(id) ? placeOf(id) : undefined)))
          places.set(keyOf(kind, id), ord)
      }
      const unit = unitOf(after)
      let n = 0
      for (const r of next) if (writeChanged(r, old.get(keyOf(r.kind, r.id)), places.get(keyOf(r.kind, r.id)))) n++
      for (const [key, r] of old) {
        const cur = recs.get(key)
        if (keys.has(key) || !cur || cur.deleted) continue
        put({ kind: r.kind, id: r.id, deleted: true }, cur, onTop(at, cur.at), cur.movedAt ?? null)
        n++
      }
      if (unit !== unitOf(before)) relabel(unit)
      return n

      function writeChanged(r: ProfileRecord, prev: ProfileRecord | undefined, place: number | undefined): boolean {
        const left = prev && same(prev.data, r.data)
        if (left && place === undefined) return false
        const cur = recs.get(keyOf(r.kind, r.id)) ?? null
        if (left && cur?.deleted) return false
        const ord = place ?? (hasPlace(r) ? (cur?.ord ?? r.ord) : null)
        const live = cur && !cur.deleted ? cur : null
        const is = left && live ? { data: live.data, unit: live.unit ?? null } : { data: r.data, unit }
        const c = { kind: r.kind, id: r.id, ord, ...is }
        const edited = !live || !holds(live, c)
        if (!edited && live.ord === ord) return false
        const moved = place !== undefined && place !== live?.ord
        const last = cur?.movedAt ?? null
        put(c, cur, edited ? onTop(at, cur?.at) : (cur?.at ?? null), moved ? onTop(at, last) : last)
        return true
      }
    },

    /** `currentCursor`. */
    cursor: () => seq,
    /** `loadProfile`: the document as the records make it now. */
    profile: (): Doc => profileIn([...recs.values()].filter(r => !r.deleted).map(r => ({ ...r, data: clone(r.data) }))),

    noteStart,
    serverStart,

    /** All it holds now, and that put in place of what it holds, as if nothing had been written since. */
    snapshot: (): Backup => clone({ recs: [...recs.values()], answers: [...answers], seq, starts }),
    restore,
    /** The database put back from a backup, and the server started on it. */
    putBack(b: Backup): void {
      restore(b)
      fixWeighInIds()
      noteStart()
    },
    /** All it holds from a version before weigh-ins had an id of their own, and this version started on it. */
    update(b: Backup): void {
      restore(b)
      fixWeighInIds()
      noteStart()
    }
  }
}
