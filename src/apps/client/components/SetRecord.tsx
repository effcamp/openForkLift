import Icon from './Icon.tsx'
import { t } from '@forklift/core/i18n'
import { recordHintText } from '../lib/set-records.ts'
import type { RecordHint } from '../lib/set-records.ts'

// The record marks of lib/set-records.ts, in the workout, in History and on the day's workout.
// A record is said in words, not only with the trophy, so each kind reads as the claim it is.

/** The words for one record kind. On an assistance machine the load is help, so less is more. */
export function recordKindLabel(kind: string, assisted = false): string {
  if (kind === 'weight') return assisted ? t('Least help yet') : t('Heaviest yet')
  if (kind === 'reps') return assisted ? t('Most reps with this help') : t('Most reps at this weight')
  if (kind === 'e1rm') return t('Best e1RM')
  if (kind === 'volume') return t('Biggest set')
  return ''
}
export const recordKindsText = (kinds: readonly string[] | null | undefined, assisted?: boolean): string =>
  (kinds ?? [])
    .map(k => recordKindLabel(k, assisted))
    .filter(Boolean)
    .join(' · ')

/** Under a set row: the trophy and what kind of record the set just set. */
interface RecordProps {
  kinds: readonly string[] | null | undefined
  assisted?: boolean
}

export function RecordMark({ kinds, assisted }: RecordProps) {
  const text = recordKindsText(kinds, assisted)
  if (!text) return null
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live note under the row, not a form result
    <div className="setrec" role="status">
      <Icon name="trophy" />
      <span>
        <b>{t('Record!')}</b> {text}
      </span>
    </div>
  )
}

/** After a set in History or the day view: a small trophy with the kinds as its name. */
export function RecordBadge({ kinds, assisted }: RecordProps) {
  const text = recordKindsText(kinds, assisted)
  if (!text) return null
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the trophy icon, named as one picture
    <span className="setrec-mark" role="img" aria-label={t('Record: {0}', text)} title={text}>
      <Icon name="trophy" />
    </span>
  )
}

export { recordHintText }

/** Under the next open set: how close it is to a record, quietly. */
export function RecordHintLine({ hint }: { hint: RecordHint | null | undefined }) {
  const text = recordHintText(hint)
  if (!text) return null
  return (
    <div className="setrec-hint">
      <Icon name="chartLine" />
      <span>{text}</span>
    </div>
  )
}
