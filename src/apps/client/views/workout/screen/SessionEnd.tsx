// Under the list: add an exercise, the session's note, and Finish.
import { isSkipped } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import Icon from '../../../components/Icon.tsx'
import { Button } from '../../../components/ui.tsx'
import { canMoveActiveWorkoutUnit } from '../../../lib/active-workout-order.ts'
import { finishWorkout, sessionNoteSheet, swapActiveWorkoutExercise } from '../../../sheets.tsx'
import type { LiveEntry } from '../types.ts'
import { addExercise } from './add-exercise.ts'
import type { Flow } from './flow.ts'
import { moveUnitAt } from './moves.ts'
import { removeExerciseSheet } from './remove-exercise.tsx'
import { allDone, type Session } from './session.ts'

// Move, swap and remove for the current exercise, when Settings puts them here (exerciseButtons).
function CurrentButtons({ w, flow, working }: { w: Session; flow: Flow; working: boolean }) {
  const { A, cur, unit } = w
  return (
    <>
      <div style={{ height: 6 }} />
      <div className="row">
        <Button
          size="sm"
          icon="chevronUp"
          aria-label={t('Move up')}
          disabled={working || !canMoveActiveWorkoutUnit(A, cur, -1)}
          onClick={() => moveUnitAt(flow, cur, -1)}
        >
          {t('Move up')}
        </Button>
        <Button
          size="sm"
          trailingIcon="chevronDown"
          aria-label={t('Move down')}
          disabled={working || !canMoveActiveWorkoutUnit(A, cur, 1)}
          onClick={() => moveUnitAt(flow, cur, 1)}
        >
          {t('Move down')}
        </Button>
      </div>
      <div style={{ height: 6 }} />
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <Button
          size="sm"
          icon="swap"
          aria-label={t('Swap exercise')}
          disabled={working}
          onClick={() => swapActiveWorkoutExercise(cur)}
        >
          {t('Swap exercise')}
        </Button>
      </div>
      <div style={{ height: 6 }} />
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <Button
          size="sm"
          icon="minus"
          style={{ color: 'var(--red)' }}
          disabled={working}
          onClick={() => removeExerciseSheet(unit, cur)}
        >
          {t('Remove exercise')}
        </Button>
      </div>
    </>
  )
}

// Finish is a full-width primary button once every set is done or its exercise skipped; before that it is the quiet
// "Finish workout early" line, since the header's Finish already covers the early way out.
function FinishButton({ A, editing }: Session) {
  const entries: LiveEntry[] = A.entries
  const asked = entries.filter(e => !isSkipped(e))
  const done = asked.filter(allDone).length
  const all = A.entries.length > 0 && done === asked.length
  return (
    <button className={all ? 'btn primary' : 'btn ghost dim'} onClick={finishWorkout}>
      {editing
        ? t('Save changes')
        : all
          ? t('Finish workout')
          : t('Finish workout early · {0} exercises', done + '/' + asked.length)}
    </button>
  )
}

export function SessionEnd({ w, flow, working }: { w: Session; flow: Flow; working: boolean }) {
  const { A, wc } = w
  const buttons = wc.exerciseButtons && A.entries.length > 0
  return (
    <>
      <div style={{ height: 12 }} />
      {buttons && (
        <div className="muted small" style={{ marginBottom: 6 }}>
          {t('Move, swap and remove below act on the exercise marked {0}.', t('Current'))}
        </div>
      )}
      {/* The end of the workout (redesign 1.4.5, P3): adding an exercise and the session's note are
        one inset list of two rows, not two centred text buttons 40px apart, so the finish button
        under them is the one thing that stands out. Wrapping up is when you know how the session
        went, so the note sits here with the finish rather than in the header. */}
      <div className="sect-b wk-end">
        <button type="button" className="lrow tap wk-end-row acc" onClick={addExercise}>
          <Icon name="plusCircle" className="wk-end-i" />
          <span className="lrow-m">
            <span className="lrow-t">{t('Add exercise')}</span>
          </span>
        </button>
        <button
          type="button"
          className={'lrow tap wk-end-row' + (A.note ? ' has-note' : '')}
          onClick={sessionNoteSheet}
        >
          <Icon name="note" className="wk-end-i" />
          <span className="lrow-m">
            <span className="lrow-t">{A.note ? t('Edit session note') : t('Add session note')}</span>
            {A.note && <span className="lrow-s wk-end-note">{A.note}</span>}
          </span>
          <Icon name="chevronRight" className="lrow-c" />
        </button>
      </div>
      {buttons && <CurrentButtons w={w} flow={flow} working={working} />}
      <div style={{ height: 16 }} />
      <FinishButton {...w} />
      <div className="workout-end-spacer" />
    </>
  )
}
