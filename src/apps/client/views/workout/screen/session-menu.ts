// The header ⋯, in groups: the settings you change at the gym first (their own sheet, the same
// values as Settings), then what you do to this workout most: cut it to the time you have left
// (sheets/ShortWorkout.tsx), make the rest easy (sheets/EasyWorkout.tsx), add an exercise, write the session note, open or fold the exercises.
// Adding a whole routine, renaming and keeping the session out of progression are once-in-a-while
// and fold under More (v1.4.4). Nothing in it throws the session away: that is the Finish sheet's (#751).
import { hasOpenSets } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import { canPause, isPaused, pauseWorkout, resumeWorkout } from '@forklift/core/workout-pause'
import { restSummary } from '../../../components/RestRows.tsx'
import { workoutSettingsSheet } from '../../../components/WorkoutSettingsSheet.tsx'
import { activeGym, gymLabel } from '../../../lib/gym-inventory.ts'
import { canMakeEasy } from '../../../lib/easy-session.ts'
import { sessionNoProg } from '../../../lib/session-noprog.ts'
import {
  addRoutineToSessionSheet,
  makeRestEasy,
  menuSheet,
  renameWorkoutSheet,
  sessionNoteSheet,
  shortenWorkoutSheet
} from '../../../sheets.tsx'
import { useUI } from '../../../store/useUI.ts'
import type { Live } from '../types.ts'
import { addExercise } from './add-exercise.ts'
import { askMarkAllDone, markAllDone, setsLeft } from './finish.ts'
import type { Flow } from './flow.ts'
import { gymSwitchable, openGymMenu } from './gym.ts'
import { noProgSwitchable, toggleSessionNoProg } from './keep-in-routine.ts'
import { liveState, update } from './live.ts'
import type { Session } from './session.ts'
import type { Folding } from './use-folding.ts'

// Pause (#976, core/workout-pause.ts): the workout clock stops, and so do the rest, a hold and its
// count-in with their alerts. Resume picks them all up where they stood.
export const togglePause = () => {
  const ui = useUI.getState()
  if (isPaused(liveState().active)) {
    update((s: Live) => {
      if (s.active) resumeWorkout(s.active)
    })
    ui.resumeAuto()
  } else {
    update((s: Live) => {
      if (s.active) pauseWorkout(s.active)
    })
    ui.pauseAuto()
  }
}

const settings = ({ S }: Session) => ({
  icon: 'gear',
  accent: true,
  chevron: true,
  label: t('Workout settings'),
  sub: [restSummary(S), S.sound ? t('Sound') : t('Silent')].join(' · '),
  onClick: workoutSettingsSheet
})

const pause = ({ paused }: Session) => ({
  icon: paused ? 'play' : 'pause',
  label: paused ? t('Resume workout') : t('Pause workout'),
  sub: paused ? undefined : t('The clock and the rest wait for you'),
  onClick: togglePause
})

const foldAll = ({ units, unitKeys, cur }: Session, { folded, setOpen }: Folding) => ({
  icon: folded.length ? 'chevronDown' : 'minimize',
  label: folded.length ? t('Open all exercises') : t('Collapse the other exercises'),
  disabled: units.length < 2,
  onClick: () =>
    setOpen(folded.length ? unitKeys : unitKeys.filter((_, k) => !units[k]!.includes(cur)), folded.length > 0)
})

// Once in a while.
const seldom = (w: Session, flow: Flow) => {
  const { S, A, editing } = w
  const gym = activeGym(S)
  return [
    !editing && {
      icon: 'clipboard',
      label: t('Add routine'),
      sub: t('Bring another routine into this session'),
      onClick: addRoutineToSessionSheet
    },
    { icon: 'pencil', label: t('Rename workout'), onClick: renameWorkoutSheet },
    !A.backfill &&
      !editing &&
      setsLeft(A.entries) > 0 && {
        icon: 'checkCircle',
        label: t('Mark all sets done'),
        sub: t('Logging after training? Ticks the rest in one go'),
        onClick: () => askMarkAllDone(flow)
      },
    gymSwitchable(w) && {
      icon: 'house',
      label: t('Gym'),
      sub: gym ? gymLabel(gym) : t('Pick a gym'),
      onClick: openGymMenu
    },
    noProgSwitchable(w) && {
      icon: 'chartLineSlash',
      label: t('Don’t count for progression'),
      sub: t('Every exercise in this workout'),
      on: sessionNoProg(A),
      onClick: toggleSessionNoProg
    }
  ]
}

export function openSessionMenu(w: Session, flow: Flow, fold: Folding) {
  const { A } = w
  menuSheet({
    sections: [
      { items: [settings(w)] },
      {
        items: [
          canPause(A) && pause(w),
          !A.backfill &&
            !w.editing &&
            A.entries.some(hasOpenSets) && {
              icon: 'stopwatch',
              label: t('Short on time'),
              sub: t('One hard set of each lift still to come'),
              onClick: shortenWorkoutSheet
            },
          !A.backfill &&
            !w.editing &&
            canMakeEasy(w.S, A) && {
              icon: 'gauge',
              label: t('Make the rest easy'),
              sub: t('Lighter sets, a heavy top set is optional'),
              onClick: makeRestEasy
            },
          A.backfill &&
            A.entries.length > 0 && {
              icon: 'checkCircle',
              label: t('Mark all sets done'),
              onClick: () => markAllDone(flow)
            },
          { icon: 'plusCircle', label: t('Add exercise'), onClick: addExercise },
          { icon: 'note', label: A.note ? t('Edit session note') : t('Add session note'), onClick: sessionNoteSheet },
          foldAll(w, fold)
        ]
      },
      { more: [{ items: seldom(w, flow) }] }
    ]
  })
}
