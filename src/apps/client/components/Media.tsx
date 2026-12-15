import { isCustomEx } from '@forklift/core/exercises'
import Icon from './Icon.tsx'
import CustomMedia, { CustomThumb } from './CustomMedia.tsx'
import type { Exercise } from '@forklift/core/model'

/** What an exercise can show: `compact` for a superset or a circuit, `mini` on the workout screen. */
export interface MediaProps {
  ex: Exercise
  compact?: boolean
  mini?: boolean
}

// ForkLift has no exercise pictures (FEATURES.md #40), so a built-in exercise shows nothing here
// and its card closes up; ExerciseSearch looks it up on the web instead. Your own exercise shows
// the card of the link you gave it.
export default function Media({ ex, compact, mini }: MediaProps) {
  return isCustomEx(ex) ? <CustomMedia ex={ex} compact={compact} mini={mini} /> : null
}

/** The small tile beside an exercise in a list: a dumbbell, or the icon of your own one's link. */
export function Thumb({ ex }: { ex: Exercise }) {
  if (isCustomEx(ex)) return <CustomThumb ex={{ url: ex?.url }} />
  return (
    <div className="thumb thumb-x">
      <Icon name="dumbbell" />
    </div>
  )
}
