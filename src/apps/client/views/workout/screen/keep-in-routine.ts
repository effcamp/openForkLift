// What the session says about its routine: keeping a warm-up, a rest or a note in it, and whether this
// workout counts for progression.
import { fmtRest } from '../../../lib/duration.ts'
import { setEntryNoProg, sessionNoProg, setSessionNoProg } from '../../../lib/session-noprog.ts'
import { bringBack } from '@forklift/core/easy-session'
import { shownWeight } from '@forklift/core/ex-unit'
import { barFloor } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import type { Routine } from '@forklift/core/model'
import { defaultRest } from '@forklift/core/rest-defaults'
import {
  keepOwnWarmups,
  keepsWeights,
  ownWarmupsChange,
  routineChangesFromEntry,
  routineSlotIndex,
  updateRoutineFromEntry
} from '@forklift/core/routines'
import { ownRowsLine } from '@forklift/core/warmup-ramp'
import { isWarmupRow } from '@forklift/core/workout-model'
import { confirmSheet } from '../../../sheets.tsx'
import type { Live, LiveEntry } from '../types.ts'
import { toast, update } from './live.ts'
import type { Session } from './session.ts'

// "Don't count for progression" from an exercise's ⋯ menu (Discord, asierlama: an injury day).
// It stamps the entry's `noProg`, the flag a deload routine freezes onto its entries: the saved
// workout keeps it (finish-workout.ts), and the next prescription and "last time" read past
// this entry (history.ts entryExcluded). This exercise, this session; the routine is untouched.
// Unlike a deload's, its rows keep the prescription through any rebuild (builtOutOfProgression),
// so switching it off again leaves the numbers this session should count at. Counting one
// exercise again also ends "the whole workout" from the header ⋮ (lib/session-noprog.ts).
export const setNoProg = (idx: number, on: boolean) => update((s: Live) => setEntryNoProg(s.active, idx, on))
// A deload or rehab routine keeps its own exercises out (RoutineEdit). That is the routine's
// setting, so its entries get the marker but no switch.
export const routineKeepsOut = (S: Live, e: LiveEntry) =>
  !!e?.rid && S.routines.some((r: Routine) => r.id === e.rid && r.excludeFromProgression === true)
// The same for the whole session from the header ⋮ (Discord, asierlama: "exclude the current
// workout" on an injury day): every exercise gets the marker, and one added later joins them.
// Absent when a deload or rehab routine already keeps every exercise out, since nothing is left
// for the switch to change. Off counts them all again, apart from those.
export const noProgSwitchable = ({ S, A }: Session) =>
  !A.entries.length || A.entries.some((e: LiveEntry) => !routineKeepsOut(S, e))
export const toggleSessionNoProg = () =>
  update((s: Live) => setSessionNoProg(s.active, !sessionNoProg(s.active), e => routineKeepsOut(s, e as LiveEntry)))

const routineOf = ({ S, A, editing }: Session, idx: number): Routine | undefined => {
  const rid = editing ? null : A.entries[idx]?.rid
  return rid ? S.routines.find((r: Routine) => r.id === rid) : undefined
}

// Warm-ups are kept as a share of the first work weight: in an easy session that is still the top set they lead up to.
const asPlanned = (entries: LiveEntry[]): LiveEntry[] => entries.map(e => bringBack(e))

