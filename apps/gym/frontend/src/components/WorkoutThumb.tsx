import { isCustomEx } from '../lib/exercises.ts'
import { mediaOf, cleanUrl } from '../lib/media-refs.ts'
import { t } from '../lib/i18n.ts'
import { nameIn } from '../lib/a11y-name.js'
import { exerciseNameText } from '../lib/format.js'
import { Thumb } from './Media.tsx'
import Icon from './Icon.tsx'
import type { Exercise } from '../types/model.ts'

// Whether an exercise has anything for the workout's media slot to show: the dataset's animation
// for a built-in, its own photo, video or link for a custom one (CustomMedia.jsx).
export const hasWorkoutMedia = (ex: Exercise | null | undefined): boolean =>
  !!ex && (isCustomEx(ex) ? !!(mediaOf(ex) || cleanUrl(ex.url)) : !!ex.gif)

// The small picture next to the exercise name when animations are set to Small (v1.3.11): the
// sets get the screen, and a tap brings the full animation back (the same gifSize switch as the
// animation's own Minimize, so it sticks like that one does).
// `dense`: the compact layout's smaller still, whose tap opens How to do it instead.
export default function WorkoutThumb({
  ex,
  onExpand,
  dense = false,
  sayAs
}: {
  ex: Exercise
  onExpand: () => void
  dense?: boolean
  /** The name to say, when not the exercise's own. */
  sayAs?: string
}) {
  const label = dense ? t('How to do it') : t('Expand')
  // The list views show one per exercise, so the name says whose it is (P4).
  return (
    <button
      type="button"
      className={'wthumb' + (dense ? ' dense' : '')}
      aria-label={nameIn(sayAs || exerciseNameText(ex), label)}
      title={label}
      onClick={onExpand}
    >
      <Thumb ex={ex} />
      {!dense && (
        <span className="wthumb-x" aria-hidden="true">
          <Icon name="expand" />
        </span>
      )}
    </button>
  )
}
