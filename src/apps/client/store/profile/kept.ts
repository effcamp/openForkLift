import {
  allAgain,
  broughtIn,
  drop,
  isUnit,
  keyOf,
  recordsIn,
  sameData,
  takeRecords,
  timesOf,
  wasEdited,
  type TimedRecord
} from '../../lib/edit-list.ts'
import { countFood, dropFood, foodOwner, joinFood, sendFood, useFoodWaiting, whoseKey } from '../../lib/food-waiting.ts'
import { pendingRefCount } from '../../lib/media-owed.ts'
import { inNewDays } from '../../lib/new-days.ts'
import { readSave } from '../../lib/save-file.ts'
import { listSetAside } from '../../lib/set-aside.ts'
import { type Ctx } from './context.ts'
import { addTo, isWorthKeeping, oneRunning } from './adding.ts'
import { DEF, asState, clone } from './defaults.ts'
import { goWithDays, inFixedIds } from './fixed-ids.ts'
import { mended, standing } from './loading.ts'
import { oldMedia } from './move.ts'
import { owesOwn } from './owed.ts'
import { atAddress, isOwnCopy, loadRecs, recsOf } from './records.ts'
import { excuse } from './save-check.ts'
import { save, saveNow } from './save.ts'
import { say } from './say.ts'
import { persist } from './saving.ts'
import { currentSession, isCurrent, serverBase } from './session.ts'
import { LATER, checked, keepLost } from './set-aside.ts'
import {
  type KeptCopy,
  type LeaveResult,
  type Recs,
  type Save,
  type Session,
  type Stash,
  type Stashes,
  type Unsynced
} from './types.ts'
import { t } from '@forklift/core/i18n'
import { sanitizeAccent } from '@forklift/core/accent'
import { keptHashes } from '@forklift/core/media-refs'
import { type State } from '@forklift/core/model'
import { inUnitOf } from '@forklift/core/units'

/* The copies a sign-out or disconnect keeps, so that no change is ever lost silently: the whole save as it was, with
   where it stood with the server, for the account to go on from at its next sign-in here (applyStash). In the save
   (Device.stashes), beside the copy the sign-out empties, by server and account: '' for the server of a phone whose
   pairing was lost with its address. An account can have more than one, when it left again before it was in step. */
export function stashKey(server: string | null | undefined, uid: string) {
  return (server || '') + '|' + uid
}

/** All that is kept here, and this one. */
function withStash(all: Stashes, entry: Omit<Stash, 'at'>): Stashes {
  const key = stashKey(entry.server, entry.uid)
  // The time is what tells two of one account apart (keptChanges).
  const at = Math.max(Date.now(), ...Object.values(all).map(e => (Number(e?.at) || 0) + 1))
  return { ...all, [all[key] ? key + '|' + at : key]: { ...entry, at } }
}

function putStashes(ctx: Ctx, stashes: Stashes) {
  ctx.device = { ...ctx.device, stashes }
  ctx.set({ keptRev: ctx.get().keptRev + 1 })
  save(ctx)
}

function dropStashes(ctx: Ctx, keys: string[]) {
  putStashes(ctx, Object.fromEntries(Object.entries(ctx.device.stashes).filter(([key]) => !keys.includes(key))))
}

// A different account signing in on a copy whose session ended without a sign-out (it expired,
// was revoked, the server no longer knows the account) — or on a live one that still owes it or
// runs a workout: the copy goes, as it always has — it
// must not be pushed into the new account — but it is kept aside first, the way a forced
// sign-out keeps what it owed, for when that account comes back. Not only what it owed: a copy
// in step with a server that has since lost the account (rebuilt, the account deleted, the data
// directory gone) is the last one there is, and a workout running here never reached any server.
// A proper sign-out clears the owner first, so a shared device keeps nothing after one. Saved in
// one go with the empty copy setUser puts in its place. Kept changes can be saved as a backup file
// from Settings (keptState), to import into another profile.
//
// `own`: isOwnCopy, as it was before this sign-in.
export function keepForPrevious(ctx: Ctx, uid: string, { wasHeld, own }: { wasHeld: boolean; own: boolean }) {
  const { S, user } = ctx.get()
  // Still signed in: an account switch on a live session.
  const live = user?.id === uid
  // A copy still held for that account's sign-in question (an adoption another sign-in cut
  // short) is kept too, marked like withCopy marks one, to be asked about again.
  const held = live && wasHeld && isWorthKeeping(S)
  if (!held && !holdsMore(ctx, live)) return
  const copy = { state: S, sync: own ? recsOf(ctx, uid) : null }
  putStashes(ctx, withStash(ctx.device.stashes, stashEntry(serverBase(ctx), uid, nameOf(ctx, uid), copy, held)))
}

