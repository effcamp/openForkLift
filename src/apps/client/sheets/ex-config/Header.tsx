import type { Exercise } from '@forklift/core/model'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { descFor } from '../../lib/exercise-details.ts'
import Media from '../../components/Media.tsx'
import ExerciseSearch from '../../components/ExerciseSearch.tsx'
import { Segmented } from '../../components/ui.tsx'
import { DetailTags } from '../DetailTags.tsx'
import { FavButton } from '../FavButton.tsx'

/** The exercise: its name, its tags and what it is. */
export function Header({ ex }: { ex: Exercise }) {
  return (
    <>
      {ex.missing ? (
        <h3 className={exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
      ) : (
        <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
          <h3 className={'exdetail-name ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</h3>
          <div className="row ex-acts">
            <ExerciseSearch ex={ex} />
            <FavButton id={ex.id} />
          </div>
        </div>
      )}
      <Media ex={ex} />
      {/* The same tags the exercise detail sheet shows, secondaries included: choosing what goes
        into a plan is exactly when "what else does this hit" matters, and until now that was
        only visible from the Exercises tab, after the fact. Custom exercises and the newer
        metadata name muscles by the map's ids ("forearm", "gluteal"), which only MUSCLE_NAME
        turns into a translatable label. */}
      <DetailTags ex={ex} margin="10px 0 14px" />
      {descFor(ex) && <div className="exnote">{descFor(ex)}</div>}
    </>
  )
}

/** How the exercise is counted: reps, time, distance, and minutes for a cardio one. */
export function ModePicker({
  mode,
  setMode,
  cardioEx
}: {
  mode: string
  setMode: (mode: string) => void
  cardioEx: boolean
}) {
  return (
    <div style={{ marginBottom: 14 }}>
      <Segmented
        className="seg-range"
        value={mode}
        onChange={setMode}
        options={[
          ...(cardioEx ? [{ value: 'cardio', label: t('Cardio') }] : []),
          { value: 'reps', label: t('Reps') },
          { value: 'time', label: t('Time') },
          { value: 'distance', label: t('Distance') }
        ]}
      />
    </div>
  )
}
