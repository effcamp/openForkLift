// The save of an earlier version of the app (up to v0.65), read once, when there is none of this version yet. It was
// in two places: the WebView's storage, a key for each part, and on the phone a file beside it, which could be the
// later of the two. What is here says which one counts, and of what the sync knew what goes with it. The old one stays
// as it is until this version has synced completely (letGoOfOld): a start that does not get to its end begins again
// from it. It goes with step 9 of #502, once no phone can still have one.
import { readFile, dropFile } from '../../lib/save-file.ts'
import { keepToken } from '../../lib/remote.ts'
import { type Broken } from '../../lib/saved-data.ts'
import { setAside, setAsideText } from '../../lib/set-aside.ts'
import { parseAs } from '../../lib/stored.ts'
import { type Ctx } from './context.ts'
import { hasData } from './defaults.ts'
import { mendFile } from './move-mend.ts'
import type { OldRecs } from './old-recs.ts'
import { MOBILE } from '../../lib/mobile.ts'
import { save, saveNow } from './save.ts'
import { adoptShape, oldRecsShape, userShape } from './shapes.ts'
import { type AdoptMark, type Save, type Stashes, type User } from './types.ts'
import { type State } from '@forklift/core/model'
import { keptHashes } from '@forklift/core/media-refs'

/** A save as it was read, not looked at yet (loading.ts). `untimed`: some of its edits may have no time. */
export type Raw = { [K in keyof Save]?: K extends 'S' | 'sync' ? unknown : Save[K] } & {
  untimed?: boolean
  /** How much of it could not be read, and was set aside. */
  aside?: number
  /** What of it was left out already. */
  left?: Broken[]
}

const COPY = 'gym_state_v1'
const KEYS = {
  recs: 'gym_records',
  wid: 'gym_state_wid',
  user: 'gym_user',
  owner: 'gym_owner',
  ownerName: 'gym_owner_name',
  guest: 'gym_guest',
  adopt: 'gym_adopt',
  stashes: 'gym_stash',
  logoutOwed: 'gym_logout_owed',
  lastSynced: 'gym_synced_at',
  skew: 'gym_clock_offset'
}
// Nothing reads the last ones any more.
const ALL_KEYS = [
  COPY,
  ...Object.values(KEYS),
  'gym_dirty',
  'gym_sync',
  'gym_state_wids',
  'gym_state_owner',
  'gym_clock_heard'
]
const STATE = 'opengym-state.json'
const OWNER = 'opengym-state-owner.json'
const STASHES = 'opengym-stash.json'
const PAIRING = 'opengym-remote.json'

const aside = (raw: Raw, n: number) => void (raw.aside = (raw.aside ?? 0) + n)

type Doc = Record<string, unknown>
const asDoc = (text: string | null): Doc | null => {
  try {
    const v = JSON.parse(text ?? 'null') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Doc) : null
  } catch {
    return null
  }
}

/** What an earlier version left in the storage; null when there is nothing. */
export function oldFromStorage(): Raw | null {
  const get = (key: string) => localStorage.getItem(key)
  if (!ALL_KEYS.some(key => get(key) !== null)) return null
  const owner = get(KEYS.owner) ?? ''
  const raw: Raw = {
    user: parseAs(userShape, get(KEYS.user)),
    owner,
    ownerName: get(KEYS.ownerName) ?? '',
    guest: get(KEYS.guest) === '1',
    adopt: parseAs(adoptShape, get(KEYS.adopt)) as AdoptMark | null,
    logoutOwed: get(KEYS.logoutOwed) === '1',
    lastSynced: Number(get(KEYS.lastSynced)) || 0,
    skew: Number(get(KEYS.skew)) || 0,
    old: true
  }
  // One that cannot be read moves, where there is no room for two of it.
  const read = (key: string) => {
    const text = get(key)
    const doc = asDoc(text)
    if (!doc && text && text !== 'null' && setAsideText(text, owner, key)) aside(raw, 1)
    return doc
  }
  raw.stashes = (read(KEYS.stashes) ?? {}) as Stashes
  raw.S = read(COPY)
  const recs = asDoc(get(KEYS.recs))
  raw.sync = recs
  // It was saved after the copy and names the one it goes with: that one may hold edits it has no time of.
  raw.untimed = !recs?.edits || recs.wid !== get(KEYS.wid)
  return raw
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
  if (!here && ![file, of, kept, pairing].some(f => f.text)) return null
  const raw: Raw = here ?? { old: true }
  if (pairing.doc?.mode === 'remote') await takePairing(raw, pairing.doc)
  for (const [key, e] of Object.entries((kept.doc ?? {}) as Stashes))
    if (!(Number(raw.stashes?.[key]?.at) > Number(e?.at))) raw.stashes = { ...raw.stashes, [key]: e }
  if (file.doc) takeFile(raw, file.doc, of.doc)
  else if (file.text && setAsideText(file.text, raw.user?.id || raw.owner || '')) aside(raw, 1)
  return raw
}

async function takePairing(raw: Raw, { base, user, token }: { base?: string; user?: User; token?: string }) {
  if (base) raw.pairing = { base }
  if (token && base) await keepToken(token, base)
  // The account's name may have gone along with the WebView's storage.
  raw.user ??= user ?? null
}

/** One of the old files. The app may have been stopped as it was replaced: then the one beside it is the whole one. */
async function readOld(name: string): Promise<{ doc: Doc | null; text: string | null }> {
  const text = await readFile(name)
  const doc = asDoc(text)
  if (doc) return { doc, text }
  const next = asDoc(await readFile(name.replace(/\.json$/, '.next.json')))
  return { doc: next, text: next ? 'read' : text }
}