// Whether the copy here holds anything to keep for its account. With `onServer` (it is still signed
// in) its server has the copy, so only what it owes and a running workout are kept.
function holdsMore(ctx: Ctx, onServer: boolean) {
  const { S } = ctx.get()
  return !!S.active || pendingRefCount(S) > 0 || foodWaits() || owesOwn(ctx) || (!onServer && isWorthKeeping(S))
}

const foodWaits = () => useFoodWaiting.getState().count > 0

// The name comes from beside the owner when the account is no longer signed in here (its
// session ended), so the screens say whose changes these are rather than an id.
function nameOf(ctx: Ctx, uid: string) {
  const user = ctx.get().user
  const name = user?.id === uid ? user.name : ''
  return name || ctx.device.ownerName // '': the id then
}

/** A copy, and where it stood with the server; `sync` null when that is not known. */
interface Copy {
  state: State
  sync: Recs | null
}

/** A kept copy as this version of the app can read it, its check-ins in today's form. */
function readKept(ctx: Ctx, e: Stash): Copy {
  const { state, broken } = checked(ctx, e.state, 'kept')
  const { sync } = standing(e.sync, e.state, broken, { skew: ctx.clockSkew })
  const S = inFixedIds(asState(sanitizeAccent(Object.assign(clone(DEF), state))), e.state, sync)
  return { state: inNewDays(S), sync: sync && mended(S, sync, broken) }
}

type Synced = { state: State; sync: Recs }
/** Two copies of one account that each stood with its server, joined: of each record the later edit, with its times, so that
    the server weighs what waits in either. In the unit that was switched to last, and read whole again. What waited in one
    and loses to the other is kept aside. */
function joinCopies(ctx: Ctx, a: Synced, b: Synced): Synced {
  const lead = (b.sync.unit?.at ?? 0) > (a.sync.unit?.at ?? 0) ? b : a
  const unit = lead.sync.unit ?? { unit: lead.state.unit || 'kg', convert: true, at: 0 }
  const [mine, theirs] = [a, b].map(x => inUnitOf(x.state, { unit: unit.unit, unitSet: unit })) as [State, State]
  const r: Recs = { ...a.sync, unit: lead.sync.unit, cursor: 0, ...stillToTake(a.sync, b.sync) }
  allAgain(r) // so that each is weighed by its time
  // A time that is a guess is weighed against nothing but another guess: an edit is later, and whichever of two confirmed
  // versions the later is, the server will say.
  for (const key of Object.keys(b.sync.pending))
    if (isGuess(a.sync, key)) r.pending[key] = { ...r.pending[key], ...UNSURE }
  const all = recordsOf({ state: theirs, sync: b.sync })
  goWithDays(mine, r, all)
  const others = all.filter(x => !undecided(a.sync, b.sync, keyOf(x.kind, x.id)))
  const { S, lost } = takeRecords(mine, r, others, a.sync)
  const waited = new Set(joinWaiting(r, a.sync, b.sync))
  const now = recordsIn(S, r)
  for (const x of all) {
    const key = keyOf(x.kind, x.id)
    if (waited.has(key) && !sameData(x.data, now.get(key)?.data)) lost.push({ key, data: x.data })
  }
  const state = asState(Object.assign(clone(DEF), S))
  state.active = oneRunning(theirs, mine, lost)
  if (lost.length) keepLost(ctx, lost, LATER)
  state.unitSet = lead.state.unitSet // of the switch it went over by, for the next time it is joined
  state._ts = Math.max(Number(a.state._ts) || 0, Number(b.state._ts) || 0)
  return { state, sync: r }
}

