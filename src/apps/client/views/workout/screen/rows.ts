// Taking a set or an exercise out of the open workout, putting it back, and copying it.
// The swipe, the set-number menu and the Undo on the toast all come through here, so a set is
// removed, put back and copied the same way whichever you used, and always through the store's
// normal update: the sync sees an ordinary edit (with its _rev/baseRev), never an old snapshot
// written back over newer state.
//
// Rows have no id of their own, so whatever points at a row by its index has to move with it:
// the running hold (its callback writes the seconds to a row) or its count-in, and the rest a set started
// (timer.forSet). Removing the set either one belongs to stops it first; Undo does not start it
// again. Rows above or below just shift.
import { noteCut } from '@forklift/core/cut-sets'
import { bringBack, replaceRows } from '@forklift/core/easy-session'
import { cleanupSg, copyRowAt, copySpanAt, insertRowAt, removeRowAt, setSpanAt } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import type { SetRow } from '@forklift/core/model'
import { isSameEntry } from '@forklift/core/routines'
import { isWarmupRow } from '@forklift/core/workout-model'
import { endAsking, useCircuit } from '../../../store/useCircuit.ts'
import { dropCountIn } from '../../../store/drop-count-in.ts'
import { useUI } from '../../../store/useUI.ts'
import { setNumberAt } from '../names.ts'
import { type Live, type LiveEntry, useLiveStore as useStore } from '../types.ts'

/** What Undo needs to put removed rows back (deleteActiveSet). */
interface UndoToken {
  activeId: string
  idx: number
  entry: Partial<LiveEntry>
  i: number
  rows?: SetRow[]
  row?: SetRow
  /** The exercise's cut sets before it (core/cut-sets.ts). */
  cut?: number
  /** Where its optional set stood among the others (core/easy-session.ts). */
  optionalAt?: number
}

/** The row a hold was started on. */
interface HoldRow {
  idx: number
  i: number
}

// The row a running hold will write to, which moves as rows above it come and go. `owner` names the hold.
let holdAt: (HoldRow & { owner: HoldRow }) | null = null
export const trackHold = (owner: HoldRow) => {
  holdAt = { owner, idx: owner.idx, i: owner.i }
}

/** The row this hold writes to now, and the end of tracking it. */
export const takeHold = (owner: HoldRow): number => {
  if (holdAt?.owner !== owner) return owner.i
  const { i } = holdAt
  holdAt = null
  return i
}
let flashSeq = 0
// UI state written from here and from effects; a test that stubs the UI store without setState
// simply does not see it.
export const setUI = (patch: Record<string, unknown>) => useUI.setState?.(patch)
/** Rows are about to come (`by` above 0) or go before row `from` of exercise `idx`: what points at a row moves along. */
export const shiftRowRefs = (idx: number, from: number, by: number) => {
  if (holdAt?.idx === idx && holdAt.i >= from) holdAt = { ...holdAt, i: holdAt.i + by }
  // The hold's saved owner (useUI.work.owner, what a reload brings it back to) moves with it.
  const wk = useUI.getState().work
  if (wk?.owner && wk.owner.idx === idx && wk.owner.i >= from)
    setUI({ work: { ...wk, owner: { ...wk.owner, i: wk.owner.i + by } } })
  const ci = useUI.getState().countIn
  if (ci?.owner.idx === idx && ci.owner.i >= from)
    setUI({ countIn: { ...ci, owner: { ...ci.owner, i: ci.owner.i + by } } })
  const rest = useUI.getState().timer
  if (rest?.forIdx === idx && rest.forSet != null && rest.forSet >= from)
    setUI({ timer: { ...rest, forSet: rest.forSet + by } })
}

// Stops the hold, its count-in and the rest that belong to these rows. True when one of them was still counting.
function stopTimersOf(idx: number, inSpan: (j: number | null | undefined) => boolean): boolean {
  const ui = useUI.getState()
  const owner = ui.work?.owner
  let stopped = false
  if (ui.work && ((holdAt?.idx === idx && inSpan(holdAt.i)) || (owner?.idx === idx && inSpan(owner.i)))) {
    holdAt = null
    ui.stopWork()
    stopped = true
  }
  if (ui.countIn?.owner.idx === idx && inSpan(ui.countIn.owner.i)) {
    ui.stopCountIn()
    stopped = true
  }
  const rest = ui.timer
  if (rest?.forIdx === idx && inSpan(rest.forSet)) {
    ui.stopRest()
    stopped = !rest.ready || stopped
  }
  return stopped
}

/** Stops the hold of exercise `idx`, whichever of its sets it is on. */
export function stopHoldOf(idx: number) {
  const ui = useUI.getState()
  if (!ui.work || (holdAt?.idx !== idx && ui.work.owner?.idx !== idx)) return
  holdAt = null
  ui.stopWork()
}

/** Puts the top set an easy session left to you back in its place, the rest as planned (core/easy-session.ts), with an Undo while nothing else
 *  happened to the exercise. */
export function doTopSet(idx: number) {
  const A = useStore.getState().S.active
  const e = A?.entries?.[idx]
  const waiting = e?.optional?.sets
  if (!e || !waiting?.[0]) return
  const back = bringBack(e)
  const at = back.sets.indexOf(waiting[0])
  const put = (now: LiveEntry, was: LiveEntry, by: number) => {
    const { active } = useStore.getState().S
    if (active?.id !== A.id || JSON.stringify(active.entries[idx]) !== JSON.stringify(was)) return
    useStore.getState().update((s: Live) => {
      s.active.entries[idx] = now
    })
    shiftRowRefs(idx, at, by)
    useUI.getState().rebookRest()
  }
  put(back, e, waiting.length)
  const many = waiting.length > 1
  // The lighter sets go by last time in an easy session, and by the plan again now.
  const rest = back.sets.filter(row => !waiting.includes(row))
  const msg = e.sets.some((row, i) => row.w !== rest[i]?.w)
    ? many
      ? t('Top sets are back in, the lighter sets as planned')
      : t('Top set is back in, the lighter sets as planned')
    : many
      ? t('Top sets are back in')
      : t('Top set is back in')
  useUI.getState().toast(msg, {
    action: t('Undo'),
    onAction: () => put(e, back, -waiting.length)
  })
}

