// An exercise's own settings from its ⋯ menu: its rest, and the sheet with its sets, reps and progression.
// Both are this session's. The sheet can outlive the workout or the exercise it was opened for, so each
// looks again before it writes.
import { sessionHistory } from '@forklift/core/backfill'
import { inEntryUnit } from '@forklift/core/ex-unit'
import { exOr } from '@forklift/core/exercises'
import { isBw, modeOf } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import type { ExCfg, Routine, SetRow } from '@forklift/core/model'
import { defaultRest } from '@forklift/core/rest-defaults'
import { buildPlannedEntry, builtOutOfProgression, plannedConfigOf } from '@forklift/core/session-start'
import { ownExerciseRest } from '@forklift/core/supersetFlow'
import { isWarmupRow, WEIGHT_ORIGIN_MANUAL } from '@forklift/core/workout-model'
import { durationSheet } from '../../../components/DurationPicker.tsx'
import { fmtRest, REST_MAX, restStartValue } from '../../../lib/duration.ts'
import { easeAgain } from '../../../lib/easy-session.ts'
import { followSet } from '../../../lib/live-effort.ts'
import { exConfigSheet, menuSheet } from '../../../sheets.tsx'
import { dropCountIn } from '../../../store/drop-count-in.ts'
import type { Live, LiveEntry } from '../types.ts'
import { liveState, update } from './live.ts'

// An exercise's own rest, from its ⋯ menu: the default, no timer, or a time of its own, as on
// its settings sheet. Like everything edited on the exercise from inside the session it is this
// session's; the menu's Update routine offers to keep it.
export const openExerciseRest = (idx: number) => {
  const state = liveState()
  const entry = state.active?.entries?.[idx]
  if (!entry) return
  const activeId = state.active.id
  const entryId = entry.id
  // Cardio has no rest by default, so for it that is the same as no timer.
  const cardio = modeOf({ ...entry.target, id: entryId }) === 'cardio'
  const own = ownExerciseRest(entry.target) ?? (cardio ? 0 : null)
  const setRest = (sec: number | null) =>
    update((s: Live) => {
      const e = s.active?.id === activeId ? s.active.entries?.[idx] : null
      if (!e || e.id !== entryId) return
      const { restSec: _sec, restOff: _off, ...target } = e.target || {}
      e.target = sec == null ? target : sec > 0 ? { ...target, restSec: sec } : { ...target, restOff: true }
    })
  menuSheet({
    title: t('Rest for this exercise'),
    items: [
      !cardio && {
        icon: 'timer',
        label: t('Default ({0})', fmtRest(defaultRest(state, entryId, entry.target))),
        on: own == null,
        onClick: () => setRest(null)
      },
      { icon: 'pause', label: t('No timer'), on: own === 0, onClick: () => setRest(0) },
      // The picker opens on the rest that applies now (#735).
      {
        icon: 'clock',
        label: t('Pick a time'),
        on: own != null && own > 0,
        onClick: () =>
          durationSheet({
            title: t('Rest for this exercise'),
            value: restStartValue(own ?? 0, defaultRest(state, entryId, entry.target)),
            max: REST_MAX,
            off: t('No timer'),
            onDone: v => setRest(v > 0 ? v : 0)
          })
      }
    ]
  })
}

// A per-side set with one side ticked is logged work too, not a row to rebuild.
const logged = (x: SetRow) => x.done || x.sides?.L?.done || x.sides?.R?.done

// The weight typed for this workout, on the sheet now or the last time it was saved; undefined when the
// progression's stands. A pyramid has a weight per set (one for all on body weight), and body weight
// switched on is no weight typed.
function typedWeight(cfg: ExCfg & { id: string }, opened: ExCfg, e: LiveEntry): number | undefined {
  const weight = cfg.weight || 0
  const bw = isBw(cfg)
  if (modeOf(cfg) === 'cardio' || (cfg.pyramid?.length && !bw)) return undefined
  if (bw && !weight && !isBw({ ...opened, id: e.id })) return undefined
  return weight !== (opened.weight || 0) || e.plan?.typed ? weight : undefined
}

// The plan the sheet was saved with, for this entry.
function planFrom(cfg: ExCfg, opened: { weight?: number }, e: LiveEntry): ExCfg & { id: string } {
  const full: ExCfg & { id: string } = { ...cfg, id: e.id }
  // The weight the sheet showed is today's. Left as it was, it is not an edit of the plan's:
  // stamped as the plan, a later edit of the reps would restart from today's load as though
  // it had been typed in (nextPrescription), so the plan keeps its own.
  if ((cfg.weight || 0) === (opened.weight || 0) && e.planned?.weight != null) full.weight = e.planned.weight
  // A config without a set count keeps the rows the session already has.
  if (!((full.sets ?? 0) > 0)) full.sets = e.sets.filter((x: SetRow) => !isWarmupRow(x) && !x.backoff).length || 1
  return full
}

