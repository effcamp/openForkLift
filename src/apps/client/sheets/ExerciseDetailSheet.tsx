import { isHidden } from '@forklift/core/exercise-hiding'
import { hideExercise, unhideExercise } from '../lib/hidden-exercises.ts'
import { useStore } from '../store/useStore.ts'
import { exView } from '@forklift/core/ex-unit'
import { isCardio, isAssisted, isCustomEx } from '@forklift/core/exercises'
import { fmtDate, fmtWeight } from '@forklift/core/format'
import { lastEntryFor, bestWeightFor, setLabel, modeOf } from '@forklift/core/history'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { instrFor, descFor, useExerciseDetails } from '../lib/exercise-details.ts'
import Media from '../components/Media.tsx'
import ExerciseSearch from '../components/ExerciseSearch.tsx'
import ExerciseAliasesEditor from '../components/ExerciseAliases.tsx'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import { mergePreview } from '@forklift/core/exercise-merge'
import { StrengthLevelBlock } from '../components/StrengthLevel.tsx'
import { isBellEx, dbLoadFor, withDbLoad, currentDbLoad, canHaveStack } from '@forklift/core/dumbbells'
import { speedUnitOf } from '@forklift/core/speed'
import type { Exercise } from '@forklift/core/model'
import { addToRoutineSheet } from './AddToRoutineSheet.tsx'
import { customExSheet, deleteCustomEx } from './CustomExerciseSheet.tsx'
import { DbLoadPicker } from './DbLoadPicker.tsx'
import { DetailTags } from './DetailTags.tsx'
import { ExUnitRow } from './ExUnitRow.tsx'
import { exerciseHistorySheet } from './ExerciseHistorySheet.tsx'
import { FavButton } from './FavButton.tsx'
import { GymSplitRow } from './GymSplitRow.tsx'
import { mergeExerciseFlow } from './MergeExercise.tsx'
import { OneRM } from './OneRM.tsx'
import { BarWeightEditor } from './PlateLoadingSheet.tsx'
import { StackEditor } from './StackEditor.tsx'
import { update, ui } from './shared.ts'

// Hide from the lists and pickers (#226), or bring back one that is hidden, which this sheet also
// opens for from history or a routine. Logging a hidden exercise leaves it hidden.
function HideButton({ ex }: { ex: Exercise }) {
  const hidden = useStore(s => isHidden(s.S, ex))
  if (ex.missing) return null
  return (
    <>
      {hidden && <div className="small dim ex-hidden-note">{t('Hidden from your exercise lists and pickers.')}</div>}
      <Button
        icon={hidden ? 'eye' : 'eyeSlash'}
        style={{ marginTop: 8 }}
        onClick={() => (hidden ? unhideExercise(ex) : hideExercise(ex))}
      >
        {hidden ? t('Unhide') : t('Hide exercise')}
      </Button>
    </>
  )
}

