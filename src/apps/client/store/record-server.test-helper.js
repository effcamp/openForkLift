/* A fake ForkLift server for the store's tests: it keeps the owner's records by the rules of src/packages/db
   (its pretend-server.ts, which is compared with the real one there) and answers sync.pull and sync.push, which
   test-utils/trpc.ts hands it as GET and POST /api/gym/sync, and sync.switchUnit (POST /api/gym/unit). Another device's write is `server.write(S)`: the
   profile as that device has it, written as the records that differ. `server.doc()` is the profile as the
   records make it now. `server.restart()` starts it anew, and `server.putBack(server.backup())` puts it back to an
   earlier backup, which is a start as well. Routes the store does not sync through can be added with `server.route`,
   and `fallback(path, opts)` answers any other request (it throws otherwise). */
import { pretendServer } from '@forklift/db/pretend-server'
import { splitProfile } from '../lib/profile-records.ts'
import { fromRecords } from '../lib/record-sync.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const key = (kind, id) => kind + ':' + id
const pageOrigin = () => { try { return location.origin && location.origin !== 'null' ? location.origin : '' } catch { return '' } }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const unitless = ({ unit, ...r }) => r

/** Storage emptied under a store that several tests share. What it knew of the server it has in memory and does not read
    again while the account stays, so another account is looked at in between. */
export function emptied(useStore) {
  localStorage.clear()
  useStore.setState({ user: { id: 'nobody' } })
  useStore.getState().unsyncedChanges()
  useStore.setState({ user: null })
}

/** `now`: the server's own clock, where the test gives the device another. */
export function recordServer(api, initial = null, { fallback, now = () => Date.now() } = {}) {
  const rules = pretendServer({ now })
  const { recs } = rules   // key -> { kind, id, version, seq, ord, deleted, data, at, unit }
  const posts = []
  const pulls = []
  const routes = []
  let sentBy = 0
  // What a device last heard of the server, when it says so (services/api/server.ts heardIn).
  const heardIn = ({ start, read }) => (start != null && read != null ? { start, read: Number(read) } : undefined)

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
      for (const [k, cur] of Array.from(recs)) if (!cur.deleted && !seen.has(k)) rules.write({ kind: cur.kind, id: cur.id, deleted: true, at }, cur)
      if (S.unitSet?.convert === false) rules.relabel(S.unit)
    },
    cursor: rules.cursor,
    /** Another device has the server switch the unit (sync.switchUnit). */
    switchUnit: rules.switchUnit,
    /** The changes devices sent, flattened. */
    sent: () => posts.flat(),
    route(match, answer) { routes.push({ match, answer }) },
    /** Writes what a device that last synced now would keep (the store's gym_records), for an
        account (`owner`) on a server (`base`: the page's own origin, as a browser's store has it). */
    markInStep(owner, base = pageOrigin()) {
      const { known } = fromRecords([...recs.values()].map(({ at, ...r }) => r))
      const cursor = rules.cursor()
      const heard = { start: rules.serverStart().start, read: cursor, pulled: cursor, at: Date.now() }
      localStorage.setItem('gym_records', JSON.stringify({ owner, server: base, cursor, known, inflight: null, edits: {}, heard }))
    },
    /** The server starts again, with all it has. */
    restart: () => rules.noteStart(),
    /** All it holds now, for putBack. */
    backup: rules.snapshot,
    /** The server put back to a backup and started. `starts: []` in it: one from before the server noted its starts. */
    putBack: b => rules.putBack(b),
    /** Makes the next requests fail: (err) => throw err, or null to stop. */
    failing: null,
    /** How many records one page of a pull holds. */
    page: Infinity,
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

  /** sync.switchUnit. */
  const switchUnit = ({ unit, convert, ...asked }) => {
    const was = rules.serverStart(heardIn(asked))
    return { ...(was.putBackTo !== null ? rules.unitSwitch() : rules.switchUnit(unit, convert)), ...was }
  }

  api.mockImplementation(async (path, opts) => {
    if (server.failing) throw server.failing
    for (const r of routes) if (typeof r.match === 'string' ? path === r.match : r.match(path, opts)) return r.answer(path, opts)
    if (path.startsWith('/api/gym/sync') && (!opts || !opts.method || opts.method === 'GET')) {
      const asked = new URL(path, 'http://x').searchParams
      const since = Number(asked.get('since')) || 0
      pulls.push(since)
      const page = { ...rules.changesSince(since, server.page), ...rules.serverStart(heardIn(Object.fromEntries(asked))) }
      return server.anyUnit ? { ...page, records: page.records.map(unitless) } : page
    }
    if (path === '/api/gym/sync' && opts?.method === 'POST') {
      const { changes, ...asked } = JSON.parse(opts.body)
      const was = rules.serverStart(heardIn(asked))
      if (was.putBackTo !== null) return { results: [], cursor: rules.cursor(), ...was }
      posts.push(changes)
      return { results: apply(changes), cursor: rules.cursor(), ...was }
    }
    if (path === '/api/gym/unit') return switchUnit(JSON.parse(opts.body))
    if (fallback) return fallback(path, opts)
    throw new Error('unexpected ' + (opts?.method || 'GET') + ' ' + path)
  })
  return server
}
