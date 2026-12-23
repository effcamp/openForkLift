import { useUI } from '../store/useUI.ts'
import { todayISO, uid } from '@forklift/core/format'
import { modeOf, isPerSide } from '@forklift/core/history'
import { t, tn } from '@forklift/core/i18n'
import { closeThenNav, navToWorkout } from '../lib/nav.ts'
import { refusalsFor } from '@forklift/core/session-targets'
import { MOBILE } from '../lib/mobile.ts'
import { loadHealth } from '../lib/health-sync.ts'
import { repeatSessionEntries } from '../lib/session-repeat.ts'
import { buildSessionEntry } from '@forklift/core/session-start'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.ts'
import { leadEntries, type Leftovers } from '../lib/leftovers.ts'
import { checkinMode, withForm, addAnswers, formOf, readForm } from '../lib/daily-form.ts'
import { sleepHoursOn } from '../lib/vitals.ts'
import DailyCheckin from '../components/DailyCheckin.tsx'
import { hasOpenSets } from '@forklift/core/cut-sets'
import type { Entry, ExCfg, Workout } from '@forklift/core/model'
import { S, ui, update, toast } from './shared.ts'

/* ============================ workout lifecycle ============================ */
// `routineIds` accepts `string | string[] | null` — `[r.id]` for one routine,
// `effectiveRoutineIds(...)` for today's planned session, `[]` / null for explicit freestyle.
// `opts.lead`: exercises a last session did not get to (lib/leftovers.ts, #985), done first.
/** What a start carries besides its routines: see startFlow and beginWorkout. */
export interface StartOpts {
  /** The daily-form check-in was shown already. */
  checked?: boolean
  lead?: Leftovers | null
  /** Short on time (sheets/ShortWorkout.tsx): the minutes picked. */
  short?: number
  /** An easy session (sheets/EasyWorkout.tsx). */
  easy?: boolean
  /** The session as it was left on one of those two sheets, in place of the planned one. */
  entries?: Entry[]
}
type RoutineIds = string | readonly string[] | null | undefined
export function startFlow(routineIds: RoutineIds, opts: StartOpts = {}) {
  // The daily check-in comes first (lib/daily-form.ts), only when it is switched on (Settings → Workout) and today has
  // no answer yet, from Home or an earlier start, and it was not put away for today.
  if (!opts.checked && checkinMode(S(), todayISO()) === 'ask') {
    dailyCheckinSheet(routineIds, opts)
    return
  }
  // No weigh-in before the session: the body weight comes from the scale (openScale through
  // Health Connect) or a weigh-in logged by hand, and core/bw-load.ts reads it from the log.
  beginWorkout(routineIds, null, opts)
}
function dailyCheckinSheet(routineIds: RoutineIds, opts: StartOpts) {
  const today = todayISO()
  // Last night's sleep from the phone's health store, when its vitals are read (lib/vitals.ts).
  const sleep = MOBILE
    ? loadHealth()
        .then(h => (h?.readVitals ? { hours: sleepHoursOn(h.vitals, today) } : null))
        .catch(() => null)
    : null
  const go = () => startFlow(routineIds, { ...opts, checked: true })
  ui().openSheet(close => (
    <DailyCheckin
      sleep={sleep}
      onDone={form => {
        close()
        if (readForm(form))
          update(s => {
            s.dayForm = withForm(s.dayForm, today, addAnswers(formOf(s, today), form))
          })
        go()
      }}
      onSkip={() => {
        close()
        update(s => {
          s.dailyFormDay = today
        })
        go()
      }}
    />
  ))
}
export function beginWorkout(
  routineIds: RoutineIds,
  bw: number | null,
  { lead = null, short, easy, entries: changed }: StartOpts = {}
) {
  const st = S()
  const built = buildCombinedEntries(st, routineIds)
  const { routineIds: rids, routines } = built
  // The leftovers keep their own routine's `rid`, so the history reads them back per routine;
  // the session stays today's (routineIds), so the plan and the queue count today only.
  const first = leadEntries(st, lead)
  const planned: Entry[] = changed ?? built.entries
  const entries = first.length ? [...first, ...planned] : planned
  update(s => {
    s.active = {
      id: uid(),
      d: todayISO(),
      start: Date.now(),
      // A session tracks its routines as a list; per-entry `rid` carries which one each
      // exercise came from. No top-level `excludeFromProgression` — per-entry `noProg` does it.
      routineIds: rids,
      name: routines.length
        ? deriveSessionName(routines.map(r => r.name))!
        : first.length
          ? deriveSessionName(lead!.routines.map(r => r.name))!
          : t('Freestyle'),
      bw: bw || null,
      // A short workout may open with the walk left out.
      cur: Math.max(0, entries.findIndex(hasOpenSets)),
      entries,
      ...(short ? { short } : {}),
      ...(easy ? { easy } : {})
      // Snapshot the layout at start so the header ⋮ can change it for this session only —
      // changing the saved default (Settings → Workout view) mid-session leaves it alone.
    }
  })
  useUI.getState().stopRest()
  navToWorkout()
  // Today's rows from a coach or planner that did not fit this routine (#972): said, not applied.
  const refused = refusalsFor(st, routines, todayISO(), { modeOf, isPerSide })
  const refusal = refused[0]
  if (refusal)
    toast(
      t('Today’s planned rows for {0} didn’t fit, so the routine’s own are up: {1}', refusal.routine, refusal.errors[0])
    )
}

