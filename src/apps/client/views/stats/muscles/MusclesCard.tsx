import { useEffect, useMemo, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { Segmented } from '../../../components/ui.tsx'
import type { State } from '@forklift/core/model'
import { FatigueView } from './FatigueView.tsx'
import type { SetsPick } from './muscle-sets.ts'
import { SetsView } from './SetsView.tsx'
import { StrengthView } from './StrengthView.tsx'

// The time the fatigue and strength figures are worked out for: taken again once a minute (they
// decay with it) and whenever the data they read changes, but not on every render. It used to be
// Date.now() of each render, so every useMemo in the views that depends on it ran again on any tap on
// this screen (a chip, a week arrow): the whole history walked twice per tap. Hidden, the minute
// is not counted; shown again, it is taken at once.
function useNow(...data: unknown[]) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const onTick = () => {
      if (!document.hidden) setTick(n => n + 1)
    }
    const iv = setInterval(onTick, 60000)
    document.addEventListener('visibilitychange', onTick)
    return () => {
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onTick)
    }
  }, [])
  return useMemo(() => Date.now(), [tick, ...data])
}

/* Muscles (stats redesign): one card where there were three lists of sets per muscle ("Muscle
   balance", "Sets per muscle this week", "Weekly muscle volume"). The map on top, then one bar per
   main muscle against its target range (lib/muscle-targets.ts): Completed counts the sets you did
   (a week, or the weekly average of a longer window), Planned the sets your plan programs in a
   week. This week's plan rides along on the Completed bars as a tick, so the old "11/11 · 100%"
   is still there to read. Fatigue and Strength stay one tap away in the same card. */
export function MusclesCard({ S, planFocus = false }: { S: State; planFocus?: boolean }) {
  const [view, setView] = useState('sets')
  const [pick, setPick] = useState<SetsPick>({
    mode: planFocus ? 'planned' : 'done',
    win: 7,
    weekOffset: 0,
    hard: false
  })
  const [sel, setSel] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [missOpen, setMissOpen] = useState(false)
  const now = useNow(S)
  const toggleSel = (m: string) => setSel(s => (s === m ? null : m))

  return (
    <div className="card muscles-card" id="weekly-volume" data-tour="stats-body" data-muscles>
      <h2>{t('Muscles')}</h2>
      <Segmented
        className="seg-range"
        of={t('Muscles')}
        value={view}
        onChange={v => {
          setView(v)
          setMore(false)
        }}
        options={[
          { value: 'sets', label: t('Sets') },
          { value: 'fatigue', label: t('Fatigue') },
          { value: 'strength', label: t('Strength') }
        ]}
      />
      {view === 'sets' ? (
        <SetsView
          S={S}
          now={now}
          state={{ pick, setPick, sel, setSel, toggleSel, more, setMore, missOpen, setMissOpen }}
        />
      ) : view === 'fatigue' ? (
        <FatigueView S={S} now={now} sel={sel} toggleSel={toggleSel} />
      ) : (
        <StrengthView S={S} now={now} sel={sel} toggleSel={toggleSel} />
      )}
    </div>
  )
}
