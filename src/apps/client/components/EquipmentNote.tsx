import { t } from '@forklift/core/i18n'
import Icon from './Icon.tsx'

/** Above a list of exercises: that it holds only what the gym in force has, and a way to see them all. */
export function EquipmentNote({
  name,
  showAll,
  margin = '-4px 2px 10px',
  onToggle
}: {
  /** The equipment profile's name. */
  name: string | undefined
  showAll: boolean
  margin?: string
  onToggle: () => void
}) {
  return (
    <div className="small dim row" style={{ margin, gap: 6, alignItems: 'center' }}>
      <Icon name="kettlebell" style={{ fontSize: 'var(--fs-footnote)' }} />
      {showAll ? t('Showing all equipment') : t('Showing what you have in "{0}"', name ?? '')}
      <button
        className="chip nocap"
        style={{ marginInlineStart: 'auto', padding: '3px 10px', fontSize: 'var(--fs-caption)' }}
        onClick={onToggle}
      >
        {showAll ? t('Filter by "{0}"', name ?? '') : t('Show all equipment')}
      </button>
    </div>
  )
}