/** The file's copy, where it counts for more than the one in the storage: that one is older, or was evicted. */
function takeFile(raw: Raw, file: Doc, of: Doc | null) {
  const saved = file as Partial<State>
  const here = (raw.S ?? {}) as Partial<State>
  const newer = (Number(saved._ts) || 0) > (Number(here._ts) || 0)
  const same = saved._ts === here._ts
  if (raw.user) {
    // Of the same time it counts when the storage had no room for what the sync knew: that is with the file then.
    if (newer || (same && !raw.sync)) takeAccounts(raw, raw.user.id, file, of)
    return
  }
  if (hasData(here) && (!hasData(saved) || (!newer && !same))) return
  if (raw.owner) return // of an account that is not signed in: its own copy is the one in the storage
  raw.S = mendedFrom(raw, file)?.S ?? file
  raw.sync = null
}

/** The same, later than the storage's, of the account that is signed in. */
function takeAccounts(raw: Raw, who: string, file: Doc, of: Doc | null) {
  // An emptied one (a sign-out leaves it) carries the time it was emptied at, later than any copy that was only pulled
  // since. Taken, it would delete all that the server has (#502). A new account's first workout is still taken.
  if (!hasData(file) && (hasData(raw.S ?? {}) || !file.active)) return
  const named = namedFor(raw, who, file, of)
  if (!named) return
  raw.owner = who
  const mended = mendedFrom(raw, file)
  const base = raw.pairing?.base
  const known = recsIn(named.sync)
  if (!mended && known?.owner === who && (!base || known.server === base)) {
    // What the sync knew of it, when the storage had no room for that.
    raw.sync = known
    raw.untimed = !known.edits
  } else {
    // What differs from the server was edited here, no later than the copy says.
    if (!raw.S) raw.sync = null
    raw.untimed = true
  }
  raw.left = mended?.left
  raw.S = mended?.S ?? file
}
/** What the owner file says of it, when it is this account's. */
function namedFor(raw: Raw, who: string, file: Partial<State>, of: Doc | null): Named | null {
  if (raw.owner && raw.owner !== who) return null
  const named = ownerOf(of, file)
  if (named) return named.owner === who ? named : null
  // Stopped before it was written whose it is: not to be taken for this account's, nor to be thrown away.
  const here = raw.S as Partial<State> | null
  if (file._ts !== here?._ts && setAsideText(JSON.stringify(file), who)) aside(raw, 1)
  return null
}
const recsIn = (v: unknown) => parseAs(oldRecsShape, JSON.stringify(v ?? null)) as OldRecs | null

/** The file with what cannot be read in it taken from the storage; null where there is nothing to mend, or nothing to
    mend it with (loading.ts does what it can then). */
function mendedFrom(raw: Raw, file: Doc) {
  const mended = raw.S ? mendFile(file, raw.S as Doc, recsIn(raw.sync)?.known ?? {}) : null
  if (mended) aside(raw, setAside(mended.broken, 'file', raw.user?.id ?? ''))
  return mended
}

interface Named {
  owner?: unknown
  ts?: unknown
  sync?: unknown
  before?: Named | null
}
/** Which of the copies the owner file names the file holds; null for none, and then it is nobody's. */
function ownerOf(of: Named | null, file: Partial<State>): Named | null {
  const [copy, other] = [of, of?.before].filter(c => c?.ts === (Number(file._ts) || 0))
  if (!copy || !other) return copy ?? null
  // Both have this time: what the sync knew of one is not taken for the other's.
  return other.owner === copy.owner ? { owner: copy.owner } : null
}

/** The device and the server hold the same now, and the new save has it all: the old one goes. */
export async function letGoOfOld(ctx: Ctx): Promise<void> {
  if (!ctx.device.old || ctx.dropping) return
  ctx.dropping = true
  try {
    if (!(await saveNow(ctx)) && !roomOfOld(ctx)) return
    await dropOld()
    ctx.device = { ...ctx.device, old: false }
    save(ctx)
  } catch {
    /* the next sync tries again */
  } finally {
    ctx.dropping = false
  }
}

// A browser may have no room for both. All is on the server by now, so the new one takes the room of the old.
function roomOfOld(ctx: Ctx): boolean {
  if (MOBILE) return false
  const was = ALL_KEYS.map(key => [key, localStorage.getItem(key)] as const)
  for (const [key] of was) localStorage.removeItem(key)
  void saveNow(ctx) // at once, in a browser
  if (!ctx.get().unsaved) return true
  for (const [key, text] of was) if (text !== null) localStorage.setItem(key, text)
  return false
}

export async function dropOld(): Promise<void> {
  // The last two: which taps of the notification and the widget were in it, which the save says now (Save.taken).
  for (const key of [...ALL_KEYS, 'gym_live_applied', 'gym_widget_applied']) localStorage.removeItem(key)
  if (MOBILE) for (const name of [STATE, OWNER, STASHES, PAIRING]) await dropFile(name)
}

/** The photos and videos the old save refers to, while it is there. */
export async function oldMedia(): Promise<string[]> {
  const docs = [asDoc(localStorage.getItem(COPY)), asDoc(localStorage.getItem(KEYS.stashes))]
  if (MOBILE) docs.push((await readOld(STATE)).doc, (await readOld(STASHES)).doc)
  return docs.flatMap(doc => mediaIn(doc))
}
/** Those of a copy, or of the copies in a list of kept ones. */
const mediaIn = (doc: Doc | null) =>
  doc ? [doc, ...Object.values(doc as Stashes).map(e => e?.state)].flatMap(S => [...keptHashes(S)]) : []
