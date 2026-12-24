// One food of a list that is being put together: its amount and unit to change, or out it goes. A unit that
// needs to know what a cup of it weighs asks for that, right under the amount.
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { t } from '@forklift/core/i18n'
import { needsWeight, unitName, unitOptions } from '../lib/food-amount.ts'
import type { Ingredient } from '../lib/recipe.ts'
import Icon from './Icon.tsx'
import { MenuButton, NumberField } from './ui.tsx'
import { VolumeWeightForm } from './VolumeWeight.tsx'

const ASKED = { g: ['ml', 'cup', 'tbsp', 'tsp'], ml: ['g'], serving: [] }

/** A food with its amount to change: in a recipe, or in a saved meal. */
export default function IngredientRow({
  i,
  onChange,
  onRemove
}: {
  /** measured by what was said of it already */
  i: Pick<Ingredient, 'name' | 'brand' | 'basis' | 'amount' | 'unit' | 'line' | 'also'> & { foodId?: string | null }
  onChange: (p: Partial<Pick<Ingredient, 'amount' | 'unit'>>) => void
  onRemove: () => void
}) {
  const units = unitOptions(i.basis)
  const { weights, served } = useFoodWeights()
  const askable = !!i.foodId && served
  // the units one answer away
  if (askable)
    for (const u of ASKED[i.basis.basisUnit]) if (needsWeight(i.basis, u)) units.push({ value: u, label: unitName(u) })
  const ask = askable && needsWeight(i.basis, i.unit)
  if (!units.some(o => o.value === i.unit)) units.unshift({ value: i.unit, label: unitName(i.unit) })
  return (
    <div className="lrow food-ing">
      <span className="lrow-m">
        <span className="lrow-t">{i.name}</span>
        {(i.line || i.brand) && (
          <span className="lrow-s">{[i.line ? `“${i.line}”` : null, i.also, i.brand].filter(Boolean).join(' · ')}</span>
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
        {ask && i.foodId && (
          <VolumeWeightForm
            key={i.unit}
            foodId={i.foodId}
            name={i.name}
            basis={i.basis}
            said={weights.get(i.foodId)}
            picked={i.unit}
            done={how => how !== 'said' && onChange({ amount: 100, unit: i.basis.basisUnit })}
          />
        )}
      </span>
      <button type="button" className="iconbtn" aria-label={t('Remove {0}', i.name)} onClick={onRemove}>
        <Icon name="trash" />
      </button>
    </div>
  )
}
