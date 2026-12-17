import { useState } from 'react'
import { fmtClock } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import { readReopen, canReopen } from '../lib/forgotten-workout.ts'
import type { Workout } from '@forklift/core/model'
import { reopenWorkout } from './FinishWorkout.tsx'

// "Ended by itself" on the summary and in History, with Reopen while it can be.
export function AutoEndedNote({ w, close }: { w: Workout; close?: () => void }) {
  const [rec] = useState(() => readReopen())
  if (!w?.autoEnded) return null
  const when = fmtClock(w.end)
  return (
    <div className="auto-ended" data-auto-ended>
      <Icon name="clock" className="auto-ended-i" />
      <div className="auto-ended-m">
        <div className="auto-ended-t">
          {w.autoEnded === 'left'
            ? t('Ended by itself when you left the gym')
            : t('Ended by itself after a quiet spell')}
        </div>
        <div className="auto-ended-s">{t('Saved as ending at {0}, after your last set and its rest.', when)}</div>
      </div>
      {canReopen(w, rec) && (
        <Button
          size="sm"
          variant="tinted"
          onClick={() => {
            close?.()
            reopenWorkout(w.id)
          }}
        >
          {t('Reopen workout')}
        </Button>
      )}
    </div>
  )
}
