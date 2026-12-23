// Under test only: each save is held against the last one. A record that differs and is in no list of what waits is an edit
// the server would never hear of, so the test fails that made it, whatever it was about (docs/design/SYNC.md).
import { listIds, namesIn, placedLists } from '../../lib/profile-records.ts'
import { recordsIn, sameData } from '../../lib/edit-list.ts'
import { type Ctx } from './context.ts'
import type { State } from '@forklift/core/model'
import { declared, isMany } from '@forklift/core/synced'

interface Seen {
  S: State
  owner: string
  /** What came from the server since, so that it is no edit; null for everything. */
  excused: Set<string> | null
}
const seen = new WeakMap<Ctx, Seen>()

/** What changed since the last save, or is about to, was not edited here: these records, or null for all of them. */
export function excuse(ctx: Ctx, keys: string[] | null): void {
  if (import.meta.env?.MODE !== 'test') return
  const was = seen.get(ctx)
  if (!was) return
  if (!keys) was.excused = null
  else for (const key of keys) was.excused?.add(key)
}

export function checkSave(ctx: Ctx, S: State): void {
  const { recs: r, device } = ctx
  const was = seen.get(ctx)
  const owner = r?.owner ?? ''
  seen.set(ctx, { S, owner, excused: new Set() })
  const excused = was?.excused
  if (!excused || !r || !owner || was.owner !== owner || device.owner !== owner) return
  if (ctx.adoptHold || ctx.leaving || (!r.cursor && !Object.keys(r.confirmed).length)) return
  const [before, now] = [recordsIn(was.S, r), recordsIn(S, r)]
  const unsaid = [...new Set([...before.keys(), ...now.keys()])].filter(
    key => !r.pending[key] && !excused.has(key) && !sameData(before.get(key)?.data, now.get(key)?.data)
  )
  for (const field of placedLists()) {
    const d = declared(field)
    const { kind } = namesIn(field, isMany(d) ? d : undefined)
    const order = (doc: State) => listIds(field, (doc[field] as unknown[]) ?? []).map(id => kind + ':' + id)
    const both = (keys: string[], others: Set<string>) => keys.filter(key => others.has(key))
    const [a, b] = [order(was.S), order(S)]
    const [had, has] = [both(a, new Set(b)), both(b, new Set(a))]
    const quiet = (key: string) => !r.pending[key] && !excused.has(key)
    if (has.every(quiet) && had.some((key, i) => key !== has[i])) unsaid.push('the order of ' + field)
  }
  if (unsaid.length) throw new Error('Changed, and noted nowhere as an edit: ' + unsaid.join(', '))
}