// "Repeat today" (#58): a saved workout's exercises as a new freestyle session dated today, each
// seeded from what that workout logged (lib/session-repeat.ts).
export function repeatWorkout(w: Workout, close?: (() => void) | null) {
  const st = S()
  if (st.active) {
    toast(t('Finish the current workout first.'))
    return
  }
  const { entries, skipped } = repeatSessionEntries(st, w)
  if (!entries.length) {
    toast(t('Nothing to repeat. Its exercises no longer exist.'))
    return
  }
  const go = (bw: number | null) => {
    if (S().active) {
      toast(t('Finish the current workout first.'))
      return
    }
    update(s => {
      s.active = {
        id: uid(),
        d: todayISO(),
        start: Date.now(),
        routineIds: [],
        name: w.name || t('Freestyle'),
        bw: bw || null,
        cur: 0,
        entries
      }
    })
    useUI.getState().stopRest()
    if (close) closeThenNav(close, '/workout')
    else navToWorkout()
    if (skipped)
      toast(
        tn(
          '{0} exercise no longer exists and was left out.',
          '{0} exercises no longer exist and were left out.',
          skipped
        )
      )
  }
  go(null)
}

// A built session (components/SessionBuilder.tsx, lib/session-builder.ts) as a freestyle workout
// dated today: each exercise built the way one added to a running session is (buildSessionEntry),
// so it opens at last time's numbers, or the pick's own sets and reps for an exercise new to you.
export function startBuiltSession(
  cfgs: readonly (ExCfg & { id: string })[],
  name: string | null | undefined,
  close?: (() => void) | null
) {
  const st = S()
  if (st.active) {
    toast(t('Finish the current workout first.'))
    return
  }
  const go = (bw: number | null) => {
    if (S().active) {
      toast(t('Finish the current workout first.'))
      return
    }
    const now = S()
    const entries = cfgs.map(c => ({ id: c.id, ...buildSessionEntry(now, c.id, c, null) }))
    update(s => {
      s.active = {
        id: uid(),
        d: todayISO(),
        start: Date.now(),
        routineIds: [],
        name: name || t('Freestyle'),
        bw: bw || null,
        cur: 0,
        entries
      }
    })
    useUI.getState().stopRest()
    if (close) closeThenNav(close, '/workout')
    else navToWorkout()
  }
  go(null)
}
