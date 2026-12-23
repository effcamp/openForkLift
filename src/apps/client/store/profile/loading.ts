// What the app starts with: the save (save.ts), or the one an earlier version left (before.ts), as this version can read
// it. A record that cannot be read is mended or left out, and kept as it was (lib/set-aside.ts).
import { drop, noteUnknown, recordsIn, type Confirmed } from '../../lib/edit-list.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { inNewDays } from '../../lib/new-days.ts'
import { checkProfile, type Broken } from '../../lib/saved-data.ts'
import { SAVE_KEY, readSaveFile } from '../../lib/save-file.ts'
import { setAside, setAsideText } from '../../lib/set-aside.ts'
import { isOldThere, oldFromPhone, oldFromStorage, standing, type Raw } from './before.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { inFixedIds } from './fixed-ids.ts'
import { NO_DEVICE } from './save.ts'
import { adoptShape, latelyShape, stashShape, takenShape, userShape } from './shapes.ts'
import { type AdoptMark, type Recs, type Save, type Stashes } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'
import { declaredNow } from '@forklift/core/synced'
import * as z from 'zod/mini'

export interface Start {
  save: Save
  /** How many pieces were set aside, said once the app is up (tellSetAside). */
  aside: number
  /** What an earlier version left in places of its own is to go, once this one's save has it. */
  moved: boolean
  /** Something that was deleted here under an earlier version may come back (before.ts). */
  undone: boolean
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
  return { ...start, aside: start.aside + aside, moved: !!old || start.moved }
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
  const { S, sync, aside, undone } = openedCopy(raw, owner)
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
    // What a version before v1.0 noted of the copy goes by other names: all of it is asked about then.
    adopt: adopt && (raw.knows ? adopt : { ...adopt, had: undefined }),
    stashes: kept.stashes,
    pairing: raw.pairing?.base ? { base: raw.pairing.base } : null,
    logoutOwed: !!raw.logoutOwed,
    lastSynced: Number(raw.lastSynced) || 0,
    skew: skewOf(raw),
    taken: fits(takenShape, raw.taken) ?? []
  }
  for (const { owner: whose, key, why, data } of fits(latelyShape, raw.lately) ?? [])
    setAside([{ key, why, data, lost: true, gone: true }], 'lost', whose)
  return { save, aside: aside + kept.aside + (raw.aside ?? 0), moved: isOldThere(), undone }
}

/** How far this clock is from the server's, as far as is known. A copy from before v1.0 does not have the times of its records,
    only that of its last change. With a clock that was put back since, a deletion made now would be earlier than what it
    deletes, and lose. So until the server is heard, now is no earlier than that last change. */
function skewOf(raw: Raw): number {
  const skew = Number(raw.skew) || 0
  const last = raw.knows ? 0 : Number((raw.S as Partial<State> | null | undefined)?._ts) || 0
  return Math.max(skew, last - Date.now())
}

function openedCopy(raw: Raw, owner: string) {
  const had = !!raw.S && typeof raw.S === 'object' && !Array.isArray(raw.S)
  // With no copy to go by, what the server was known to hold says nothing about this one.
  if (!had) return { S: freshState(), sync: null, aside: 0, undone: false }
  const doc = raw.S as Record<string, unknown>
  const { state, broken } = checkProfile(doc)
  const { sync: read, brought, undone } = standing(raw.sync, doc)
  const sync = read?.owner === owner ? read : null
  if (sync && raw.knows !== declaredNow()) sync.cursor = 0
  const aside = broken.length ? setAside(broken, 'device', owner) : 0
  const S = inFixedIds(asState(sanitizeAccent(Object.assign(clone(DEF), state))), doc)
  const now = Date.now() + skewOf(raw)
  return { S: inNewDays(S), sync: sync && mended(S, sync, broken, brought ? now : 0), aside, undone }
}

/** Where a copy stands with the server, in step with what of the copy was mended (`broken`): that is no edit, and what was
    left out is no deletion. An edit of a record that lost something cannot be told from the damage: it waits no longer, and
    the server's comes back (what was read is set aside). So the whole profile is read again then; also on every start
    while the server has a record that this app could not read, since an update may have learned to. `brought`: what the
    lists do not know of was brought in then (Times.brought). */
export function mended(S: State, r0: Recs, broken: Broken[], brought = 0): Recs {
  const r = { ...r0, pending: { ...r0.pending } }
  const here = recordsIn(S, r)
  const lost = new Set(broken.filter(b => (b.lost || b.gone) && !b.whole).map(b => b.key))
  let anew = broken.length > 0
  for (const [key, t] of Object.entries(r.pending))
    if (lost.has(key) || (!t.deleted && !here.has(key))) {
      drop(r.pending, key)
      anew = true
    }
  noteUnknown(S, r, DEF, brought)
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
