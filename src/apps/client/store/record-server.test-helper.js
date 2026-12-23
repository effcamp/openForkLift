/* A fake ForkLift server for the store's tests: it keeps the owner's records by the rules of src/packages/db
   (its pretend-server.ts, which is compared with the real one there) and answers sync.exchange, which
   test-utils/trpc.ts hands it as POST /api/gym/exchange, and sync.switchUnit (POST /api/gym/unit). Another device's write is `server.write(S)`: the
   profile as that device has it, written as the records that differ. `server.doc()` is the profile as the
   records make it now. `server.restart()` starts it anew, and `server.putBack(server.backup())` puts it back to an
   earlier backup, which is a start as well. Routes the store does not sync through can be added with `server.route`,
   and `fallback(path, opts)` answers any other request (it throws otherwise). */
import { pretendServer } from '@forklift/db/pretend-server'
import { splitProfile } from '../lib/profile-records.ts'
import { isUnit } from '../lib/edit-list.ts'
import { dayBefore, withoutId } from './profile/fixed-ids.ts'
import { hashOf } from '../lib/set-aside.ts'
import { putSave } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const key = (kind, id) => kind + ':' + id
const pageOrigin = () => { try { return location.origin && location.origin !== 'null' ? location.origin : '' } catch { return '' } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** A record as those versions had it: a weigh-in was its day, which had one weight, named by it and the time of its last edit. */
function asBefore(k, r) {
  if (r.kind === 'measurement') return [k, withoutId(r.data), 0]
  if (r.kind !== 'weigh_in') return [k, r.data, r.ord]
  const { d, t } = r.data
  return [key('weigh_in', d + (t == null ? '' : '|' + t)), dayBefore({ d, w: r.data.w, ...(t == null ? {} : { t }), ins: [r.data] }), 0]
}

/** `now`: the server's own clock, where the test gives the device another. */
export function recordServer(api, initial = null, { fallback, now = () => Date.now() } = {}) {
  const rules = pretendServer({ now })
  const { recs } = rules   // key -> { kind, id, version, seq, ord, deleted, data, at, unit }
  const posts = []
  const calls = []
  const routes = []
  let sentBy = 0
  // What a device last heard of the server, when it says so (services/api/server.ts heardIn).
  const heardIn = ({ start, read }) => (start != null && read != null ? { start, read: Number(read) } : undefined)

  const server = {
    recs,
    /** The edits of each call that had some. */
    posts,
    /** Every call, as it was asked. */
    calls,
    /** The profile as the records make it now. */
    doc: rules.profile,
    /** Another device writes its profile: each record that differs, at `at`. */
    write(S, at = Date.now()) {
      const mine = splitProfile(S)
      const seen = new Set()
      for (const r of mine) {
        const k = key(r.kind, r.id)
        seen.add(k)
        const cur = recs.get(k)
        if (cur && !cur.deleted && same(cur.data, r.data) && cur.ord === r.ord) continue
        rules.write({ ...r, at, unit: S.unit }, cur ?? null)
      }
      for (const [k, cur] of Array.from(recs)) if (!cur.deleted && !seen.has(k)) rules.write({ kind: cur.kind, id: cur.id, deleted: true, at }, cur)
      if (S.unitSet?.convert === false) rules.relabel(S.unit)
    },
    cursor: rules.cursor,
    /** Another device has the server switch the unit (sync.switchUnit). */
    switchUnit: rules.switchUnit,
    /** The edits devices sent, flattened. */
    sent: () => posts.flat(),
    route(match, answer) { routes.push({ match, answer }) },
    /** Saves what a device that last synced now would have, its copy and what the sync knows of it, for an
        account (`owner`) on a server (`base`: the page's own origin, as a browser's store has it). */
    markInStep(owner, base = pageOrigin()) {
      putSave({ owner, S: rules.profile(), sync: server.inStep(owner, base) })
    },
    /** What the sync of a device says that has it all: `sync` of its save. */
    inStep(owner, base = pageOrigin()) {
      const cursor = rules.cursor()
      const { seq: _, ...unit } = rules.unitSwitch()
      const confirmed = Object.fromEntries([...recs].filter(([k]) => !isUnit(k)).map(([k, { at, ord, movedAt, deleted }]) =>
        [k, { at: at ?? 0, ...(ord == null ? {} : { ord, movedAt: movedAt ?? null }), ...(deleted ? { deleted } : {}) }]))
      return { owner, server: base, cursor, start: rules.serverStart().start, read: cursor, unit, confirmed, pending: {} }
    },
    /** The same as the versions up to v0.69 had it: per record its version and a hash. */
    inStepBefore(owner, base = pageOrigin()) {
      const cursor = rules.cursor()
      const known = Object.fromEntries([...recs].filter(([, r]) => !r.deleted).map(([k, r]) => {
        const [name, data, o] = asBefore(k, r)
        return [name, { v: r.version, h: hashOf(data), o }]
      }))
      return { owner, server: base, cursor, known, inflight: null, edits: {}, heard: { start: rules.serverStart().start, read: cursor, at: Date.now() } }
    },
    /** The server starts again, with all it has. */
    restart: () => rules.noteStart(),
    /** All it holds now, for putBack. */
    backup: rules.snapshot,
    /** The server put back to a backup and started. `starts: []` in it: one from before the server noted its starts. */
    putBack: b => rules.putBack(b),
    /** Makes the next requests fail: (err) => throw err, or null to stop. */
    failing: null,
    /** How many records one answer holds. */
    page: Infinity,
  }
  // A device's changes, answered as sync.push does: an app of before the one call.
  const apply = changes => rules.applyChanges(changes)
  /** Another device sends what its copy `S` holds differently from the server's records as it
      last saw them (`seen`, from `server.seen()`), each change made at `at`. */
  server.sendFrom = (seen, S, at) => {
    const by = 'b' + ++sentBy + ':'
    const known = {}
    for (const r of seen) known[key(r.kind, r.id)] = r
    const changes = []
    const mine = splitProfile(S)
    const have = new Set()
    for (const r of mine) {
      const k = key(r.kind, r.id)
      have.add(k)
      const was = known[k]
      if (was && !was.deleted && same(was.data, r.data)) continue
      changes.push({ opId: by + k, kind: r.kind, id: r.id, baseVersion: was?.version || 0, at, ord: r.ord, data: clone(r.data) })
    }
    for (const [k, was] of Object.entries(known)) if (!was.deleted && !have.has(k)) changes.push({ opId: by + k, kind: was.kind, id: was.id, baseVersion: was.version, at, deleted: true })
    return apply(changes)
  }
  /** The records as they stand now, for `sendFrom`. */
  server.seen = () => [...recs.values()].map(r => clone(r))
  if (initial) server.write(initial, 0)

  /** sync.switchUnit. */
  const switchUnit = ({ unit, convert, at, ...asked }) => {
    const was = rules.serverStart(heardIn(asked))
    return { ...(was.putBackTo !== null ? rules.unitSwitch() : rules.switchUnit(unit, convert, at)), ...was }
  }

  api.mockImplementation(async (path, opts) => {
    if (server.failing) throw server.failing
    for (const r of routes) if (typeof r.match === 'string' ? path === r.match : r.match(path, opts)) return r.answer(path, opts)
    if (path === '/api/gym/exchange') {
      const { unit, since, edits, ...asked } = JSON.parse(opts.body)
      calls.push({ unit, since, edits, ...asked })
      if (edits.length) posts.push(edits)
      return rules.exchange({ unit, since, edits, limit: server.page, heard: heardIn(asked) })
    }
    if (path === '/api/gym/unit') return switchUnit(JSON.parse(opts.body))
    if (fallback) return fallback(path, opts)
    throw new Error('unexpected ' + (opts?.method || 'GET') + ' ' + path)
  })
  return server
}
