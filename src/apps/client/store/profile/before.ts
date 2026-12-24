// What a version of the app from before v1.0 left on this device. It may turn up late: a phone that was off for months, a
// browser nobody opened. Nothing of it may be lost without a word, and none of it may undo what the server has. So:
//
//   - v0.70 and v0.71 had the two lists of today (lib/edit-list.ts), so what waited still waits. Only their weigh-ins went by
//     other names (fixed-ids.ts).
//   - The versions before noted the time of each edit that waited, but for a new order: it waits with that. Of all else of their copy it is not
//     known what the server had, so that is written only where the server has nothing.
//   - Up to v0.65 the save was in several places, not written together. Where the notes are not of the same moment as the
//     copy, it goes on as one that was brought in while the server could not be asked: where the server has another version,
//     that one stands and this one is set aside. On a phone the copy was in a file as well: that is taken where the storage
//     has none, and where it is later it is kept beside the other, for the person to look at.
//
// What was deleted here and not sent yet may come back with some of these, and that is said.
import { isUnit, recordsIn, type Confirmed, type Times } from '../../lib/edit-list.ts'
import { dropFile, readFile } from '../../lib/save-file.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { keepToken } from '../../lib/remote.ts'
import { setAsideText } from '../../lib/set-aside.ts'
import type { Ctx } from './context.ts'
import { hasData } from './defaults.ts'
import { deletedDays, listsInFixedIds } from './fixed-ids.ts'
import { saveNow } from './save.ts'
import { ownBase } from './session.ts'
import { oldRecsShape, recsShape, withNumbers } from './shapes.ts'
import type { Doc, Recs, Save, Stash, Stashes } from './types.ts'
import { numberOf } from '@forklift/core/any-value'
import { t } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'
import * as z from 'zod/mini'

/** A save as it was read, not looked at yet (loading.ts). */
export type Raw = { [K in keyof Save]?: K extends 'S' | 'sync' ? unknown : Save[K] } & {
  /** How much of it could not be read, and was set aside. */
  aside?: number
}

export interface Standing {
  sync: Recs | null
  /** It does not say what of the copy was edited here: all of it counts as brought in. */
  brought: boolean
  /** Something was deleted here that the server may never hear of. */
  undone: boolean
}

/** Where a copy (`S`, just as it was saved) stood with the server. */
export function standing(sync: unknown, S: Doc): Standing {
  if (z.safeParse(recsShape, sync).success) return ofLists(sync as Recs, S)
  const old = z.safeParse(oldRecsShape, sync)
  return old.success ? ofNotes(old.data, S) : { sync: null, brought: false, undone: false }
}

const lastChange = (S: Doc) => numberOf(S._ts) || 1

/** What is read of a record's times beside `at`, which recsShape asks for. */
const withPlaces = <T extends Times>(map: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(map).map(([key, t]) => [key, withNumbers(t, ['ord', 'movedAt', 'brought'])]))

/** From v0.70 on. Until all was read once, some of its times were only the latest they could be: those say nothing. */
function ofLists(lists: Recs & { days?: object; before?: unknown }, S: Doc): Standing {
  const { days, before: _, ...was } = lists
  const r = { ...was, confirmed: withPlaces(was.confirmed), pending: withPlaces(was.pending) }
  const known = Object.keys(r.confirmed).filter(key => !r.confirmed[key]?.deleted)
  const sure = Object.entries(r.confirmed).filter(([, c]) => !(c as Confirmed & { guess?: true }).guess)
  const met = known.length > 0 && !sure.length ? { met: lastChange(S) } : {}
  return {
    sync: listsInFixedIds({ ...r, ...met, confirmed: Object.fromEntries(sure) }, S, known),
    brought: false,
    undone: !!days || deletedDays(r.pending, S, known)
  }
}

type Notes = z.output<typeof oldRecsShape>
function ofNotes({ owner = null, server, known, edits, torn }: Notes, S: Doc): Standing {
  const met: Recs = {
    owner,
    server,
    cursor: 0,
    start: null,
    read: 0,
    unit: edits?.['setting:unit'] ? unitChosen(S, edits['setting:unit'].at) : null,
    confirmed: {},
    pending: {},
    met: lastChange(S)
  }
  const names = Object.keys(known)
  const deleted = Object.values(edits ?? {}).some(e => !e.h)
  if (!edits || torn || !names.length) return { sync: met, brought: true, undone: !edits || deleted }
  const pending = waitedIn(edits, known, S)
  return {
    sync: listsInFixedIds({ ...met, pending }, S, names),
    brought: false,
    undone: deletedDays(pending, S, names)
  }
}

