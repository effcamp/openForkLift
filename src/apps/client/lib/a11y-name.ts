// Accessible names for controls that repeat down a list (P4, 1.4.5).
//
// A routine has a "Remove" per exercise, a workout a "Decrease" per set, History a "Details" per
// row. On screen the row says which one a button belongs to; a screen reader moving from button
// to button hears the same word five times. So the name carries what the button acts on, and the
// visible text stays as it is: the name goes into aria-label only.
//
// Two shapes:
//   - a sentence that already exists, with the thing in it: t('Remove {0}', said(name)),
//     t('Move {0} up', said(name)), t('Delete {0}', said(name)).
//   - everything else: nameIn(thing, label), "Barbell Curl: More", "Set 2: Weight (kg)". The
//     thing comes first, so swiping down a list the difference is heard at once.
import { t } from '@forklift/core/i18n'
import { textOf } from '@forklift/core/text'

/** A name as it goes into a template's placeholder. */
export const said = (name: unknown): string => (name == null ? '' : textOf(name))

/** `label` for one thing in a list: "Set 2: Weight (kg)". Without one of the two, the other. */
export const nameIn = (thing: unknown, label: string | null | undefined): string => {
  if (thing == null || thing === '') return label ?? ''
  if (label == null || label === '') return textOf(thing)
  return t('{0}: {1}', said(thing), label)
}
