// The check-ins in the copy an earlier version of the app left on this device, put in today's form and saved so, once
// and for good (#487, lib/new-days.ts). The server has its migration for it.
//
// The copy and what the sync knows of it go together, that second one first: stopped in between, the next start finds
// the days still to turn, and everything else in step already.
import { inNewDays, recsInNewDays } from '../../lib/new-days.ts'
import { saveUnsaved } from '../../lib/set-aside.ts'
import { stateJson } from '../../lib/state-json.ts'
import { readStored } from '../../lib/stored.ts'
import { type Ctx } from './context.ts'
import { KEY, RECORDS_KEY, WID_KEY, WID_LINE_KEY, readWid, readWidLine, recsShape } from './storage.ts'
import { type Recs } from './types.ts'
import { type State } from '@forklift/core/model'

/** The saved copy as it was read (`S`) with its days in today's form, saved so together with what the sync knows of it.
    `held`: that, where storage has an older one. `refused`: storage did not take it, and that is what it should
    have been given. */
export function saveNewDays(S: State, held: Recs | null = null): { S: State; refused?: Recs | null } {
  const next = inNewDays(S)
  if (next === S) return { S }
  let recs: Recs | null = null
  try {
    const was = held ?? (readStored(recsShape, RECORDS_KEY) as Recs | null)
    recs = was && recsInNewDays(S, was)
    // Mended just now, with no room to keep what was broken: the copy as it is saved is the only one of that.
    if (!saveUnsaved()) return { S: next, refused: recs }
    const line = readWidLine().slice(-19)
    const wid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    // A save like any other, so a tab that is open takes it. One made beside an earlier copy goes on saying so (noteUntimed).
    if (recs && recs.wid === readWid()) recs = { ...recs, wid }
    if (recs) localStorage.setItem(RECORDS_KEY, JSON.stringify(recs))
    localStorage.setItem(KEY, stateJson(next))
    localStorage.setItem(WID_LINE_KEY, [...line, wid].join(' '))
    localStorage.setItem(WID_KEY, wid)
    return { S: next }
  } catch {
    return { S: next, refused: recs }
  }
}

/** The copy this device starts with. Without room for it, both wait in memory for the next save, as after any save
    that was refused (saveRecs). So does what the sync knows when the copy was just mended without room for that
    (loading.ts takeRecsAtStart): the days are turned in that one, not in the one storage still has. */
export function startInNewDays(ctx: Ctx, saved: State): State {
  const untimed = !!ctx.behind && ctx.behind.wid === readWid()
  const { S, refused } = saveNewDays(saved, ctx.recsUnsaved ? ctx.recs : null)
  if (S === saved) return S
  if (refused === undefined) {
    Object.assign(ctx, { recs: null, recsUnsaved: false, storeLag: false, seenWid: readWid() })
    // Edits without a time go by the copy they were saved with (noteUntimed), which has a new number now.
    if (untimed) ctx.behind = { wid: readWid() }
  } else Object.assign(ctx, { recs: refused, recsUnsaved: !!refused, storeLag: true })
  return S
}
