import Icon from './Icon.tsx'
import { openExternal } from './CustomMedia.tsx'
import { exerciseSearchUrl } from '../lib/web-search.ts'
import { t } from '@forklift/core/i18n'
import type { Exercise } from '@forklift/core/model'

/** The magnifier beside an exercise's name: looks it up on Google, in the phone's own browser. */
export default function ExerciseSearch({
  ex,
  label = t('Search the web')
}: {
  ex: Exercise
  /** The accessible name, where several exercises share the screen. */
  label?: string
}) {
  const url = exerciseSearchUrl(ex)
  if (!url) return null
  return (
    <button
      type="button"
      className="iconbtn"
      aria-label={label}
      title={t('Search the web')}
      onClick={() => openExternal(url)}
    >
      <Icon name="magnifier" />
    </button>
  )
}
