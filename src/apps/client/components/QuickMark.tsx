// The bolt after the name of a quick entry, the one "Quick entry" has in the Track menu: its numbers
// were typed in, they are not a food's.
import { t } from '@forklift/core/i18n'
import Icon from './Icon.tsx'

export default function QuickMark() {
  return (
    <span className="food-quick-mark">
      {/* a no-break space: the bolt stays with the last word of a long name */}
      {'\u00a0'}
      <Icon name="bolt" />
      <span className="vh">{t('Quick entry')}</span>
    </span>
  )
}
