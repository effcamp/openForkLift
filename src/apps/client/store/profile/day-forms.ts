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
    `refused`: storage did not take it, and that is what it should have been given. */
export function saveNewDays(S: State): { S: State; refused?: Recs | null } {
  const next = inNewDays(S)
  if (next === S) return { S }
  let recs: Recs | null = null
  try {
    const was = readStored(recsShape, RECORDS_KEY) as Recs | null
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
    that was refused (saveRecs). */
export function startInNewDays(ctx: Ctx, saved: State): State {
  const { S, refused } = saveNewDays(saved)
  if (refused !== undefined) {
    ctx.storeLag = true
    ctx.recs = refused
    ctx.recsUnsaved = !!refused
  } else if (S !== saved) ctx.seenWid = readWid()
  return S
}
