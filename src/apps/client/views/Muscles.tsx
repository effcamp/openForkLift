import { useLocation, useSearchParams } from 'react-router-dom'
import { MUSCLES } from '@forklift/core/muscles'
import { t } from '@forklift/core/i18n'
import MuscleExplorer from '../components/MuscleExplorer.tsx'
import { exerciseDetailSheet, addToRoutineSheet } from '../sheets.tsx'
import { sessionBuilderSheet } from '../components/SessionBuilder.tsx'
import { PageHeader } from '../components/PageHeader.tsx'

// `?m=<muscle>` opens on that muscle (Stats' untrained muscles, #553), and back goes where it came from.
export default function Muscles() {
  const loc = useLocation()
  const [params] = useSearchParams()
  const m = params.get('m')
  const initial = m && MUSCLES.includes(m) ? m : null
  const back = loc.state?.from === '/stats' ? '/stats' : '/library'
  return (
    <>
      <PageHeader
        back={back}
        from={back === '/stats' ? t('Stats') : t('Exercises')}
        title={t('Explore muscles')}
        sub={t('Choose a muscle to see exercises that train it, or build a session from it.')}
      />

      <MuscleExplorer
        key={initial || ''}
        initial={initial}
        onDetail={exerciseDetailSheet}
        onPlan={addToRoutineSheet}
        onBuild={sessionBuilderSheet}
      />
    </>
  )
}