function ExerciseDetail({ ex, close }: { ex: Exercise; close: () => void }) {
  useExerciseDetails() // the description and steps arrive in their own chunk the first time a sheet asks
  // The best and last time in the exercise's own weight unit (#657).
  const st = exView(
    useStore(s => s.S),
    ex.id
  )
  const last = lastEntryFor(st, ex.id)
  const best = bestWeightFor(st, ex.id, currentDbLoad(st, ex.id))
  // Merge into… is offered for your own exercise, or a catalogue one with something logged or
  // planned to move.
  const canMerge =
    !ex.missing &&
    (isCustomEx(ex) ||
      (() => {
        const p = mergePreview(st, ex.id, null)
        return p.workouts + p.routines > 0
      })())
  return (
    <>
      <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
        <h3 className={'exdetail-name ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
        <div className="row ex-acts">
          <ExerciseSearch ex={ex} />
          <FavButton id={ex.id} />
        </div>
      </div>
      <Media ex={ex} />
      <DetailTags ex={ex} />
      <ExerciseAliasesEditor key={ex.id} ex={ex} />
      {descFor(ex) && <div className="exnote">{descFor(ex)}</div>}
      {/* One line of text that wraps as a sentence: as a flex row, the last session became a
        separate column beside "Best: 105 kg" once it wrapped (design review 1.4.5). */}
      {best > 0 && (
        <div className="small ex-best">
          <Icon name="trophy" style={{ fontSize: 14, color: 'var(--gold-ink)' }} />
          {t('Best:')}{' '}
          <b className="accent" style={{ whiteSpace: 'nowrap' }}>
            {fmtWeight(best, st.unit)}
          </b>
          {last ? (
            <span className="muted">{` · ${t('last')} ${fmtDate(last.d)}: ${last.sets.map(s => setLabel(ex.id, s, last.target, speedUnitOf(st))).join(', ')}`}</span>
          ) : (
            ''
          )}
        </div>
      )}
      <Button variant="primary" icon="plus" style={{ margin: '10px 0 4px' }} onClick={() => addToRoutineSheet(ex)}>
        {t('Add to my plan')}
      </Button>
      {last && (
        <Button icon="history" style={{ marginTop: 4 }} onClick={() => exerciseHistorySheet(ex.id)}>
          {t('History')}
        </Button>
      )}
      <HideButton ex={ex} />
      {/* Edit is an ordinary button with the others; Delete waits at the very end, apart (P6). */}
      {isCustomEx(ex) && (
        <Button
          icon="pencil"
          style={{ marginTop: 8 }}
          onClick={() => {
            close()
            customExSheet(ex)
          }}
        >
          {t('Edit')}
        </Button>
      )}
      {modeOf({ id: ex.id }) === 'reps' && (
        <>
          <div data-tour="ex-unit">
            <h4 className="sec">{t('Weight unit')}</h4>
            <ExUnitRow ex={ex} />
          </div>
          <GymSplitRow ex={ex} />
          <h4 className="sec">{t('Plate loading')}</h4>
          <BarWeightEditor
            ex={ex}
            extra={t('You still log the total weight. This only feeds the plate line under each set.')}
          />
          {canHaveStack(ex) && (
            <>
              <h4 className="sec">{t('Weight stack')}</h4>
              <StackEditor ex={ex} />
            </>
          )}
        </>
      )}
      {/* The exercise's own default meaning of its weight (S.dbLoad), stamped like the loading
        above. A routine can still pick its own on the exercise's settings. */}
      {isBellEx(ex) && (
        <>
          <h4 className="sec">{t('Weight means')}</h4>
          <DbLoadPicker
            ex={ex}
            value={dbLoadFor(st, ex.id)}
            onChange={v =>
              update(s => {
                s.dbLoad = withDbLoad(s.dbLoad, ex.id, v)
              })
            }
          />
        </>
      )}
      {/* Beginner to Elite for the main lifts, from the best estimated 1RM against body weight
        (lib/strength-level.ts). Hidden without a weigh-in. */}
      <StrengthLevelBlock exId={ex.id} />
      {/* No one-rep max on an assistance machine: the load is the help you were given, so the
        calculator would answer "your 1RM is 23 kg" about a number that gets smaller as you get
        stronger (issue #232). Cardio has none for the same kind of reason. */}
      {!isCardio(ex) && !isAssisted(ex) && <OneRM ex={ex} />}
      {instrFor(ex).length > 0 && (
        <>
          <h4 className="sec">{t('How to')}</h4>
          <ol className="steps-list">
            {instrFor(ex).map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </>
      )}
      {/* The catalogue is community-edited (catalogue/README.md): a wrong muscle, or a clumsy step
        is one tap from an issue that already names the exercise. */}
      {!isCustomEx(ex) && !ex.missing && (
        <a
          className="small dim exfix-link"
          target="_blank"
          rel="noopener"
          href={
            'https://github.com/effcamp/openForkLift/issues/new?title=' +
            encodeURIComponent('Exercise fix: ' + ex.id + ', ' + ex.n)
          }
        >
          <Icon name="pencil" /> {t('Suggest a fix for this exercise')}
        </a>
      )}
      {/* The end of the sheet: what makes this exercise go away. Merge into… (#656,
        core/exercise-merge.ts) moves its history and plans onto another and then deletes or hides
        it, so it sits here with Delete, above it, rather than between History and the settings
        (1.4.5 features pass). Delete stays the last row, red and on its own (P6). Both ask. */}
      {canMerge && (
        <div className="sect-b ex-del">
          <button type="button" className="lrow tap" onClick={() => mergeExerciseFlow(ex, close)}>
            <Icon name="merge" className="ex-del-i ex-merge-i" />
            <span className="lrow-m">
              <span className="lrow-t">{t('Merge into…')}</span>
            </span>
          </button>
        </div>
      )}
      {isCustomEx(ex) && (
        <div className="sect-b ex-del">
          <button type="button" className="lrow tap danger" onClick={() => deleteCustomEx(ex, close)}>
            <Icon name="trash" className="ex-del-i" />
            <span className="lrow-m">
              <span className="lrow-t">{t('Delete exercise')}</span>
            </span>
          </button>
        </div>
      )}
    </>
  )
}
export const exerciseDetailSheet = (ex: Exercise) => ui().openSheet(close => <ExerciseDetail ex={ex} close={close} />)
