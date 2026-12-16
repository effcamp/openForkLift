// One food of a list that is being put together: its amount and unit to change, or out it goes.
import { t } from '@forklift/core/i18n'
import { unitName, unitOptions } from '../lib/food-amount.ts'
import type { Ingredient } from '../lib/recipe.ts'
import Icon from './Icon.tsx'
import { MenuButton, NumberField } from './ui.tsx'

/** A food with its amount to change: in a recipe, or in a saved meal. */
export default function IngredientRow({
  i,
  onChange,
  onRemove
}: {
  i: Pick<Ingredient, 'name' | 'brand' | 'basis' | 'amount' | 'unit' | 'line'>
  onChange: (p: Partial<Pick<Ingredient, 'amount' | 'unit'>>) => void
  onRemove: () => void
}) {
  const units = unitOptions(i.basis)
  if (!units.some(o => o.value === i.unit)) units.unshift({ value: i.unit, label: unitName(i.unit) })
  return (
    <div className="lrow food-ing">
      <span className="lrow-m">
        <span className="lrow-t">{i.name}</span>
        {(i.line || i.brand) && (
          <span className="lrow-s">{[i.line ? `“${i.line}”` : null, i.brand].filter(Boolean).join(' · ')}</span>
        )}
        <span className="food-ing-amt">
          <NumberField
            value={i.amount}
            nullable
            onChange={v => onChange({ amount: v })}
            aria-label={t('Amount of {0}', i.name)}
            className="food-form-n"
          />
          <MenuButton title={t('Unit')} value={i.unit} options={units} onChange={u => onChange({ unit: u })} />
        </span>
        {!i.amount && <span className="lrow-s food-miss">{t('Set an amount')}</span>}
      </span>
      <button type="button" className="iconbtn" aria-label={t('Remove {0}', i.name)} onClick={onRemove}>
        <Icon name="trash" />
      </button>
    </div>
  )
}
