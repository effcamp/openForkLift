// What the app starts with: the save (save.ts), or the one an earlier version left (move.ts), as this version can read
// it. A record that cannot be read is mended or left out, and kept as it was (lib/set-aside.ts).
import { drop, keyOf, noteUnknown, recordsIn, type Confirmed } from '../../lib/edit-list.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { inNewDays } from '../../lib/new-days.ts'
import { listIds } from '../../lib/profile-records.ts'
import { checkProfile, type Broken } from '../../lib/saved-data.ts'
import { SAVE_KEY, readSaveFile } from '../../lib/save-file.ts'
import { setAside, setAsideText } from '../../lib/set-aside.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { hadInFixedIds, inFixedIds, listsInFixedIds, oldRows } from './fixed-ids.ts'
import { oldFromPhone, oldFromStorage, type Raw } from './move.ts'
import { inTwoLists, type OldRecs } from './old-recs.ts'
import { NO_DEVICE } from './save.ts'
import { adoptShape, latelyShape, oldRecsShape, recsShape, stashShape, takenShape, userShape } from './shapes.ts'
import { type AdoptMark, type Recs, type Save, type Stashes } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'
import { declaredNow } from '@forklift/core/synced'
import * as z from 'zod/mini'

export interface Start {
  save: Save
  /** How many pieces were set aside, said once the app is up (tellSetAside). */
  aside: number
  /** It is an earlier version's, and not saved as this one's yet. */
  moved: boolean
}

let read: Start | null = null

/** Phone: reads the save, before anything of the app that needs it is loaded (main.ts). Rejects when it is there and
    cannot be read. */
export async function loadSave(): Promise<void> {
  const text = await readSaveFile()
  const { raw, aside } = parsed(text)
  read = raw ? opened(raw) : startWith(await oldFromPhone(), aside)
}

/** What this start begins with. A browser reads it here. */
export function takeStart(): Start {
  const start = read ?? fromBrowser()
  read = null
  return start
}

function fromBrowser(): Start {
  let text: string | null
  try {
    text = MOBILE ? null : localStorage.getItem(SAVE_KEY)
  } catch {
    return opened({}) // storage blocked: the first save says so
  }
  const { raw, aside } = parsed(text)
  return raw ? opened(raw) : startWith(oldFromStorage(), aside)
}

function startWith(old: Raw | null, aside: number): Start {
  const start = opened(old ?? {})
  return { ...start, aside: start.aside + aside, moved: !!old }
}

// One that is no save any more is kept as text. It never happens by a stop or a full disk: those leave a whole one.
function parsed(text: string | null): { raw: Raw | null; aside: number } {
  if (!text) return { raw: null, aside: 0 }
  try {
    const v = JSON.parse(text) as Raw | null
    if (v && typeof v === 'object' && !Array.isArray(v)) return { raw: v, aside: 0 }
  } catch {
    /* as below */
  }
  const owner = [...text.matchAll(/"owner":"([^"\\]*)"/g)].at(-1)?.[1] ?? ''
  return { raw: null, aside: setAsideText(text, owner, MOBILE ? undefined : SAVE_KEY) ? 1 : 0 }
}

const fits = <S extends z.core.$ZodType>(shape: S, v: unknown) =>
  z.safeParse(shape, v).success ? (v as z.output<S>) : null

/** A save as this version of the app reads it. */
export function opened(raw: Raw): Start {
  const user = fits(userShape, raw.user)
  // A phone moved over from its old files without the owner in them, that could not ask who is signed in: it says so only
  // once it could. With no owner, what was synced meanwhile would count as another one's.
  const owner = (typeof raw.owner === 'string' && raw.owner) || user?.id || ''
  const kept = wholeStashes(raw.stashes ?? {}, owner)
  const { S, sync, aside } = openedCopy(raw, owner)
  const adopt = fits(adoptShape, raw.adopt) as AdoptMark | null
  const save: Save = {
    ...NO_DEVICE,
    v: 2,
    knows: declaredNow(),
    S,
    sync,
    user,
    owner,
    ownerName: raw.ownerName || '',
    guest: !!raw.guest,
    adopt: adopt && { ...adopt, had: hadInFixedIds(adopt.had, (raw.S ?? {}) as Record<string, unknown>) },
    stashes: kept.stashes,
    pairing: raw.pairing?.base ? { base: raw.pairing.base } : null,
    logoutOwed: !!raw.logoutOwed,
    old: !!raw.old,
    lastSynced: Number(raw.lastSynced) || 0,
    skew: Number(raw.skew) || 0,
    taken: fits(takenShape, raw.taken) ?? []
  }
  for (const { owner: whose, key, why, data } of fits(latelyShape, raw.lately) ?? [])
    setAside([{ key, why, data, lost: true, gone: true }], 'lost', whose)
  return { save, aside: aside + kept.aside + (raw.aside ?? 0), moved: false }
}

function openedCopy(raw: Raw, owner: string): { S: State; sync: Recs | null; aside: number } {
  const had = !!raw.S && typeof raw.S === 'object' && !Array.isArray(raw.S)
  const doc = had ? (raw.S as Record<string, unknown>) : {}
  const { state, broken: found } = checkProfile(doc)
  const broken = [...found, ...(raw.left ?? [])]
  const { sync: read, unsent } = standing(raw.sync, doc, broken, raw)
  const sync = read?.owner === owner ? read : null
  if (sync && raw.knows !== declaredNow()) sync.cursor = 0
  // With no copy to go by, what the server was known to hold says nothing about this one.
  if (!had) return { S: freshState(), sync: null, aside: sync ? keepUnsent(unsent, owner) : 0 }
  const aside = (found.length ? setAside(found, 'device', owner) : 0) + (sync ? keepUnsent(unsent, owner) : 0)
  const S = inFixedIds(asState(sanitizeAccent(Object.assign(clone(DEF), state))), doc, sync)
  return { S: inNewDays(S), sync: sync && mended(S, sync, broken), aside }
}