// The sheet can outlive the workout, or the exercise at this index: fail closed.
const sameEntry = (s: Live, { A }: Session, idx: number) => {
  const now = s.active?.id === A.id ? s.active.entries?.[idx] : undefined
  const was = A.entries[idx]
  return !!now && now.id === was?.id && now.place?.nth === was.place?.nth
}
// Warm-ups added in the session, and the rest or note edited on the exercise's settings sheet
// from inside it, belong to this session only: the routine is the plan, and finishing never
// edits it (lib/session-routines.ts). This is the explicit way to keep them — an item in the
// exercise's ⋯ menu, there only while the routine's slot says something else than the session
// did. Sets, reps and weight are not part of it (routineChangesFromEntry).
type Change = NonNullable<ReturnType<typeof routineChangesFromEntry>>['changes'][number]
function changeText(S: Live, entry: LiveEntry | undefined, c: Change): string {
  // A rest reads as the picker shows it: "3:00", and 0 (no rest of its own) as the default.
  const rest = (v: unknown) =>
    Number(v) > 0
      ? fmtRest(v)
      : Number(v) < 0
        ? t('No timer')
        : t('Default ({0})', fmtRest(defaultRest(S, entry?.id, entry?.target)))
  if (c.key === 'note') return t('Note')
  if (c.key === 'warmupSets') return t('Warm-up sets') + ' ' + c.from + ' → ' + c.to
  if (c.key !== 'warmupRows') return t('Rest') + ' ' + rest(c.from) + ' → ' + rest(c.to)
  const rows = c.to.map(r => (r.w === undefined ? r : { ...r, w: shownWeight(S, entry?.id, r.w) }))
  return t('Warm-ups') + ' → ' + ownRowsLine(rows, t('Bar'))
}

export function routineUpdateFor(w: Session, idx: number) {
  const { S, A } = w
  const entryId = A.entries[idx]!.id
  const routine = routineOf(w, idx)
  const found = routine ? routineChangesFromEntry(routine, asPlanned(A.entries), idx, barFloor(S, entryId)) : null
  if (!routine || !found) return null
  const apply = () => {
    let applied = null
    update((s: Live) => {
      const target = s.routines.find((r: Routine) => r.id === routine.id)
      if (!target || !sameEntry(s, w, idx)) return
      applied = updateRoutineFromEntry(target, asPlanned(s.active.entries), idx, barFloor(s, entryId))
    })
    if (applied) toast(t('Routine updated'))
  }
  return {
    sub: found.changes.map(c => changeText(S, A.entries[idx], c)).join(' · '),
    run: () =>
      confirmSheet({
        title: t('Update “{0}”?', routine.name),
        message: t(
          'Copy this exercise’s warm-up sets, and the rest and note from its Exercise settings, into the routine. A note added for today stays with this workout. Your workout history is kept.'
        ),
        confirmText: t('Update routine'),
        onConfirm: apply
      })
  }
}

/** The slot's warm-ups are kept as the weights they are. */
export function keptAsWeights({ S, A }: Session, idx: number): boolean {
  const routine = S.routines.find((r: Routine) => r.id === A.entries[idx]?.rid)
  return keepsWeights(routine?.ex[routineSlotIndex(routine, A.entries, idx)])
}

// "Keep these warm-ups" (#525): the rows on screen become the routine slot's own block, as a
// share of today's first work weight. Only on a planned exercise with warm-ups to keep.
export function keepWarmupsFor(w: Session, idx: number): (() => void) | null {
  const { S, A } = w
  const entry = A.entries[idx]!
  const routine = routineOf(w, idx)
  if (!routine || !(entry.sets || []).some(isWarmupRow)) return null
  const at = routineSlotIndex(routine, A.entries, idx)
  if (at < 0) return null
  const rows = ownWarmupsChange(routine.ex[at], bringBack(entry), barFloor(S, entry.id), { force: true })
  if (!rows) return null
  const asWeights = keepsWeights(routine.ex[at])
  return () => {
    let kept = false
    update((s: Live) => {
      const target = s.routines.find((r: Routine) => r.id === routine.id)
      if (!target || !sameEntry(s, w, idx)) return
      const slot = target.ex[routineSlotIndex(target, s.active.entries, idx)]
      if (!slot) return
      keepOwnWarmups(slot, rows)
      kept = true
    })
    if (!kept) return
    toast(
      asWeights
        ? t('Kept. Same warm-ups next time, at these weights.')
        : t('Kept. Same warm-ups next time, scaled to your work weight.')
    )
  }
}
