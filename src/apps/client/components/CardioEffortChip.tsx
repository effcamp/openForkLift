// How hard a cardio set felt, right on the row (QOL Q5): "Rate it" until rated, then "RPE 7"
// tinted like every other effort value. It used to live only in the set menu, where nobody found
// it. The caller opens the picker, so this stays a plain button with no sheet of its own.
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { effortColor } from '../lib/effort.ts'
import type { CSSProperties } from 'react'
import Icon from './Icon.tsx'

export default function CardioEffortChip({
  value,
  onOpen,
  disabled = false
}: {
  /** RPE, or null until rated. */
  value: number | null | undefined
  onOpen: () => void
  disabled?: boolean
}) {
  const rated = value != null
  const tint = rated ? effortColor(10 - value) : null
  return (
    <button
      type="button"
      className={'cardio-eff' + (rated ? ' on' : '')}
      disabled={disabled}
      style={tint ? ({ '--eff': tint } as CSSProperties) : undefined}
      aria-label={rated ? t('How hard it felt: RPE {0}', fmtNum(value)) : t('Rate how hard it felt')}
      onClick={onOpen}
    >
      <Icon name="gauge" />
      {rated ? t('RPE {0}', fmtNum(value)) : t('Rate it')}
    </button>
  )
}