type Broke = Pick<Broken, 'key' | 'data'>
/** Where a copy (`S`, just as it was saved) stood with the server, also as an earlier version noted it (old-recs.ts).
    `unsent`: of its last batch, what was in it of the records that lost something since. */
export function standing(
  sync: unknown,
  S: Record<string, unknown>,
  broken: Broken[],
  { untimed, skew }: Pick<Raw, 'untimed' | 'skew'> = {}
): { sync: Recs | null; unsent: Broke[] } {
  const now = fits(recsShape, sync) as Recs | null
  if (now) return { sync: listsInFixedIds(now, S), unsent: [] }
  const old = fits(oldRecsShape, sync) as OldRecs | null
  if (!old || (!old.cursor && !Object.keys(old.known).length && !old.inflight)) return { sync: null, unsent: [] }
  // Those lists go by the names of then.
  const { rows, keyBefore } = oldRows(S)
  const was = broken.map(b => ({ ...b, key: keyBefore(b.key) }))
  const inDoubt = [...was.flatMap(b => whole(b) ?? []), ...strays(S, old, was)]
  const damaged = (key: string) => was.some(b => b.key === key) || inDoubt.some(of => key.startsWith(of))
  const changed = Math.min(Number(S._ts) || Infinity, Date.now()) + (Number(skew) || 0)
  const batch = old.inflight?.filter(c => !c.deleted).map(c => ({ key: keyOf(c.kind, c.id), data: c.data })) ?? []
  return {
    sync: listsInFixedIds(inTwoLists(S, rows, old, { changed, untimed: !!untimed || !old.edits, damaged }), S),
    unsent: Object.keys(S).length ? batch.filter(c => damaged(c.key)) : batch
  }
}
// What of a copy a broken piece leaves in doubt as a whole: the list or map it was, or the list a row is of that lost its
// name and goes by its place ('#3'), since which record that was cannot be told.
const whole = (b: Broken) => (b.whole ? b.key : LOST.test(b.key) ? b.key.replace(LOST, '$1') : null)
const LOST = /^(\w+:(?:\w+:)?)#.+$/

/** The lists with a row that may have lost its name though it still goes by one: the sync knew nothing of it, and it is
    broken, or a workout that goes by its day, as only the oldest do. */
function strays(S: Record<string, unknown>, { known, edits, inflight }: OldRecs, broken: Broken[]): string[] {
  const heard = new Set([...Object.keys({ ...known, ...edits }), ...(inflight ?? []).map(c => keyOf(c.kind, c.id))])
  const rows = Array.isArray(S.workouts) ? (S.workouts as ({ id?: unknown } | null)[]) : []
  const byDay = listIds('workouts', rows).flatMap((id, i) => (rows[i]?.id ? [] : keyOf('workout', id)))
  const lost = broken.filter(b => b.lost && !b.whole).map(b => b.key)
  return [...byDay, ...lost].filter(key => !heard.has(key)).map(key => key.slice(0, key.indexOf(':') + 1))
}

function keepUnsent(unsent: Broke[], owner: string): number {
  const lost = unsent.map(c => ({ ...c, why: 'not sent', lost: true, gone: true }))
  return lost.length ? setAside(lost, 'device', owner) : 0
}

/** Where a copy stands with the server, in step with what of the copy was mended (`broken`): that is no edit, and what was
    left out is no deletion. An edit of a record that lost something cannot be told from the damage: it waits no longer, and
    the server's comes back (what was read is set aside). So the whole profile is read again then; also on every start
    while the server has a record that this app could not read, since an update may have learned to. */
export function mended(S: State, r0: Recs, broken: Broken[]): Recs {
  const r = { ...r0, pending: { ...r0.pending } }
  const here = recordsIn(S, r)
  const lost = new Set(broken.filter(b => (b.lost || b.gone) && !b.whole).map(b => b.key))
  let anew = broken.length > 0
  for (const [key, t] of Object.entries(r.pending))
    if (lost.has(key) || (!t.deleted && !here.has(key))) {
      drop(r.pending, key)
      anew = true
    }
  noteUnknown(S, r, DEF)
  const missing = ([key, t]: [string, Confirmed]) => t.unread || (!t.deleted && !r.pending[key] && !here.has(key))
  if (anew || Object.entries(r.confirmed).some(missing)) r.cursor = 0
  return r
}

// A kept copy without an account or a profile in it cannot be given back to anyone.
function wholeStashes(all: Stashes, owner: string): { stashes: Stashes; aside: number } {
  const bad = Object.entries(all).filter(([, e]) => !z.safeParse(stashShape, e).success)
  if (!bad.length) return { stashes: all, aside: 0 }
  const lost = bad.map(([key, data]) => ({ key: 'kept:' + key, data, why: 'value: object', lost: true, gone: true }))
  const keys = new Set(bad.map(([key]) => key))
  return {
    stashes: Object.fromEntries(Object.entries(all).filter(([key]) => !keys.has(key))),
    aside: setAside(lost, 'kept', owner)
  }
}
