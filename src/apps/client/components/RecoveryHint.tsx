import { useMemo } from 'react'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import CardHead from './CardHead.tsx'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { fatigueOf, LB_TO_KG } from '../lib/recovery.ts'
import { recoveryHint, hintText, type RecoveryHint as RecoveryHintData } from '../lib/recovery-hint.ts'
import { useUI } from '../store/useUI.ts'
import { lastBW } from '@forklift/core/history'
import { dayOverrideSheet } from '../sheets.tsx'
import { activityStimuli } from '../lib/activities.ts'
import type { State } from '@forklift/core/model'

// The recovery hint on Home (lib/recovery-hint.ts): one short, kind line about what has rested
// and what is still recovering, by the training alone: the daily check-in doesn't count here, so that no answer
// brings advice. Put away for the day with the ×, off in Settings → Look & Home.

export default function RecoveryHint({ S }: { S: State }) {
  const today = todayISO()
  // oxlint-disable-next-line react/purity -- the hour re-runs the hint as the day goes on
  const hour = new Date().getHours()
  // The parts of S the hint reads, and the hour so it moves on as the day does.
  /* oxlint-disable react/memo-dependencies, react-hooks/exhaustive-deps */
  const hint = useMemo((): RecoveryHintData | null => {
    if (S.recoveryHint === false || S.recoveryHintDay === today) return null
    // oxlint-disable-next-line react/purity -- recomputed with the deps below
    const now = Date.now()
    const bw = lastBW(S)
    const bwW = bw?.w ?? 0
    const bodyweightKg = bw && bwW > 0 ? (S.unit === 'lb' ? bwW * LB_TO_KG : bwW) : undefined
    return recoveryHint(S, {
      now,
      today,
      fatigue: fatigueOf(S.workouts, now, { bodyweightKg, unit: S.unit, activities: activityStimuli(S, now) })
    })
  }, [
    S.workouts,
    S.activities,
    S.activityRecovery,
    S.recoveryHint,
    S.recoveryHintDay,
    S.active,
    S.week,
    S.dayPlan,
    S.planSince,
    S.queue,
    S.rotation,
    S.routines,
    S.unit,
    today,
    hour
  ])
  /* oxlint-enable react/memo-dependencies, react-hooks/exhaustive-deps */
  const text = hintText(hint, today)
  if (!text || !hint) return null
  // Put away for today, said so, with a way back: the card returns tomorrow on its own.
  const dismiss = () => {
    useStore.getState().update((s: State) => {
      s.recoveryHintDay = today
    })
    useUI.getState().toast(t('Hidden for today. Back tomorrow.'), {
      action: t('Undo'),
      onAction: () =>
        useStore.getState().update((s: State) => {
          s.recoveryHintDay = null
        })
    })
  }
  return (
    <div className="card recovery-hint" data-hint={hint.kind}>
      <CardHead
        icon="figureStrength"
        tint="var(--green)"
        eyebrow={t('Recovery')}
        title={text[0]}
        sub={text[1]}
        action={
          <button type="button" className="iconbtn" onClick={dismiss} aria-label={t('Hide for today')}>
            <Icon name="xmark" />
          </button>
        }
      />
      {hint.kind === 'lighter' && (
        <div className="card-head-indent">
          <Button size="sm" variant="tinted" icon="swap" onClick={() => dayOverrideSheet(today)}>
            {t('Swap session')}
          </Button>
        </div>
      )}
    </div>
  )
}
