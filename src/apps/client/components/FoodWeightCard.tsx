// The answer to "does my food match my scale?", in a sentence on Stats → Body; the button opens the numbers
// behind it: views/FoodWeight.tsx. Nothing to type: it reads the diary and the weigh-ins.
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { answerOf, fatText } from '../lib/food-weight.ts'
import { weightUnitOf } from '../lib/food-body.ts'
import { Button } from './ui.tsx'
import '../views/food.css'
import type { FoodWeight } from '@forklift/contract/food/types'

export default function FoodWeightCard({ data, onOpen }: { data: FoodWeight; onOpen: () => void }) {
  const unit = weightUnitOf(useStore(s => s.S))
  const { title, text } = answerOf(data, unit)
  const fat = fatText(data)
  return (
    <div className="card fw-card">
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t('Food and weight')}</h2>
        <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={onOpen}>
          {t('Details')}
        </Button>
      </div>
      <b>{title}</b>
      <p className="muted small">{text}</p>
      {fat && <p className="muted small">{fat}</p>}
    </div>
  )
}
