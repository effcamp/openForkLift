// An earlier meal of the diary as one line: its number of foods, its macros and energy. Tapping
// opens it again, see views/Food.tsx. Which meals fold is in lib/food-fold.ts, the switch in Settings → Food.
import { t } from '@forklift/core/i18n'
import { macroLines, type Macro } from '../lib/food-day.ts'
import { energyUnitLabel, foodsCount, macroNum, mealLabel } from '../lib/food-labels.ts'
import { isPending } from '../lib/food-outbox.ts'
import Icon from './Icon.tsx'
import type { DiaryMeal } from '@forklift/contract/food/types'

const SHORT: Record<Exclude<Macro, 'energy'>, (n: string) => string> = {
  protein: n => t('P {0} g', n),
  carbohydrate: n => t('C {0} g', n),
  fat: n => t('F {0} g', n)
}

export default function FoodMealFolded({ meal, open }: { meal: DiaryMeal; open: () => void }) {
  const num = new Map(
    macroLines(meal.subtotal, null).map(l => [
      l.code,
      l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + macroNum(l.code, l.value)
    ])
  )
  const macros = (['protein', 'carbohydrate', 'fat'] as const).map(c => SHORT[c](num.get(c) ?? '–'))
  const waiting = meal.entries.some(e => isPending(e.id))
  return (
    <section className="sect food-folded" aria-label={mealLabel(meal)}>
      <div className="sect-b">
        <button type="button" className="lrow tap food-entry" aria-expanded={false} onClick={open}>
          <span className="lrow-m">
            <span className="lrow-t">{mealLabel(meal)}</span>
            <span className="lrow-s">{[foodsCount(meal.entries.length), ...macros].join(' · ')}</span>
            {waiting && <span className="lrow-s">{t('Foods waiting to be sent are not counted yet.')}</span>}
          </span>
          <span className="lrow-v">
            {num.get('energy')} {energyUnitLabel()}
          </span>
          <Icon name="chevronDown" className="chev" />
        </button>
      </div>
    </section>
  )
}
