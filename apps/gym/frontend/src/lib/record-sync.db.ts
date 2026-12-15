/* TRIAL (#102): the per-record sync built on TanStack DB and its offline outbox
   (@tanstack/offline-transactions), in place of what lib/record-sync.ts and the record half of
   store/useStore.ts do by hand. Same server, same wire (lib/sync-transport.ts), same rules: a
   change names the version it was made on, the later edit wins, edit times are on the server's
   clock. It is not wired into the app; store/data-layer.scenarios.test.ts runs both side by side.

   - One collection holds the profile as records. Its synced rows are what the server last said; an
     edit is an offline transaction over them, so "what is not sent yet" is DB's optimistic state
     and the outbox, and nothing here compares documents to find it.
   - DB keeps no synced rows across a restart (its SQLite packages do, at the price of a native
     plugin and a WebAssembly SQLite): they are kept here as one saved copy, like the app's now. */
import { createCollection, type Collection } from '@tanstack/db'
import {
  NonRetriableError,
  startOfflineExecutor,
  type LeaderElection,
  type OfflineExecutor,
  type OnlineDetector,
  type StorageAdapter
} from '@tanstack/offline-transactions'
import { clockOffset, hashOf, keyOf, type Change, type SyncedRecord } from './record-sync.ts'
import { LIST_KINDS, joinProfile, listIds, placeList, splitProfile, type Kind } from './profile-records.ts'
import { pullPage, pushBatch } from './sync-transport.ts'

type Doc = Record<string, unknown>
export interface Rec extends Record<string, unknown> {
  key: string
  kind: Kind
  id: string
  ord: number | null
  data: unknown
}
interface Saved {
  cursor: number
  skew: number
  rows: (Rec & { v: number })[]
}
export interface DbSyncOptions {
  /** Where the synced rows are kept: localStorage under this key. */
  key: string
  storage?: StorageAdapter
  leaderElection?: LeaderElection
  onlineDetector?: OnlineDetector
}

const listKinds = new Set<string>(Object.keys(LIST_KINDS))

export class DbSync {
  readonly records: Collection<Rec, string>
  readonly outbox: OfflineExecutor
  private readonly key: string
  private readonly versions = new Map<string, number>()
  private cursor = 0
  private skew = 0
  private writeSynced!: (rows: { rec: Rec; v: number; deleted: boolean }[]) => void

  constructor(o: DbSyncOptions) {
    this.key = o.key
    const saved = JSON.parse(localStorage.getItem(o.key) ?? 'null') as Saved | null
    this.cursor = saved?.cursor ?? 0
    this.skew = saved?.skew ?? 0
    this.records = createCollection<Rec, string>({
      id: o.key,
      getKey: r => r.key,
      startSync: true,
      gcTime: 0,
      sync: {
        rowUpdateMode: 'full',
        sync: ({ begin, write, commit, markReady }) => {
          const have = new Set<string>()
          this.writeSynced = rows => {
            begin()
            for (const { rec, v, deleted } of rows) {
              if (deleted) {
                this.versions.delete(rec.key)
                if (have.delete(rec.key)) write({ type: 'delete', key: rec.key })
                continue
              }
              this.versions.set(rec.key, v)
              write({ type: have.has(rec.key) ? 'update' : 'insert', value: rec })
              have.add(rec.key)
            }
            commit()
          }
          this.writeSynced((saved?.rows ?? []).map(({ v, ...rec }) => ({ rec, v, deleted: false })))
          markReady()
        }
      }
    })
    this.outbox = startOfflineExecutor({
      collections: { records: this.records as never },
      mutationFns: { push: p => this.send(p.transaction as never, p.idempotencyKey) },
      // The default drops a change for good on any error that mentions 400, 401, 403 or 422: a
      // session that ended would lose what was logged since. Only send() says what is final.
      shouldRetry: () => true,
      ...(o.storage && { storage: o.storage }),
      ...(o.leaderElection && { leaderElection: o.leaderElection }),
      ...(o.onlineDetector && { onlineDetector: o.onlineDetector })
    })
  }

