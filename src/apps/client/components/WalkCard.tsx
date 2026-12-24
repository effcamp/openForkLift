import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t, tn } from '@forklift/core/i18n'
import { fmtClock, fmtDate, todayISO } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import { activityName, kcalText } from '../lib/activities.ts'
import { addWalk, askAgain, refuseWalk, waitingWalks, type Walk } from '../lib/walks.ts'
import { askWalkNumbers } from '../lib/health-sync.ts'
import { useHealthFile } from '../lib/use-health-file.ts'
import { distText } from './ActivitySheet.tsx'
import CardHead from './CardHead.tsx'
import { Button } from './ui.tsx'
import type { State } from '@forklift/core/model'

// Home's question about a walk another app saved to Health Connect (lib/walks.ts): one card, the
// newest first, and the next one once it is answered. It says what was measured and nothing about it.

const dayText = (iso: string, today: string): string =>
  iso === today ? t('Today') : iso === addDays(today, -1) ? t('Yesterday') : fmtDate(iso, true)

export default function WalkCard({ S }: { S: State }) {
  const h = useHealthFile()
  const [asking, setAsking] = useState(false)
  const answered = useRef(0)
  const update = useStore(s => s.update)
  const waiting = h?.readSport ? waitingWalks(S, h.walks) : []
  const w = waiting[0]
  if (!h || !w) return null

  // The next walk comes up under the same finger: a double tap is one answer.
  const answer = (how: (s: State, w: Walk) => void, said: string) => {
    if (Date.now() - answered.current < 500) return
    answered.current = Date.now()
    update(s => how(s, w))
    useUI.getState().toast(said, { action: t('Undo'), onAction: () => update(s => askAgain(s, w)) })
  }
  const ask = async () => {
    setAsking(true)
    await askWalkNumbers(() => useStore.getState().S).catch(() => {})
    setAsking(false)
  }
  const kcal = kcalText(w, t)
  return (
    <div className="card" data-walk-card>
      <CardHead
        icon="figureWalk"
        tint="var(--blue)"
        eyebrow={
          waiting.length > 1
            ? tn('From Health Connect · {0} more', 'From Health Connect · {0} more', waiting.length - 1)
            : t('From Health Connect')
        }
        title={activityName({ ...w, sport: 'walk' }, t) + ' · ' + t('{0} min', Math.round((w.end - w.start) / 60e3))}
        sub={
          <>
            {[dayText(w.d, todayISO()), fmtClock(w.start), w.km ? distText(S, w.km) : null].filter(Boolean).join(' · ')}
            {kcal && (
              <>
                <br />
                {t('Estimated: {0}', kcal)}
              </>
            )}
          </>
        }
      />
      <div className="card-head-indent row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        <Button
          size="sm"
          variant="tinted"
          icon="check"
          aria-label={t('Add this walk')}
          onClick={() => answer(addWalk, t('Walk added'))}
        >
          {t('Add')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('No, don’t add this walk')}
          onClick={() => answer(refuseWalk, t('Walk not added'))}
        >
          {t('No')}
        </Button>
        {!kcal && !h.walkNumbers && !h.walkAsked && (
          <Button size="sm" variant="ghost" className="dim" disabled={asking} onClick={() => void ask()}>
            {t('Show calories')}
          </Button>
        )}
      </div>
    </div>
  )
}
