// An earlier meal of the diary as one line: its number of foods, its macros and energy. Tapping
// opens it again, see views/Food.tsx. Which meals fold is in lib/food-fold.ts, the switch in Settings → Food.
import { t } from '@forklift/core/i18n'
import { macroLines } from '../lib/food-day.ts'
import { energyUnitLabel, foodsCount, macroLabel, macroNum, mealLabel } from '../lib/food-labels.ts'
import { isPending } from '../lib/food-outbox.ts'
import Icon from './Icon.tsx'
import type { DiaryMeal } from '@forklift/contract/food/types'

// each macro by its mark, in the colour of its bar at the top of the day
const MARKS = [
  { code: 'protein', icon: 'muscle' },
  { code: 'carbohydrate', icon: 'bread' },
  { code: 'fat', icon: 'avocado' }
] as const

export default function FoodMealFolded({ meal, open }: { meal: DiaryMeal; open: () => void }) {
  const num = new Map(
    macroLines(meal.subtotal, null).map(l => [
      l.code,
      l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + macroNum(l.code, l.value)
    ])
  )
  const waiting = meal.entries.some(e => isPending(e.id))
  return (
    <section className="sect food-folded" aria-label={mealLabel(meal)}>
      <div className="sect-b">
        <button type="button" className="lrow tap food-entry" aria-expanded={false} onClick={open}>
          <span className="lrow-m">
            <span className="lrow-t">
              {mealLabel(meal)} <span className="food-folded-n">{foodsCount(meal.entries.length)}</span>
            </span>
            <span className="lrow-s food-folded-m">
              {MARKS.map(m => (
                <span key={m.code} className={'food-' + m.code}>
                  <Icon name={m.icon} />
                  <span className="vh">{macroLabel(m.code)} </span>
                  {t('{0} g', num.get(m.code) ?? '–')}
                </span>
              ))}
            </span>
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