/** What each of the two is still to do with what the server has. */
function stillToTake(a: Recs, b: Recs): Pick<Recs, 'reset' | 'days'> {
  const reset = Math.max(a.reset ?? 0, b.reset ?? 0)
  return { ...(reset ? { reset } : {}), ...(a.days || b.days ? { days: { ...a.days, ...b.days } } : {}) }
}

const UNSURE = { at: 0, movedAt: 0 }
const isGuess = (r: Recs, key: string) => !r.pending[key] && !!r.confirmed[key]?.guess
/** No telling which of the two has the later version of it: one of them guesses, and that one has not edited it, or neither
    has. */
const undecided = (a: Recs, b: Recs, key: string) =>
  !b.pending[key] && !!timesOf(a, key) && (a.pending[key] ? isGuess(b, key) : isGuess(a, key) !== isGuess(b, key))

/** What waits once the two are one (`r`): what waited in either and is the later there. Answers what waited in `b` and lost. */
function joinWaiting(r: Recs, a: Recs, b: Recs): string[] {
  const lost: string[] = []
  const pending = { ...r.pending }
  // What was confirmed waits only where the other copy has it older: a server put back since had lost it.
  for (const key of Object.keys(pending))
    if (!a.pending[key] && (!timesOf(b, key) || (!b.pending[key] && (isGuess(a, key) || isGuess(b, key)))))
      drop(pending, key)
  for (const [key, t] of Object.entries(b.pending)) {
    const now = timesOf(r, key) ?? t
    const was = b.confirmed[key]
    if (now.at !== t.at && !t.deleted && wasEdited(t, was)) lost.push(key)
    if (now.at !== t.at && now.movedAt !== t.movedAt) continue // later in the other
    pending[key] = { ...now, ...broughtIn(t) }
    if (was) r.confirmed[key] = was
    else drop(r.confirmed, key)
  }
  r.pending = pending
  return lost
}

/** All of a copy, as the server would answer it. */
function recordsOf({ state, sync }: Synced): TimedRecord[] {
  const here = recordsIn(state, sync)
  return Object.keys({ ...sync.confirmed, ...sync.pending }).flatMap(key => {
    const [t, l] = [timesOf(sync, key), here.get(key)]
    if (!t || isUnit(key) || (!l && !t.deleted)) return []
    const [kind, id] = [key.slice(0, key.indexOf(':')) as TimedRecord['kind'], key.slice(key.indexOf(':') + 1)]
    const at = { at: t.at, ord: t.ord ?? null, movedAt: t.movedAt ?? null }
    return [{ kind, id, ...at, deleted: !!t.deleted, data: l?.data, guess: isGuess(sync, key) }]
  })
}

// `adopt`: kept while a sign-in's question was open. A copy that was never this account's, added back
// like an answered "Add them" (applyStash), the account's settings and history first.
function stashEntry(server: string | null, uid: string, name: string, copy: Copy, adopt?: boolean): Omit<Stash, 'at'> {
  const { state, sync } = copy
  const more = { ...(adopt ? { adopt: true } : {}), ...(sync ? { sync } : {}) }
  return { server: server || null, uid, name, state: clone(state), ...more }
}

// What a sign-out or disconnect answers when something is owed: how many changes, and how many
// photos or videos, when there are any.
export function owedResult(left: Unsynced, extra: Partial<LeaveResult> = {}): LeaveResult {
  return {
    owed: true,
    count: left.count,
    ...(left.media ? { media: left.media } : {}),
    ...(left.food ? { food: left.food } : {}),
    ...extra
  }
}

/** What is kept here once all of this copy is as well. */
export function withCopy(ctx: Ctx): Stashes {
  const { user, S } = ctx.get()
  const { stashes } = ctx.device
  if (!user) return stashes
  const copy = { state: S, sync: isOwnCopy(ctx, user.id) ? recsOf(ctx, user.id) : null }
  return withStash(stashes, stashEntry(serverBase(ctx), user.id, user.name || '', copy, ctx.adoptHold))
}