/** A backup or a reset has chosen the unit, or the switch was made without a connection. */
function unitChosen(S: Doc, at: number): Recs['unit'] {
  const set = S.unitSet as { convert?: boolean } | undefined
  return { unit: S.unit === 'lb' ? 'lb' : 'kg', convert: set?.convert !== false, at }
}

/** What waited, each with its time. What was moved had none of its own: it was no later than the last edit of the copy. */
function waitedIn(edits: NonNullable<Notes['edits']>, known: Notes['known'], S: Doc): Recs['pending'] {
  const times = Object.entries(edits).filter(([key]) => !isUnit(key))
  const pending: Recs['pending'] = Object.fromEntries(
    times.map(([key, { at, h }]) => [key, { at, ...(h ? {} : { deleted: true as const }) }])
  )
  const places = Object.entries(known).flatMap(([key, { o }]) => (o == null ? [] : [[key, { at: 0, ord: o }] as const]))
  for (const [key, { ord }] of recordsIn(S, { confirmed: Object.fromEntries(places), pending: {} })) {
    const was = known[key]?.o
    const moved = was != null && ord !== was
    if (ord === null || (!moved && !pending[key])) continue
    pending[key] = { ...(pending[key] ?? { at: 0 }), ord, movedAt: moved ? lastChange(S) : 0 }
  }
  return pending
}

// ---------------------------------------------------------------- up to v0.65

const COPY = 'gym_state_v1'
const KEPT = 'gym_stash'
const KEYS = [
  'gym_records',
  'gym_state_wid',
  'gym_user',
  'gym_owner',
  'gym_owner_name',
  'gym_guest',
  'gym_adopt',
  'gym_logout_owed',
  'gym_synced_at',
  'gym_clock_offset',
  'gym_dirty',
  'gym_sync',
  'gym_state_wids',
  'gym_state_owner',
  'gym_clock_heard',
  'gym_live_applied',
  'gym_widget_applied',
  KEPT,
  COPY // last: as long as it is there, the others may be
]
const [STATE, OWNER, STASHES, PAIRING] = [
  'opengym-state.json',
  'opengym-state-owner.json',
  'opengym-stash.json',
  'opengym-remote.json'
]

const asDoc = (text: string | null): Doc | null => {
  try {
    const v = JSON.parse(text ?? 'null') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Doc) : null
  } catch {
    return null
  }
}

/** Whether what those versions left is still there. */
export function isOldThere(): boolean {
  try {
    return [COPY, KEPT].some(key => localStorage.getItem(key) !== null)
  } catch {
    return false // storage blocked
  }
}

/** Its account is known, and nothing else of where it stood: there was no room for that. */
const notesLost = (owner: string, server: string | null) => ({ owner, server: server ?? '', known: {}, torn: true })

/** What they left in the storage; null when there is nothing. */
export function oldFromStorage(): Raw | null {
  if (!isOldThere()) return null
  const get = (key: string) => localStorage.getItem(key)
  const owner = get('gym_owner') ?? ''
  const notes = asDoc(get('gym_records'))
  const raw: Raw = {
    sync: notes ? { ...notes, torn: notes.wid !== get('gym_state_wid') } : owner && notesLost(owner, ownBase()),
    user: asDoc(get('gym_user')) as Save['user'],
    owner,
    ownerName: get('gym_owner_name') ?? '',
    guest: get('gym_guest') === '1',
    adopt: asDoc(get('gym_adopt')) as Save['adopt'],
    logoutOwed: get('gym_logout_owed') === '1',
    skew: Number(get('gym_clock_offset')) || 0
  }
  // One that cannot be read moves, where there is no room for two of it.
  const read = (key: string) => {
    const text = get(key)
    const doc = asDoc(text)
    if (!doc && text && text !== 'null' && setAsideText(text, owner, key)) raw.aside = (raw.aside ?? 0) + 1
    return doc
  }
  return Object.assign(raw, { S: read(COPY), stashes: read(KEPT) ?? {} })
}

