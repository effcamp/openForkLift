// What the app starts with: the save (save.ts), or the one an earlier version left (move.ts), as this version can read
// it. A record that cannot be read is mended or left out, and kept as it was (lib/set-aside.ts).
import { editsAfterMending } from '../../lib/edit-times.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { inNewDays, recsInNewDays } from '../../lib/new-days.ts'
import {
  DEFAULT_AT,
  knownAfterMending,
  patchRecords,
  sentBeforeMending,
  strays,
  withNameless
} from '../../lib/record-sync.ts'
import { checkProfile, checkRecords, type Broken } from '../../lib/saved-data.ts'
import { SAVE_KEY, readSaveFile } from '../../lib/save-file.ts'
import { setAside, setAsideText } from '../../lib/set-aside.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { oldFromPhone, oldFromStorage, type Raw } from './move.ts'
import { neverSynced, timedEdits } from './records.ts'
import { NO_DEVICE } from './save.ts'
import { adoptShape, recsShape, stashShape, takenShape, userShape } from './shapes.ts'
import { type AdoptMark, type Recs, type Save, type Stashes } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'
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
  const owner = typeof raw.owner === 'string' ? raw.owner : ''
  const kept = wholeStashes(raw.stashes ?? {}, owner)
  const { S, sync, aside } = openedCopy(raw, owner)
  const save: Save = {
    ...NO_DEVICE,
    v: 1,
    S,
    sync,
    user: fits(userShape, raw.user),
    owner,
    ownerName: raw.ownerName || '',
    guest: !!raw.guest,
    adopt: fits(adoptShape, raw.adopt) as AdoptMark | null,
    stashes: kept.stashes,
    pairing: raw.pairing?.base ? { base: raw.pairing.base } : null,
    logoutOwed: !!raw.logoutOwed,
    old: !!raw.old,
    lastSynced: Number(raw.lastSynced) || 0,
    skew: Number(raw.skew) || 0,
    heard: Number(raw.heard) || 0,
    taken: fits(takenShape, raw.taken) ?? []
  }
  return { save, aside: aside + kept.aside + (raw.aside ?? 0), moved: false }
}

function openedCopy(raw: Raw, owner: string): { S: State; sync: Recs | null; aside: number } {
  const recs = fits(recsShape, raw.sync) as Recs | null
  const sync = recs?.owner === owner ? recs : null
  if (!raw.S || typeof raw.S !== 'object' || Array.isArray(raw.S))
    return { S: freshState(), sync: null, aside: keepSent(sync, owner) }
  const { state, broken: found } = checkProfile(raw.S as Record<string, unknown>)
  const aside = found.length ? setAside(found, 'device', owner) : 0
  const broken = [...found, ...(raw.left ?? [])]
  const read = mended(asState(sanitizeAccent(Object.assign(clone(DEF), state))), sync, broken)
  const S = inNewDays(read.S)
  const r = read.sync && recsInNewDays(read.S, read.sync)
  if (r && raw.untimed && !neverSynced(r)) giveTimes(r, S, { broken, skew: Number(raw.skew) || 0, none: !recs?.edits })
  return { S, sync: r, aside }
}

/** The edits of an earlier version's save that have no time get one. `none`: it kept none yet. */
function giveTimes(r: Recs, S: State, { broken, skew, none }: { broken: Broken[]; skew: number; none: boolean }) {
  if (none && !Object.keys(r.edits ?? {}).length) delete r.edits // mending made an empty list of none
  const noted = r.edits
  r.edits = timedEdits({ clockSkew: skew }, r, S)
  // What is left of a record that nothing here knew of is written where the server has none, and never over it.
  for (const { key, lost, gone } of broken)
    if (lost && !gone && r.edits[key] && !noted?.[key]) r.edits[key] = { ...r.edits[key], at: DEFAULT_AT }
}

// With no copy to go by, what the server was known to hold says nothing about this one: compared with an empty copy,
// every record of it would go out as a deletion. Without it the next sync is a first pull, the server's records
// winning. A batch on its way may be the last of its edits.
function keepSent(r: Recs | null, owner: string): number {
  const sent = r?.inflight?.filter(c => !c.deleted) ?? []
  const lost = sent.map(c => ({ key: c.kind + ':' + c.id, data: c.data, why: 'not sent', lost: true, gone: true }))
  return lost.length ? setAside(lost, 'device', owner) : 0
}

// The copy with what the sync knows, in step with it where one of the two has something to mend. The whole profile is
// pulled then, so that a record the server has in order comes back from there, and on every start while there is one
// this app could not read, since an update may have learned to.
export function mended(S: State, r: Recs | null, broken: Broken[]): { S: State; sync: Recs | null } {
  if (!r) return { S, sync: null }
  const stray = strays(S, r, broken)
  if (!broken.length && !stray.length && !Object.values(r.known).some(k => k.unread)) return { S, sync: r }
  const out = recsAfterMending(S, { ...r, edits: r.edits ?? {} }, broken, stray)
  return { S: out.S, sync: out.recs }
}

/** A copy as it was mended, with what was on its way of the records that lost something, and what the sync knows of it
    (`r`) in step with that: nothing left out is a deletion, and the next pull is of the whole profile.
    `stray`: its rows that lost their name, but still go by one (strays). */
function recsAfterMending(S0: State, r: Recs, was: Broken[], stray: string[]): { S: State; recs: Recs } {
  const broken = withNameless(S0, r, was, stray)
  const sent = sentBeforeMending(broken, r.inflight).filter(
    c =>
      !checkRecords([{ kind: c.kind, id: c.id, ord: null, data: c.data, deleted: false, version: 0, seq: 0 }]).broken
        .length
  )
  const S = sent.length ? asState(patchRecords(S0, sent, r.known)) : S0
  const restored = new Set(sent.map(c => c.kind + ':' + c.id))
  const known = broken.length ? knownAfterMending(S, r.known, broken, r.inflight, restored) : r.known
  const edits = r.edits && editsAfterMending(S, r.known, r.edits, broken, restored)
  return { S, recs: { ...r, known, edits, cursor: 0 } }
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
