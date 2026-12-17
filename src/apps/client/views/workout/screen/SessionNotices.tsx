// Between the header and the exercises: paused, editing, logging a past workout, and this gym's note.
import { t } from '@forklift/core/i18n'
import Icon from '../../../components/Icon.tsx'
import LiveCard from '../../../components/LiveCard.tsx'
import { Button } from '../../../components/ui.tsx'
import { sessionGymView } from '../../../lib/gym-inventory.ts'
import { gymNoteFor } from '../../../lib/journal.ts'
import type { Session } from './session.ts'
import { togglePause } from './session-menu.ts'

export function SessionNotices({ S, A, editing, paused }: Session) {
  const pin = gymNoteFor(sessionGymView(S))
  return (
    <>
      {/* Paused (#976): said plainly, with the one thing to do about it. Set a set done and it resumes too. */}
      {paused && (
        <div className="wpause" role="status">
          <span className="wpause-i" aria-hidden="true">
            <Icon name="pause" />
          </span>
          <div className="wpause-m">
            <div className="wpause-t">{t('Workout paused')}</div>
            <div className="small muted">{t('The clock and the rest wait for you.')}</div>
          </div>
          <Button variant="primary" size="sm" icon="play" onClick={togglePause} style={{ width: 'auto', flex: 'none' }}>
            {t('Resume')}
          </Button>
        </div>
      )}
      {/* The live widget's card, as Settings > Workout > Live widget has it for "In the app". */}
      <LiveCard />
      {editing && <p className="muted small">{t('Editing a saved workout. Date and duration stay unchanged.')}</p>}
      {A.backfill && (
        <div className="muted small" style={{ marginBottom: 8 }}>
          {t('Logging a past workout, so no rest timers.')}
        </div>
      )}
      {/* A note pinned at this gym for every workout here (journal → Pin at a gym): the locker code, "squat rack 3 wobbles". */}
      {pin && (
        <div className="exnote gym-pin wk-gym-pin" role="note">
          <Icon name="mapPin" style={{ fontSize: 'var(--fs-footnote)', marginInlineEnd: 5, verticalAlign: '-2px' }} />
          <b>{pin.gym.name || t('My gym')}:</b> {pin.text}
        </div>
      )}
    </>
  )
}