/** The same on the phone, with its files. Rejects when one is there and cannot be read: nothing is given up then. */
export async function oldFromPhone(): Promise<Raw | null> {
  const [file, of, kept, pairing] = [
    await readOld(STATE),
    await readOld(OWNER),
    await readOld(STASHES),
    await readOld(PAIRING)
  ]
  const here = oldFromStorage()
  const unread = file ? null : await readFile(STATE)
  if (!here && !file && !kept && !pairing && !unread) return null
  const raw: Raw = here ?? {}
  if (unread && setAsideText(unread, raw.owner ?? '')) raw.aside = (raw.aside ?? 0) + 1
  const base = await takePairing(raw, pairing)
  raw.stashes = { ...(kept as Stashes | null), ...raw.stashes }
  if (here?.owner && localStorage.getItem('gym_records') === null) raw.sync = notesIn(of, raw, base)
  return file && (hasData(file) || file.active) ? withFile(raw, file, of) : raw
}

/** Its server, whose address this answers, and the account there. */
async function takePairing(raw: Raw, pairing: Doc | null): Promise<string> {
  raw.user ??= (pairing?.user ?? null) as Save['user']
  const base = typeof pairing?.base === 'string' ? pairing.base : ''
  if (!base) return ''
  raw.pairing = { base }
  if (typeof pairing?.token === 'string') await keepToken(pairing.token, base)
  return base
}

/** Where the storage had no room for the notes, they went into the file that says whose the copy is (`of`). */
function notesIn(of: Doc | null, { owner = '', S }: Raw, base: string): unknown {
  const its = [of, of?.before as Doc | null | undefined].find(
    x => x?.owner === owner && x.ts === (S as Doc | null)?._ts
  )
  return its?.sync ?? notesLost(owner, base)
}

/** `of`: whose the file is, by another one, and as of when. */
function withFile(raw: Raw, file: Doc, of: Doc | null): Raw {
  const S = raw.S as Partial<State> | null | undefined
  const base = raw.pairing?.base ?? ''
  const owner = of?.ts === file._ts && typeof of?.owner === 'string' ? of.owner : ''
  // Android may have thrown the storage away. The file is taken then, where it is known whose it is, or nobody ever was here.
  if (!S && owner && (raw.user?.id ?? owner) === owner)
    return {
      ...raw,
      S: file,
      user: raw.user ?? { id: owner },
      owner,
      sync: notesLost(owner, base)
    }
  if (!S && !owner && !raw.user && !base) return { ...raw, S: file }
  if (numberOf(S?._ts) >= numberOf(file._ts)) return raw
  return { ...raw, stashes: { ...raw.stashes, ['|' + OLD_FILE]: fromFile(file) } }
}

const OLD_FILE = 'device-old'
export const isOldFile = (e?: Stash) => e?.uid === OLD_FILE
/** Edited after the storage's, or nobody's. It goes into no account by itself. */
const fromFile = (file: Doc): Stash => ({
  server: null,
  uid: OLD_FILE,
  name: t('This phone, before the update'),
  at: Date.now(),
  state: file as unknown as State
})

/** One of the old files. The app may have been stopped as it was replaced: then the one beside it is the whole one. */
const readOld = async (name: string): Promise<Doc | null> =>
  asDoc(await readFile(name)) ?? asDoc(await readFile(name.replace(/\.json$/, '.next.json')))

/** The new save has all of it by now: the old one goes. */
export async function dropOld(ctx: Ctx): Promise<void> {
  if (!(await saveNow(ctx)) && !roomOfOld(ctx)) return
  try {
    if (MOBILE) for (const name of [STATE, OWNER, STASHES, PAIRING]) await dropFile(name)
    for (const key of KEYS) localStorage.removeItem(key)
  } catch {
    /* the next start tries again */
  }
}

// A browser may have no room for both. The new one takes that of the old then.
function roomOfOld(ctx: Ctx): boolean {
  if (MOBILE) return false
  const was = KEYS.map(key => [key, localStorage.getItem(key)] as const)
  for (const key of KEYS) localStorage.removeItem(key)
  void saveNow(ctx) // at once, in a browser
  if (!ctx.get().unsaved) return true
  for (const [key, text] of was) if (text !== null) localStorage.setItem(key, text)
  return false
}
