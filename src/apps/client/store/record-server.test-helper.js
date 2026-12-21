/* A fake ForkLift server for the store's tests: it keeps the owner's records the way src/packages/db
   does (a version per record, a sequence number per write, the later edit winning a conflict) and
   answers sync.pull and sync.push, which test-utils/trpc.ts hands it as GET and POST /api/gym/sync. Another device's write is `server.write(S)`: the profile as
   that device has it, written as the records that differ. `server.doc()` is the profile as the
   records make it now. Routes the store does not sync through can be added with `server.route`,
   and `fallback(path, opts)` answers any other request (it throws otherwise). */
import { OTHER_UNIT, joinProfile, splitProfile } from '../lib/profile-records.ts'
import { fromRecords } from '../lib/record-sync.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const key = (kind, id) => kind + ':' + id
const pageOrigin = () => { try { return location.origin && location.origin !== 'null' ? location.origin : '' } catch { return '' } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Whether a change is kept over the record it names: made on top of it, new, or made later.
const wins = (c, cur) => (cur?.version || 0) === c.baseVersion || !cur || c.at >= (cur.at ?? -Infinity)
// The record a kept change writes over `cur`.
const written = (c, cur, version) => ({
  kind: c.kind, id: c.id, version,
  ord: c.ord !== undefined ? c.ord : (cur?.ord ?? null),
  deleted: !!c.deleted,
  data: c.deleted ? (cur?.data ?? null) : clone(c.data ?? null),
  at: Math.max(c.at, cur?.at ?? 0),
  unit: c.deleted ? cur?.unit : c.unit,
})

export function recordServer(api, initial = null, { fallback } = {}) {
  let seq = 0
  const recs = new Map()   // key -> { kind, id, version, seq, ord, deleted, data, at }
  const answers = new Map() // opId -> the answer it got: a change sent again gets the same one
  const posts = []
  const pulls = []
  const routes = []
  const put = (r) => { recs.set(key(r.kind, r.id), { ...r, seq: ++seq }) }
  const profileUnit = () => { const r = recs.get('setting:unit'); return r && !r.deleted ? r.data : undefined }
  // "Keep the numbers, change the label": everything is in the new unit as it stands.
  const relabel = (unit) => { for (const r of recs.values()) r.unit = unit }
  const live = () => [...recs.values()].filter(r => !r.deleted)

  const server = {
    recs, posts, pulls,
    /** The profile as the records make it now. */
    doc: () => joinProfile(live().map(r => ({ kind: r.kind, id: r.id, ord: r.ord, data: clone(r.data) }))),
    /** Another device writes its profile: each record that differs, at `at`. */
    write(S, at = Date.now()) {
      const mine = splitProfile(S)
      const seen = new Set()
      for (const r of mine) {
        const k = key(r.kind, r.id)
        seen.add(k)
        const cur = recs.get(k)
        if (cur && !cur.deleted && same(cur.data, r.data) && cur.ord === r.ord) continue
        put({ kind: r.kind, id: r.id, version: (cur?.version || 0) + 1, ord: r.ord, deleted: false, data: clone(r.data), at, unit: S.unit })
      }
      for (const [k, cur] of recs) if (!cur.deleted && !seen.has(k)) put({ ...cur, version: cur.version + 1, deleted: true, at })
      if (S.unitSet?.convert === false) relabel(S.unit)
    },
    cursor: () => seq,
    /** The changes devices sent, flattened. */
    sent: () => posts.flat(),
    route(match, answer) { routes.push({ match, answer }) },
    /** Writes what a device that last synced now would keep (the store's gym_records), for an
        account (`owner`) on a server (`base`: the page's own origin, as a browser's store has it). */
    markInStep(owner, base = pageOrigin()) {
      const { known } = fromRecords([...recs.values()].map(({ at, ...r }) => r))
      localStorage.setItem('gym_records', JSON.stringify({ owner, server: base, cursor: seq, known, inflight: null, edits: {} }))
    },
    /** Makes the next requests fail: (err) => throw err, or null to stop. */
    failing: null,
    /** A server from before a change said its unit: it writes whatever comes, and says no unit. */
    anyUnit: false,
  }
  // Its weights are in the unit the profile is no longer in.
  const inOldUnit = (c) => !server.anyUnit && !!c.unit && c.unit !== (profileUnit() ?? c.unit)
  function take(c, cur) {
    const version = (cur?.version || 0) + 1
    put(written({ ...c, unit: server.anyUnit ? undefined : profileUnit() }, cur, version))
    if (c.id === 'unitSet' && c.data?.convert === false) relabel(profileUnit())
    return { version, seq }
  }
  // A device's changes, answered as POST /api/gym/sync does.
  function apply(changes) {
    return changes.map(c => {
      if (inOldUnit(c)) return { opId: c.opId, status: 'invalid', error: OTHER_UNIT }
      const cur = recs.get(key(c.kind, c.id)) || null
      if (wins(c, cur)) {
        if (c.deleted && cur?.deleted) cur.at = Math.max(c.at, cur.at ?? 0)
        if (c.deleted && (!cur || cur.deleted)) return { opId: c.opId, status: 'ok', version: cur?.version || 0, seq: cur?.seq || 0 }
        return { opId: c.opId, status: 'ok', ...take(c, cur) }
      }
      const { at, ...record } = cur
      return { opId: c.opId, status: 'kept', record: clone(record) }
    })
  }
  /** Another device sends what its copy `S` holds differently from the server's records as it
      last saw them (`seen`, from `server.seen()`), each change made at `at`. */
  server.sendFrom = (seen, S, at) => {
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
      changes.push({ opId: 'b' + k, kind: r.kind, id: r.id, baseVersion: was?.version || 0, at, ord: r.ord, data: clone(r.data) })
    }
    for (const [k, was] of Object.entries(known)) if (!was.deleted && !have.has(k)) changes.push({ opId: 'b' + k, kind: was.kind, id: was.id, baseVersion: was.version, at, deleted: true })
    return apply(changes)
  }
  /** The records as they stand now, for `sendFrom`. */
  server.seen = () => [...recs.values()].map(r => clone(r))
  if (initial) server.write(initial, 0)

  api.mockImplementation(async (path, opts) => {
    if (server.failing) throw server.failing
    for (const r of routes) if (typeof r.match === 'string' ? path === r.match : r.match(path, opts)) return r.answer(path, opts)
    if (path.startsWith('/api/gym/sync') && (!opts || !opts.method || opts.method === 'GET')) {
      const since = Number(new URL(path, 'http://x').searchParams.get('since')) || 0
      pulls.push(since)
      const records = [...recs.values()].filter(r => r.seq > since).sort((a, b) => a.seq - b.seq)
        .map(({ at, ...r }) => clone(r))
      return { records, cursor: seq, more: false }
    }
    if (path === '/api/gym/sync' && opts?.method === 'POST') {
      const { changes } = JSON.parse(opts.body)
      posts.push(changes)
      const results = changes.map(c => {
        const a = answers.get(c.opId) ?? apply([c])[0]
        if (a.error !== OTHER_UNIT) answers.set(c.opId, a)
        return clone(a)
      })
      return { results, cursor: seq }
    }
    if (fallback) return fallback(path, opts)
    throw new Error('unexpected ' + (opts?.method || 'GET') + ' ' + path)
  })
  return server
}
