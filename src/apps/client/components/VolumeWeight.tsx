// "What does 1/2 cup weigh?" Grams and millilitres of a food only convert once somebody has said it. It is
// asked where it is needed: in the amount sheet and in a recipe, when an amount can't be worked out, and on
// the food's page, where the answer can be changed too. Kept for this person, beside their own portions.
import { useState, type SubmitEvent } from 'react'
import { densityOf, type VolumeUnit, type VolumeWeight as Said } from '@forklift/core/food-volume'
import { fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { unitName } from '../lib/food-amount.ts'
import { sayWeight } from '../store/useFoodWeights.ts'
import { Button, MenuButton, NumberField } from './ui.tsx'
import type { NutritionBasis } from '@forklift/contract/food/types'
import '../views/food.css'

const UNITS: VolumeUnit[] = ['cup', 'tbsp', 'tsp', 'ml']

/** The volume to ask about: what was said before, the unit just picked, the label's own serving, else a cup. */
function volumeFor(basis: NutritionBasis, said: Said | undefined, picked?: string): Omit<Said, 'grams'> {
  if (said) return said
  const unit = UNITS.find(u => u === picked)
  if (unit) return { amount: unit === 'ml' ? 100 : 1, unit }
  const own = (basis.servings ?? []).find(s => `serving:${s.id}` === picked && s.unit === 'ml')
  const label = own ?? (basis.servings ?? []).find(s => s.unit === 'ml')
  return label ? { amount: label.quantity, unit: 'ml' } : { amount: 1, unit: 'cup' }
}

interface FormProps {
  foodId: string
  name: string
  basis: NutritionBasis
  said: Said | undefined
  /** the unit that can't be worked out yet */
  picked?: string
  /** through with it: said, forgotten, or left as it was */
  done: (how: 'said' | 'forgotten' | 'left') => void
}

export function VolumeWeightForm({ foodId, name, basis, said, picked, done }: FormProps) {
  const [start] = useState(() => volumeFor(basis, said, picked))
  const [amount, setAmount] = useState<number | null>(start.amount)
  const [unit, setUnit] = useState<VolumeUnit>(start.unit)
  const [grams, setGrams] = useState<number | null>(said?.grams ?? null)
  const whole = !!amount && !!grams
  const possible = whole && densityOf({ amount, unit, grams }) !== null
  // the label's own words for that much, so it is clear what to put on the scale
  const label = (basis.servings ?? []).find(s => s.unit === 'ml' && unit === 'ml' && s.quantity === amount)?.label
  const units = [...UNITS, ...(UNITS.includes(unit) ? [] : [unit])].map(value => ({ value, label: unitName(value) }))
  const save = (e: SubmitEvent) => {
    e.preventDefault()
    if (!possible) return
    sayWeight(foodId, { amount, unit, grams })
    done('said')
  }
  return (
    <form className="food-weigh" onSubmit={save} aria-label={t('What does it weigh?')}>
      <div className="food-weigh-q">{label ? t('What does {0} weigh?', label) : t('What does it weigh?')}</div>
      <div className="food-weigh-in">
        <NumberField
          value={amount}
          nullable
          onChange={v => setAmount(v)}
          aria-label={t('How much of {0}', name)}
          className="food-form-n"
        />
        <MenuButton title={t('Unit')} value={unit} options={units} onChange={setUnit} />
        <span className="food-weigh-is">
          <span className="muted">{t('weighs')}</span>
          <NumberField
            value={grams}
            nullable
            onChange={v => setGrams(v)}
            aria-label={t('Weight in grams')}
            className="food-form-n"
          />
          <span className="muted">g</span>
        </span>
      </div>
      {whole && !possible && (
        <p className="small food-miss" role="alert">
          {t('No food weighs that. Check both numbers.')}
        </p>
      )}
      <p className="muted small">
        {t('Put that much on a scale once. After that, grams, ml and cups all work for this food.')}
      </p>
      <div className="food-weigh-do">
        <Button size="sm" variant="tinted" type="submit" disabled={!possible}>
          {t('Save')}
        </Button>
        <Button size="sm" type="button" onClick={() => done('left')}>
          {t('Cancel')}
        </Button>
        {said && (
          <Button
            size="sm"
            type="button"
            icon="trash"
            onClick={() => {
              sayWeight(foodId, { ...said, grams: null })
              done('forgotten')
            }}
          >
            {t('Forget it')}
          </Button>
        )}
      </div>
    </form>
  )
}

/** "1/2 cup weighs 87 g", as it was said. */
export const saidText = ({ amount, unit, grams }: Said): string =>
  t('{0} weighs {1}', `${fmtNum(amount)} ${unitName(unit)}`, `${fmtNum(grams)} g`)