// The planned work sets that are left after the done ones. A done back-off set takes the place of a back-off set, also
// when it came before the top set (an easy session, whose top set waits); beyond their number each kind takes the other's.
function stillToDo(fresh: SetRow[], done: SetRow[]): SetRow[] {
  const count = (rows: SetRow[]): [number, number] => {
    const backoff = rows.filter(x => x.backoff).length
    return [rows.length - backoff, backoff]
  }
  const [tops, backoffs] = count(fresh)
  const [doneTops, doneBackoffs] = count(done)
  const over = (n: number): number => Math.max(0, n)
  return [
    ...fresh.filter(x => !x.backoff).slice(doneTops + over(doneBackoffs - backoffs)),
    ...fresh.filter(x => x.backoff).slice(doneBackoffs + over(doneTops - tops))
  ]
}

// The sheet edits sets, reps, weight and warm-ups as well as the rule — so the rows are
// rebuilt from the new config exactly the way the session start builds them (same reps
// source, same prescription, same stamped target, and in a workout logged into the past the
// same history from before its day), and only what you already logged is
// kept in place (done warm-ups first, then done work sets, then the fresh remainder).
// Without a prescription only in a routine kept out of progression: an exercise kept out
// by hand keeps its prescription, so its Undo leaves the numbers it should count at.
// A freestyle exercise (no routine) follows only a rule picked on it: without one it is
// rebuilt at the numbers the sheet was saved with, never at a linear step nobody picked (#910).
// A weight typed on the sheet is today's: the open sets get it, and the plan keeps its own.
function rebuild(s: Live, e: LiveEntry, full: ExCfg & { id: string }, typed: number | undefined) {
  const routine = s.routines.find((r: Routine) => r.id === e.rid)
  const built = buildPlannedEntry(sessionHistory(s), typed == null ? full : { ...full, weight: typed }, routine, {
    noProg: (!routine && !full.prog) || builtOutOfProgression(e, routine),
    weight: typed
  })
  const doneWarm = e.sets.filter(x => logged(x) && isWarmupRow(x))
  const doneWork = e.sets.filter(x => logged(x) && !isWarmupRow(x))
  const freshWarm = built.sets.filter(isWarmupRow)
  // With an RPE target a set that felt hard makes the open ones lighter, but not one set by hand.
  const byHand = typed != null && built.target.rpeTarget != null
  const freshWork = built.sets
    .filter((x: SetRow) => !isWarmupRow(x))
    .map(x => (byHand ? { ...x, weightOrigin: WEIGHT_ORIGIN_MANUAL } : x))
  e.target = built.target
  e.plan = built.plan
  e.planned = typed != null && e.planned ? { ...built.planned, weight: e.planned.weight } : built.planned
  if (built.carried) e.carried = true
  else delete e.carried
  e.sets = [...doneWarm, ...freshWarm.slice(doneWarm.length), ...doneWork, ...stillToDo(freshWork, doneWork)]
  easeAgain(s, e)
}

export function openProgressionSettings(idx: number) {
  const state = liveState()
  const entry = state.active?.entries?.[idx]
  if (!entry) return
  const activeId = state.active.id
  const entryId = entry.id
  const entryCount = state.active.entries.length
  // A combined session's entries each carry a `rid`; progression settings read from that
  // entry's own routine, not a session-wide one.
  const routine = state.routines.find((r: Routine) => r.id === entry.rid)
  // The sheet opens at the plan's sets and reps rather than today's prescription (see
  // plannedConfigOf), so saving it unchanged rebuilds the rows the entry already has.
  const opened = plannedConfigOf(entry)
  const save = (cfg: ExCfg) => {
    // Store updates clone the state tree. If this exact object is no longer at the captured
    // index, the list changed while the sheet was open; an id check alone cannot distinguish
    // duplicate occurrences of the same exercise, so fail closed before cloning again.
    // Every store write clones the tree (the bar-weight stepper inside this very sheet does
    // one), so object identity is useless here. Same workout, same list length and the same
    // exercise at the captured index is what "nothing shifted" means.
    const now = liveState().active
    if (now?.id !== activeId || now.entries?.length !== entryCount || now.entries?.[idx]?.id !== entryId) return
    // The rows are built anew, and may be no holds any more.
    const countOn = dropCountIn(idx)
    update((s: Live) => {
      const e = s.active?.id === activeId ? s.active.entries?.[idx] : null
      if (!e || e.id !== entryId) return
      rebuild(s, e, planFrom(cfg, opened as { weight?: number }, e), typedWeight({ ...cfg, id: e.id }, opened, e))
      inEntryUnit(s, idx, (en: LiveEntry) => followSet(s, en))
    })
    countOn()
  }
  exConfigSheet(exOr(entryId), opened, save, null, routine, null, null, undefined, {
    freestyle: routine ? false : 'edit',
    keepOnClose: true
  })
}
