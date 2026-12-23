// Lift's + (issue #336): starts a workout. Today's session by name, nearest the thumb, and above it
// any other one. With nothing planned, or today's done, the + opens the picker straight away. Not on
// the Exercises view, whose rows have a + of their own there, nor while a workout runs, which has its
// own bar (components/WorkoutBar.tsx). Home has none: its Today row starts the session.
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { nextSessionIds } from '../lib/day-sessions.ts'
import { usePlanView } from '../lib/plan-view.ts'
import { deriveSessionName } from '../lib/session-merge.ts'
import Fab, { type Way } from './Fab.tsx'
import { startEasy, startOrPreview, startPickerSheet, startShort } from './StartSheets.tsx'

export default function LiftFab() {
  const view = usePlanView()
  const active = useStore(s => !!s.S.active)
  if (active || view === 'exercises') return null
  const ways = (): Way[] => {
    const { S } = useStore.getState()
    const other: Way = { icon: 'swap', label: t('Another workout'), run: startPickerSheet }
    const ids = nextSessionIds(S)
    if (!ids) return [other]
    const name = deriveSessionName(ids.flatMap(id => S.routines.find(r => r.id === id)?.name ?? []))
    const short: Way = { icon: 'stopwatch', label: t('Short on time'), run: () => startShort(ids) }
    const easy: Way = { icon: 'gauge', label: t('Easy session'), run: () => startEasy(ids) }
    return [
      other,
      easy,
      short,
      { icon: 'play', label: t('Start {0}', name), lead: true, run: () => startOrPreview(ids) }
    ]
  }
  return <Fab label={t('Start a workout')} ways={ways} />
}
