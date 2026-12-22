/* A fake ForkLift server for the store's tests: it keeps the owner's records by the rules of src/packages/db
   (its pretend-server.ts, which is compared with the real one there) and answers sync.pull and sync.push, which
   test-utils/trpc.ts hands it as GET and POST /api/gym/sync. Another device's write is `server.write(S)`: the
   profile as that device has it, written as the records that differ. `server.doc()` is the profile as the
   records make it now. Routes the store does not sync through can be added with `server.route`,
   and `fallback(path, opts)` answers any other request (it throws otherwise). */
import { pretendServer } from '@forklift/db/pretend-server'
import { splitProfile } from '../lib/profile-records.ts'
import { fromRecords } from '../lib/record-sync.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const key = (kind, id) => kind + ':' + id
const pageOrigin = () => { try { return location.origin && location.origin !== 'null' ? location.origin : '' } catch { return '' } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const unitless = ({ unit, ...r }) => r

/** `now`: the server's own clock, where the test gives the device another. */
export function recordServer(api, initial = null, { fallback, now = () => Date.now() } = {}) {
  const rules = pretendServer({ now })
  const { recs } = rules   // key -> { kind, id, version, seq, ord, deleted, data, at, unit }
  const posts = []
  const pulls = []
  const routes = []
  let sentBy = 0

  const server = {
    recs, posts, pulls,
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
      for (const [k, cur] of [...recs]) if (!cur.deleted && !seen.has(k)) rules.write({ kind: cur.kind, id: cur.id, deleted: true, at }, cur)
      if (S.unitSet?.convert === false) rules.relabel(S.unit)
    },
    cursor: rules.cursor,
    /** The changes devices sent, flattened. */
    sent: () => posts.flat(),
    route(match, answer) { routes.push({ match, answer }) },
    /** Writes what a device that last synced now would keep (the store's gym_records), for an
        account (`owner`) on a server (`base`: the page's own origin, as a browser's store has it). */
    markInStep(owner, base = pageOrigin()) {
      const { known } = fromRecords([...recs.values()].map(({ at, ...r }) => r))
      localStorage.setItem('gym_records', JSON.stringify({ owner, server: base, cursor: rules.cursor(), known, inflight: null, edits: {} }))
    },
    /** Makes the next requests fail: (err) => throw err, or null to stop. */
    failing: null,
    /** A server from before a change said its unit: it writes whatever comes, and says no unit. */
    anyUnit: false,
  }
  // A device's changes, answered as POST /api/gym/sync does.
  const apply = (changes) => rules.applyChanges(server.anyUnit ? changes.map(unitless) : changes)
    .map(a => (server.anyUnit && a.record ? { ...a, record: unitless(a.record) } : a))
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

  api.mockImplementation(async (path, opts) => {
    if (server.failing) throw server.failing
    for (const r of routes) if (typeof r.match === 'string' ? path === r.match : r.match(path, opts)) return r.answer(path, opts)
    if (path.startsWith('/api/gym/sync') && (!opts || !opts.method || opts.method === 'GET')) {
      const since = Number(new URL(path, 'http://x').searchParams.get('since')) || 0
      pulls.push(since)
      const page = rules.changesSince(since, Infinity)
      return server.anyUnit ? { ...page, records: page.records.map(unitless) } : page
    }
    if (path === '/api/gym/sync' && opts?.method === 'POST') {
      const { changes } = JSON.parse(opts.body)
      posts.push(changes)
      return { results: apply(changes), cursor: rules.cursor() }
    }
    if (fallback) return fallback(path, opts)
    throw new Error('unexpected ' + (opts?.method || 'GET') + ' ' + path)
  })
  return server
}