/** Removes set `i` of active entry `idx`, with an Undo on the toast. In a live session one set
 *  always stays (removeRowAt); the editor of a saved workout may take them all. */
export function deleteActiveSet(idx: number, i: number, { editing = false } = {}) {
  const A = useStore.getState().S.active
  const e = A?.entries?.[idx]
  const row = e?.sets?.[i]
  if (!row) return false
  const ui = useUI.getState()
  // A timed per-side hold is an L row and an R row that read as one set: both go, and both come back.
  const [start, count] = setSpanAt(e.sets, i)
  if (!editing && e.sets.length <= count) {
    ui.toast(t('Keep at least one set, champ'))
    return false
  }
  const inSpan = (j: number | null | undefined) => j != null && j >= start && j < start + count
  const stopped = stopTimersOf(idx, inSpan)
  shiftRowRefs(idx, start + count, -count)
  const n = setNumberAt(e.sets, i)
  const warm = isWarmupRow(row)
  const token = {
    activeId: A.id,
    idx,
    entry: { id: e.id, place: e.place },
    i: start,
    rows: structuredClone(e.sets.slice(start, start + count)),
    ...(e.cut ? { cut: e.cut } : {}),
    ...(e.optional ? { optionalAt: e.optional.at } : {})
  }
  useStore.getState().update((s: Live) => {
    const en = s.active?.entries?.[idx]
    if (!en) return
    if (editing) {
      en.sets.splice(start, count)
      return
    }
    replaceRows(en, removeRowAt(en.sets, i))
    // A planned set taken off is one cut, not one missed.
    noteCut(en, token.rows)
  }, true)
  const msg = warm ? t('Warm-up gone.') : stopped ? t('Set {0} gone. Its timer stopped too.', n) : t('Set {0} gone.', n)
  ui.toast(msg, { action: t('Undo'), onAction: () => undoDeleteSet(token) })
  return true
}

/** Puts a removed set back exactly as it was, at its old place in the same exercise. If the
 *  exercise moved, it is found again; if it is gone, or the workout is, there is nothing to
 *  put it back into. */
export function undoDeleteSet(token: UndoToken) {
  const A = useStore.getState().S.active
  const ui = useUI.getState()
  const at =
    !A || A.id !== token.activeId
      ? -1
      : isSameEntry(A.entries[token.idx], token.entry)
        ? token.idx
        : A.entries.findIndex((en: LiveEntry) => isSameEntry(en, token.entry))
  if (at < 0) {
    ui.toast(t('Too late, that one’s gone'))
    return false
  }
  const rows = token.rows || [token.row]
  const i = Math.min(token.i, A.entries[at]!.sets.length)
  shiftRowRefs(at, i, rows.length)
  useStore.getState().update((s: Live) => {
    const en = s.active.entries[at]!
    const back = (rows as SetRow[]).reduce((acc: SetRow[], r: SetRow, k: number) => insertRowAt(acc, i + k, r), en.sets)
    replaceRows(en, back)
    if (en.optional && token.optionalAt != null) en.optional.at = token.optionalAt
    if (token.cut) en.cut = token.cut
    else delete en.cut
  }, true)
  setUI({ setFlash: { idx: at, i, id: ++flashSeq } })
  return true
}

/** "One more like this one": a copy of set `i` right below it (core/history.ts copyRowAt). */
export function copyActiveSet(idx: number, i: number) {
  const e = useStore.getState().S.active?.entries?.[idx]
  if (!e?.sets?.[i]) return false
  const { start, end } = copySpanAt(e.sets, i)
  shiftRowRefs(idx, end + 1, end - start + 1)
  useStore.getState().update((s: Live) => {
    const en = s.active?.entries?.[idx]
    if (en) replaceRows(en, copyRowAt(en.sets, i))
  }, true)
  setUI({ setFlash: { idx, i: end + 1, id: ++flashSeq } })
  useUI.getState().toast(t('Copied. One more like that one.'))
  return true
}

export function removeActiveExercise(idx: number) {
  endAsking(idx)
  // Clear the work callback before indexes can shift. This also protects a confirmation sheet
  // that was opened first and confirmed after a timed hold started.
  const countOn = dropCountIn()
  useUI.getState().stopWork()
  // A rest countdown belongs to the exercise whose set started it (timer.forIdx). Removing that
  // exercise ends the rest — there is nothing left to rest for. Removing any other exercise
  // keeps the countdown and only re-points it, so a pause you are in the middle of survives
  // tidying up the list.
  const rest = useUI.getState().timer
  if (rest?.forIdx === idx) useUI.getState().stopRest()
  else useUI.getState().shiftRestOwner(idx + 1, -1)
  useStore.getState().update((s: Live) => {
    if (!s.active || !Array.isArray(s.active.entries)) return
    if (idx < 0 || idx >= s.active.entries.length) return
    s.active.entries.splice(idx, 1)
    useCircuit.getState().follow(i => (i === idx ? -1 : i > idx ? i - 1 : i))
    cleanupSg(s.active.entries)
    if (idx < s.active.cur) s.active.cur--
    if (s.active.cur >= s.active.entries.length) s.active.cur = Math.max(0, s.active.entries.length - 1)
  }, true)
  countOn()
}
