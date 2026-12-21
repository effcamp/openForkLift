import { editsAfterMending } from '../../lib/edit-times.ts'
import { knownAfterMending, patchRecords, sentBeforeMending, strays, withNameless } from '../../lib/record-sync.ts'
import { checkProfile, checkRecords, type Broken } from '../../lib/saved-data.ts'
import { saveUnsaved, setAside, setAsideText } from '../../lib/set-aside.ts'
import { stateJson } from '../../lib/state-json.ts'
import { parseAs, readStored } from '../../lib/stored.ts'
import { DEF, asState, clone, freshState } from './defaults.ts'
import { KEY, RECORDS_KEY, OLD_SYNC_KEY, ownerNow, readWid, recsShape } from './storage.ts'
import { type Recs } from './types.ts'
import { sanitizeAccent } from '@forklift/core/accent'
import { type State } from '@forklift/core/model'

// How many pieces the start set aside, said once the app is up (tellSetAside).
let asideAtStart = 0
export function takeAsideAtStart(): number {
  const n = asideAtStart
  asideAtStart = 0
  return n
}

// What the sync knew at the start, when it was saved with an earlier copy than the one that is there (noteUntimed).
let behindAtStart: Pick<Recs, 'wid'> | null = null
// The same in step with the copy as it was mended, when storage had no room for it.
let unsavedAtStart: Recs | null = null
export function takeRecsAtStart() {
  const r = { behind: behindAtStart, unsaved: unsavedAtStart }
  behindAtStart = unsavedAtStart = null
  return r
}

// The saved copy as this device can read it (lib/saved-data.ts): a record that cannot be read is
// mended or left out, and kept as it was (lib/set-aside.ts).
export function loadState(): State {
  let raw: string | null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    return freshState()
  }
  let saved: unknown = null
  try {
    saved = JSON.parse(raw ?? 'null')
  } catch {
    /* cut short, or not ours: kept as text below */
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    if (raw && raw !== 'null' && setAsideText(raw, ownerNow(), KEY)) asideAtStart++
    forgetRecords()
    return freshState()
  }
  const { state, broken } = checkProfile(saved as Record<string, unknown>)
  const s = asState(sanitizeAccent(Object.assign(clone(DEF), state)))
  if (broken.length) asideAtStart += setAside(broken, 'device', ownerNow())
  return mendRecords(s, broken)
}

// With no copy to go by, what the server was known to hold says nothing about this one: compared
// with an empty copy, every record of it would go out as a deletion. Without it the next sync is a
// first pull, the server's records winning. A batch on its way may be the last of its edits.
export function forgetRecords() {
  try {
    const sent = (readStored(recsShape, RECORDS_KEY) as Recs | null)?.inflight?.filter(c => !c.deleted) ?? []
    const lost = sent.map(c => ({ key: c.kind + ':' + c.id, data: c.data, why: 'not sent', lost: true, gone: true }))
    if (lost.length) asideAtStart += setAside(lost, 'device', ownerNow())
    localStorage.removeItem(RECORDS_KEY)
    localStorage.removeItem(OLD_SYNC_KEY)
  } catch {
    /* storage blocked: nothing syncs from it either */
  }
}

/** A copy as it was mended (`mended`), with what was on its way of the records that lost something, and what the sync
    knows of it (`r`) in step with that: nothing left out is a deletion, and the next pull is of the whole profile.
    `stray`: its rows that lost their name, but still go by one (strays). */
export function recsAfterMending(mended: State, r: Recs, was: Broken[], stray?: string[]): { S: State; recs: Recs } {
  const broken = withNameless(mended, r, was, stray)
  const sent = sentBeforeMending(broken, r.inflight).filter(
    c =>
      !checkRecords([{ kind: c.kind, id: c.id, ord: null, data: c.data, deleted: false, version: 0, seq: 0 }]).broken
        .length
  )
  const S = sent.length ? asState(patchRecords(mended, sent, r.known)) : mended
  const restored = new Set(sent.map(c => c.kind + ':' + c.id))
  const known = broken.length ? knownAfterMending(S, r.known, broken, r.inflight, restored) : r.known
  const edits = r.edits && editsAfterMending(S, r.known, r.edits, broken, restored)
  return { S, recs: { ...r, known, edits, cursor: 0 } }
}

// The saved copy and what the sync knows, in step with the copy as it was mended. The records go
// first: stopped in between, the next start mends the same copy again and deletes nothing. The
// whole profile is pulled once, so that a record the server has in order comes back from there; and
// on every start while there is one this app could not read, since an update may have learned to.
export function mendRecords(mended: State, broken: Broken[]): State {
  let S = mended
  try {
    const held = localStorage.getItem(RECORDS_KEY)
    const r = parseAs(recsShape, held) as Recs | null
    if (held && !r) forgetRecords()
    const inStep = r && mendedWith(mended, r, broken)
    if (inStep) {
      S = inStep.S
      if (!saveMended(inStep.recs)) return S
    }
    if (broken.length || S !== mended) saveMendedCopy(S)
  } catch {
    /* storage refused: the copy in memory is the mended one, and the next save tries again */
  }
  return S
}

// The copy with what the sync knows, where that is this account's and one of the two has something to mend.
function mendedWith(mended: State, r: Recs, broken: Broken[]) {
  if (r.wid !== readWid()) behindAtStart = { wid: r.wid }
  if (r.owner !== ownerNow()) return null
  const stray = strays(mended, r, broken)
  if (!broken.length && !stray.length && !Object.values(r.known).some(k => k.unread)) return null
  const out = recsAfterMending(mended, { ...r, edits: r.edits ?? {} }, broken, stray)
  if (r.edits) return out
  // From before edits had times: the others get theirs at the first edit or sync (noteUntimed).
  if (Object.keys(out.recs.edits ?? {}).length) behindAtStart = { wid: r.wid }
  else delete out.recs.edits
  return out
}

function saveMendedCopy(S: State) {
  const was = localStorage.getItem(KEY)
  localStorage.setItem(KEY, stateJson(S))
  // A smaller copy may have made the room. If not, the copy as it was is the only place the
  // originals are kept: it stays there until the next change is saved (tellSetAside says so).
  if (!saveUnsaved() && was) localStorage.setItem(KEY, was)
}

// Refused, it makes way when it holds nothing the server has not settled, as in giveRoom: the next sync is a first pull
// then. Or it is kept in memory, and the copy as it was stays beside what storage has: the next start mends it again.
function saveMended(recs: Recs): boolean {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(recs))
    return true
  } catch {
    if (!behindAtStart && recs.edits && !Object.keys(recs.edits).length && !recs.inflight) {
      localStorage.removeItem(RECORDS_KEY)
      return true
    }
    unsavedAtStart = recs
    return false
  }
}
