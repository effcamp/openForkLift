import { useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.ts'
import { t } from '../lib/i18n.ts'
import { glanceOf } from '../lib/live-glance.ts'
import { buildLiveActivity } from '../lib/live-activity.ts'
import { GlanceStrip, stripContent } from './LiveGlance.tsx'

export { hideBroken } from './LiveGlance.tsx'

// The live widget's strip on the workout screen (Settings > Workout > Live widget > "Show a strip
// in the workout", off by default). The screen already shows the exercise, its sets, the clock and
// the rest, so the strip only adds what it does not: the exercise after this one, and the heart
// rate, its zone and the calories when those are switched on.

export default function LiveCard() {
  const S = useStore(s => s.S)
  const timer = useUI(s => s.timer)
  // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- the glance depends only on these two settings
  const G = useMemo(() => glanceOf(S), [S.liveWidget, S.liveLayout])
  const A = S.active
  if (!G.card || !A || A.backfill || A.editingWorkoutId) return null
  let payload = null
  try {
    // oxlint-disable-next-line react/purity -- the strip shows the time at this render
    payload = buildLiveActivity(S, timer, {}, { now: Date.now() })
  } catch {
    payload = null
  }
  if (!payload || !stripContent(payload)) return null
  return (
    <section className="card gl-card" aria-label={t('Live widget')}>
      <GlanceStrip live={payload} />
    </section>
  )
}
