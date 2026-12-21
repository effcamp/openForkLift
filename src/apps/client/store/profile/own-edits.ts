// What a copy holds edited and not settled by the server, put onto another copy of the same account: another tab's
// (tabs.ts), or one kept at a sign-out (kept.ts).
import { convertEdits, unsettled } from '../../lib/edit-times.ts'
import { patchProfile } from '../../lib/profile-records.ts'
import { drop, editOf, keyOf, localRecords, type Edits, type Known } from '../../lib/record-sync.ts'
import { DEF, asState, clone } from './defaults.ts'
import { type Recs } from './types.ts'
import { type State } from '@forklift/core/model'
import { inUnitOf } from '@forklift/core/sync-merge'

/** `S` in the unit of `lead`: converted, or only relabelled when the last switch of the two kept the numbers. */
export function inUnitWith(S: State, lead: State): State {
  const last = (S.unitSet?.at || 0) > (lead.unitSet?.at || 0) ? S : lead
  return inUnitOf(S, { unit: lead.unit, unitSet: last.unitSet })
}

/** `theirs`, which stands with the server as `r` says, with the unsettled edits of `mine` (`own`) in it, each with
    its own time and on the version it was made on, so that the server weighs it. One edited later in `theirs`
    stays as it is there. */
export function withOwnEdits(mine: State, own: Recs, theirs: State, r: Recs): { S: State; known: Known; edits: Edits } {
  const there = localRecords(theirs, r.known)
  const edits = unsettled(mine, own.known, own.edits ?? {}).filter(({ key, edit }) => {
    const e = editOf(r.edits ?? {}, key, there.get(key))
    return !e || e.at < edit.at
  })
  const lead = edits.some(e => e.key === 'setting:unit') ? mine : theirs
  const converted = localRecords(inUnitWith(mine, lead), own.known)
  const to = inUnitWith(theirs, lead)
  const known = { ...r.known }
  const noted = to === theirs ? { ...r.edits } : convertEdits(theirs, to, { ...r, edits: r.edits ?? {}, defaults: DEF })
  // Of those on their way, the ones sent as they were before the edit here. Or `mine` has sent the record and not heard
  // the answer: that batch goes no further, and the server may have it, so taking it back is an edit as well.
  const sent = (batch: Recs['inflight'], key: string, before = Infinity) =>
    batch?.some(c => keyOf(c.kind, c.id) === key && c.at < before)
  for (const { key, edit, base, patch } of edits) {
    if (base) known[key] = base
    else drop(known, key)
    const l = converted.get(key)
    if (l) patch.data = l.data
    noted[key] = {
      ...edit,
      h: l?.h ?? '',
      ...(sent(r.inflight, key, edit.at) || sent(own.inflight, key) ? { again: true } : {})
    }
  }
  const patches = edits.map(e => e.patch)
  const S = asState(
    Object.assign(
      clone(DEF),
      patchProfile(to, patches, (kind, id) => known[keyOf(kind, id)]?.o)
    )
  )
  return { S, known, edits: noted }
}
