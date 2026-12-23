// What one meal of the day adds up to: the sheet behind a meal's name on the Food page. Its four
// macros, then the other nutrients its foods state (lib/food-meal.ts). The sums are the server's,
// so a food still waiting to be sent is not in them, and the sheet says so.
import { useFoodDay } from '../store/useFood.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { macroLines } from '../lib/food-day.ts'
import { nutrientGroups, TRACE, type NutrientGroupId, type NutrientLine } from '../lib/food-meal.ts'
import { amountText, foodsCount, macroLabel, macroNum, mealLabel, nutrientLabel } from '../lib/food-labels.ts'
import { isPending } from '../lib/food-outbox.ts'
import { Row, Section } from './ui.tsx'
import type { DiaryEntry, NutrientTotals } from '@forklift/contract/food/types'

const GROUP_TITLE: Record<NutrientGroupId, () => string> = {
  detail: () => t('More detail'),
  minerals: () => t('Minerals'),
  vitamins: () => t('Vitamins')
}

/** "14 mg", "≥ 14 mg", or "< 0.1 mg" for a trace that would round to nothing. */
function lineText(l: NutrientLine): string {
  if (l.value > 0 && l.value < TRACE) return `< ${amountText(0.1, l.unit)}`
  return (l.atLeast ? '≥ ' : '') + amountText(l.value, l.unit)
}

interface MealInfoProps {
  name: string
  entries: DiaryEntry[]
  subtotal: NutrientTotals
}

export function MealInfo({ name, entries, subtotal }: MealInfoProps) {
  const macros = macroLines(subtotal, null)
  const groups = nutrientGroups(subtotal)
  const waiting = entries.some(e => isPending(e.id))
  const atLeast = macros.some(l => l.atLeast) || groups.some(g => g.lines.some(l => l.atLeast))
  if (!entries.length)
    return (
      <div className="food-mealinfo">
        <h3>{name}</h3>
        <p className="muted">{t('Nothing logged here yet.')}</p>
      </div>
    )
  return (
    <div className="food-mealinfo">
      <h3>{name}</h3>
      <div className="muted small">{foodsCount(entries.length)}</div>
      <div className="food-amount-macros">
        {macros.map(l => (
          <div key={l.code}>
            <b>{l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + macroNum(l.code, l.value)}</b>
            <span className="muted small">{macroLabel(l.code) + (l.code === 'energy' ? '' : ' (g)')}</span>
          </div>
        ))}
      </div>
      {waiting && <p className="muted small">{t('Foods waiting to be sent are not counted yet.')}</p>}
      {atLeast && <p className="muted small">{t('≥ means some foods do not say how much they hold.')}</p>}
      {groups.map(g => (
        <Section key={g.id} title={GROUP_TITLE[g.id]()}>
          {g.lines.map(l => (
            <Row key={l.code} title={nutrientLabel(l.code)} value={lineText(l)} />
          ))}
        </Section>
      ))}
      <p className="muted small">
        {groups.length > 0
          ? t('Nutrients that none of these foods state are left out.')
          : t('These foods state no other nutrients.')}
      </p>
    </div>
  )
}

/** The meal as the day has it now: the sheet can open on the device's copy of the day and gets the
 *  server's when it arrives. */
function LiveMealInfo({ date, meal }: { date: string; meal: string }) {
  const { day } = useFoodDay(date)
  const m = day?.meals.find(x => x.id === meal)
  return m ? <MealInfo name={mealLabel(m)} entries={m.entries} subtotal={m.subtotal} /> : null
}

function LiveDrinksInfo({ date }: { date: string }) {
  const drinks = useFoodDay(date).day?.drinks
  return drinks ? <MealInfo name={t('Drinks')} entries={drinks.entries} subtotal={drinks.subtotal} /> : null
}

export function mealInfoSheet(date: string, meal: string): void {
  useUI.getState().openSheet(() => <LiveMealInfo date={date} meal={meal} />)
}

export function drinksInfoSheet(date: string): void {
  useUI.getState().openSheet(() => <LiveDrinksInfo date={date} />)
}