// A workout running here is never on the server (a push leaves `active` out), so a sign-out
// with nothing owed used to wipe it. It is kept aside the way owed changes are, on its own:
// the rest of the copy is the server's already, and a shared device keeps no more of the
// account than it has to. It comes back on the next sign-in here as this account (applyStash), in the unit the
// profile has by then. Food that waits has its own lists; the entry says for whom, in Settings.
export function withActive(ctx: Ctx): Stashes {
  const { user, S } = ctx.get()
  const { stashes } = ctx.device
  if (!user || (!S.active && !foodWaits())) return stashes
  const { active, unit = 'kg', unitSet, exUnit } = S
  const state = asState({ ...clone(DEF), unit, unitSet, exUnit, active })
  return withStash(stashes, stashEntry(serverBase(ctx), user.id, user.name || '', { state, sync: null }))
}

// Back on the server and account a sign-out or disconnect left: each kept copy goes on from where it stood, as one that
// was only offline (goOn), so what was not sent goes out and nothing else of it. One that does not say where it stood
// (kept by an older version of the app, or before the account's own copy was there) is added to the copy here, like an
// answered "Add them" where it is one (`adopt`). It leaves in the same save that has it in this copy.
export async function applyStash(ctx: Ctx) {
  const { user } = ctx.get()
  if (!user || ctx.sandbox || ctx.adoptHold) return
  const tok = currentSession(ctx)
  const server = serverBase(ctx)
  const all = Object.entries(ctx.device.stashes)
    .filter((x): x is [string, Stash] => x[1]?.uid === user.id && (!x[1].server || x[1].server === server))
    .sort(([, a], [, b]) => a.at - b.at)
  let added = false
  for (const [key, e] of all) {
    const { state, sync } = readKept(ctx, e)
    const now = loadRecs(ctx)
    if (sync && sync.owner === now.owner) {
      if (!(await goOn(ctx, tok, key, e, { state, sync: atAddress(sync, now.server) }))) return
    } else if (ctx.device.stashes[key] === e) {
      addTo(ctx, state, { own: !e.adopt, now: true })
      dropStashes(ctx, [key])
      added = true
    }
  }
  if (added) await ctx.get().pushState()
}

/** Whether this is kept for the account signed in here, at another address of its server. */
const isElsewhere = (ctx: Ctx, e: Pick<KeptCopy, 'server' | 'uid'>) =>
  !!e.server && e.uid === ctx.get().user?.id && e.server !== serverBase(ctx)

/** Said after a sign-in: whether that server has moved here only the person knows (KeptChangesRows). */
export function tellKeptElsewhere(ctx: Ctx) {
  if (!Object.values(ctx.device.stashes).some(e => e && isElsewhere(ctx, e))) return
  say(() => t('Changes made here wait for your server’s old address. If it has moved, add them in Settings, Account.'))
}

/** The server that these changes are kept for is the one at the address here, says the person: they go on here, and so does
    the food that waits. False when nobody is signed in who could have them. */
export async function takeKept(ctx: Ctx, server: string | null, uid: string): Promise<boolean> {
  const here = serverBase(ctx)
  if (!here || ctx.adoptHold || !isElsewhere(ctx, { server, uid })) return false
  const [all, its] = [
    Object.entries(ctx.device.stashes),
    ([, e]: [string, Stash | undefined]) => e?.uid === uid && e.server === server
  ]
  const moved = all
    .filter(its)
    .flatMap(([, e]) => e ?? [])
    .sort((a, b) => a.at - b.at)
  const stay: Stashes = Object.fromEntries(all.filter(x => !its(x)))
  putStashes(
    ctx,
    moved.reduce((to, e) => withStash(to, { ...e, server: here }), stay)
  )
  joinFood(whoseKey(server, uid))
  await applyStash(ctx)
  await ctx.get().pushState()
  await sendFood()
  return true
}

// The kept copy in place of the one here, with where it stood with the server (#451), as if this device had only been
// offline: the sync brings what was changed elsewhere since, and the edits go out with their own times, for the
// server to weigh. What this copy holds that was not sent either goes along. False when it was not done, because
// this account was left meanwhile (or the tour shows a copy of its own).
async function goOn(ctx: Ctx, tok: Session, key: string, kept: Stash, { state, sync }: Synced): Promise<boolean> {
  // The answer of one on its way would land in another copy than it was asked for.
  while (ctx.syncing) await ctx.syncing
  if (!isCurrent(ctx, tok) || ctx.sandbox) return false
  if (ctx.device.stashes[key] !== kept) return true // added back meanwhile, or thrown away in Settings
  const joined = joinCopies(ctx, { state, sync }, { state: ctx.get().S, sync: loadRecs(ctx) })
  // An older version did not note which start of the server it had heard of, so this one cannot say what it lost since.
  if (!sync.start) allAgain(joined.sync, { sure: false })
  excuse(ctx, null)
  persist(ctx, joined.state, false, false)
  ctx.recs = joined.sync
  dropStashes(ctx, [key])
  await ctx.get().pullState()
  return isCurrent(ctx, tok)
}

