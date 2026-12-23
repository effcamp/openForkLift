// Which optional control groups the workout screen shows besides the sets themselves
// (Settings → During a workout → Workout controls). The lean default keeps the sets and one
// "more" button per exercise; each flag brings one of the old always-visible groups back.
// Lives in its own module so views can read it without the store — the store's DEF only
// references it.
import { PROFILE } from '@forklift/core/synced'

export const WC_DEFAULT = Object.freeze(PROFILE.wc.setting)

/** The workout screen's optional control groups, by name. */
export type WorkoutControls = { -readonly [K in keyof typeof WC_DEFAULT]: boolean }

export function workoutControls(S: { wc?: Partial<WorkoutControls> | null } | null | undefined): WorkoutControls {
  return { ...WC_DEFAULT, ...S?.wc }
}