  ready = () => this.outbox.waitForInit()
  doc = (): Doc => joinProfile(this.records.toArray)
  pending = () => this.outbox.getPendingCount()

  private save() {
    const rows: Saved['rows'] = []
    for (const [key, rec] of this.records._state.syncedData)
      rows.push({ ...(rec as Rec), v: this.versions.get(key) ?? 0 })
    localStorage.setItem(this.key, JSON.stringify({ cursor: this.cursor, skew: this.skew, rows } satisfies Saved))
  }

  private async timed<T extends { now?: unknown }>(call: () => Promise<T>): Promise<T> {
    const sent = Date.now()
    const res = await call()
    this.skew = clockOffset(res.now, sent, Date.now()) ?? this.skew
    return res
  }

  /** An edit of the profile document, as one offline transaction over the records it changed. */
  edit(mut: (S: Doc) => void): Promise<unknown> {
    const before = new Map(this.records.toArray.map(r => [r.key, r]))
    const S = structuredClone(this.doc())
    mut(S)
    const place = new Map<string, number>()
    for (const [kind, field] of Object.entries(LIST_KINDS))
      for (const [id, ord] of placeList(listIds((S[field] as unknown[]) ?? []), id => before.get(keyOf(kind, id))?.ord))
        place.set(keyOf(kind, id), ord)
    const tx = this.outbox.createOfflineTransaction({
      mutationFnName: 'push',
      metadata: { at: Date.now() + this.skew }
    })
    const done = tx.mutate(() => {
      const left = new Set(before.keys())
      for (const r of splitProfile(S)) {
        const key = keyOf(r.kind, r.id)
        const was = before.get(key)
        left.delete(key)
        const ord = listKinds.has(r.kind) ? (place.get(key) ?? was?.ord ?? null) : null
        if (!was) this.records.insert({ key, kind: r.kind, id: r.id, ord, data: r.data })
        else if (was.ord !== ord || hashOf(was.data) !== hashOf(r.data))
          this.records.update(key, d => {
            d.ord = ord
            d.data = r.data
          })
      }
      for (const key of left) this.records.delete(key)
    })
    return done.when('settled')
  }

  private async send(
    tx: { metadata: { at: number }; mutations: { type: string; key: string; modified: Rec }[] },
    opId: string
  ): Promise<void> {
    const changes: Change[] = tx.mutations.map((m, i) => ({
      opId: `${opId}.${i}`,
      kind: m.modified.kind,
      id: m.modified.id,
      baseVersion: this.versions.get(m.modified.key) ?? 0,
      at: tx.metadata.at,
      ...(m.type === 'delete' ? { deleted: true } : { ord: m.modified.ord, data: m.modified.data })
    }))
    const { results } = await this.timed(() => pushBatch(changes))
    if (results?.length !== changes.length) throw new Error('The server did not answer every change.')
    const rows = results.flatMap((r, i) => {
      const rec = tx.mutations[i]!.modified
      if (r.status === 'invalid') return []
      if (r.status === 'kept') return [this.fromServer(r.record)]
      return [{ rec, v: r.version, deleted: tx.mutations[i]!.type === 'delete' }]
    })
    this.writeSynced(rows)
    this.save()
    const refused = results.find(r => r.status === 'invalid')
    if (refused) throw new NonRetriableError(refused.error)
  }

  private fromServer = (r: SyncedRecord) => ({
    rec: { key: keyOf(r.kind, r.id), kind: r.kind, id: r.id, ord: r.ord, data: r.data },
    v: r.version,
    deleted: r.deleted
  })

  /** Takes what the server had written since the last pull. Edits not sent yet stay on top. */
  async pull(): Promise<void> {
    for (let more = true; more; ) {
      const res = await this.timed(() => pullPage(this.cursor))
      this.writeSynced((res.records ?? []).map(this.fromServer))
      this.cursor = res.cursor
      more = !!res.more
    }
    this.save()
  }

  dispose() {
    this.outbox.dispose()
  }
}