// "Keep profile as is": what this device held before the sign-in leaves the screen, but not the
// device. It is kept aside like a kept change (its own key, never added back on its own) and can
// be saved as a backup file from Settings, in case the answer was the wrong one.
export function keepDeviceCopy(ctx: Ctx) {
  const uid = 'device-' + Date.now().toString(36)
  const name = t('This device, before signing in')
  const copy = { state: ctx.get().S, sync: null }
  putStashes(ctx, withStash(ctx.device.stashes, stashEntry(serverBase(ctx), uid, name, copy)))
}

export function keptChanges(ctx: Ctx): KeptCopy[] {
  return Object.values(ctx.device.stashes)
    .filter(e => e !== undefined)
    .map(({ server, uid, name, at }) => {
      const food = countFood(whoseKey(server, uid))
      const elsewhere = isElsewhere(ctx, { server, uid }) ? { elsewhere: true as const } : {}
      return { server: server || null, uid, name, at, ...(food ? { food } : {}), ...elsewhere }
    })
}

/** One of keptChanges, or without `at` the newest of that account. */
const findKept = (ctx: Ctx, server: string | null | undefined, uid: string, at?: number) =>
  Object.entries(ctx.device.stashes)
    .filter(([, e]) => e?.uid === uid && (e.server || '') === (server || '') && (at === undefined || e.at === at))
    .sort(([, a], [, b]) => (b?.at ?? 0) - (a?.at ?? 0))[0]

// A copy kept for an account, to save as a backup file.
export function keptState(ctx: Ctx, ...which: [server: string | null | undefined, uid: string, at?: number]) {
  return findKept(ctx, ...which)?.[1]?.state || null
}

// A copy kept for an account thrown away, from Settings (#1269): for a server that is not
// coming back, where "added back when it connects" never happens. Its photos and videos go
// with the next clean-up (savedMediaHashes no longer lists them). False if it is still there.
export async function dropKept(ctx: Ctx, ...which: [server: string | null | undefined, uid: string, at?: number]) {
  const [key, kept] = findKept(ctx, ...which) ?? []
  if (!key) return false
  dropStashes(ctx, [key])
  if (await saveNow(ctx)) {
    const whose = whoseKey(kept?.server, kept?.uid ?? '')
    if (whose !== foodOwner() && !keptChanges(ctx).some(k => whoseKey(k.server, k.uid) === whose)) dropFood(whose)
    return true
  }
  ctx.device = { ...ctx.device, stashes: { [key]: kept, ...ctx.device.stashes } }
  return false
}

const mediaOf = (S: unknown, stashes: Stashes) =>
  [S, ...Object.values(stashes).map(e => e?.state)].flatMap(one => [...keptHashes(one)])

/** Every photo and video file a restart may still ask for: of the copies kept aside, and of the save as it is on this
    device, which may be behind what is in memory. They stay for as long (lib/media-sync.ts localMediaGc, Reset
    everything). Rejects when the save cannot be read: nothing is to go then. */
export async function savedMediaHashes(ctx: Ctx) {
  if (ctx.saveDue || ctx.saving) await saveNow(ctx)
  // And those of a workout or an exercise that was set aside, which may yet be put back.
  const aside = listSetAside(ctx.device.owner).pieces.map(p => ({ workouts: [p.data], customEx: [p.data] }))
  const saved = JSON.parse((await readSave()) ?? '{}') as Partial<Save>
  return new Set([
    ...mediaOf(null, ctx.device.stashes),
    ...aside.flatMap(S => [...keptHashes(S)]),
    ...mediaOf(saved.S, saved.stashes ?? {}),
    ...(ctx.device.old ? await oldMedia() : [])
  ])
}
