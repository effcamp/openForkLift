// Foods of the diary picked for a recipe (sheets/FoodPickerSheet.tsx): a day's meals, each food at the
// amount that was logged. Today's dinner becomes the recipe's ingredients in two taps. A recipe or a
// quick entry has no food of its own to add, so it shows but cannot be picked.
import { useState } from 'react'
import { useDiaryDay } from '../store/useFood.ts'
import { useShownNames } from '../store/useFoodNames.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { amountLabel, basisOf } from '../lib/food-amount.ts'
import { shownName } from '../lib/food-names.ts'
import { energyNum, foodsCount, mealLabel } from '../lib/food-labels.ts'
import { dayTitle } from '../components/FoodDayBar.tsx'
import Icon from '../components/Icon.tsx'
import { Button, Check } from '../components/ui.tsx'
import type { DiaryEntry, DiaryMeal } from '@forklift/contract/food/types'
import { addDays } from '@forklift/core/time'

const canAdd = (e: DiaryEntry) => !!e.foodId

function EntryRow({ e, on, flip }: { e: DiaryEntry; on: boolean; flip: () => void }) {
  const ok = canAdd(e)
  const name = shownName(useShownNames(), e.foodId, e.name)
  const kcal = e.nutrients.energy
  const sub = ok
    ? [e.brand, amountLabel(basisOf(e.snapshot), e.amount, e.unit, fmtNum)].filter(Boolean).join(' · ')
    : e.recipeId
      ? t('A recipe cannot go into another')
      : t('A quick entry has no food to add')
  return (
    <li className={'lrow food-describe-row' + (ok ? '' : ' food-pick-off')}>
      {ok ? (
        <Check checked={on} onChange={flip} label={name} />
      ) : (
        <span className="chk food-pick-none" aria-hidden="true" />
      )}
      <span className="lrow-m">
        <span className="lrow-t">{name}</span>
        <span className="lrow-s">{sub}</span>
      </span>
      <span className="lrow-v">{typeof kcal === 'number' ? energyNum(kcal) : '–'}</span>
    </li>
  )
}

function MealPick({
  meal,
  picked,
  setPicked
}: {
  meal: DiaryMeal
  picked: Set<string>
  setPicked: (f: (s: Set<string>) => Set<string>) => void
}) {
  const ids = meal.entries.filter(canAdd).map(e => e.id)
  const all = ids.length > 0 && ids.every(id => picked.has(id))
  const flip = (id: string) =>
    setPicked(s => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const flipAll = () =>
    setPicked(s => {
      const n = new Set(s)
      for (const id of ids) {
        if (all) n.delete(id)
        else n.add(id)
      }
      return n
    })
  return (
    <>
      <div className="food-pick-meal">
        <h4 className="sect-t">{mealLabel(meal)}</h4>
        {ids.length > 0 && (
          <Button size="xs" variant="tinted" onClick={flipAll}>
            {all ? t('None') : t('All')}
          </Button>
        )}
      </div>
      <ul className="sect-b food-pick-list" aria-label={mealLabel(meal)}>
        {meal.entries.map(e => (
          <EntryRow key={e.id} e={e} on={picked.has(e.id)} flip={() => flip(e.id)} />
        ))}
      </ul>
    </>
  )
}

/** A day of the diary to pick foods from; `onAdd` takes the picked ones, in the order of the day. */
export default function DiaryPick({ onAdd }: { onAdd: (entries: DiaryEntry[]) => void }) {
  const today = todayISO()
  const [dateSet, setDate] = useState<string | null>(null)
  const date = dateSet ?? today
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  // foods picked settle the day: past midnight it does not move away from under them
  const pick = (change: (s: Set<string>) => Set<string>) => {
    const next = change(picked)
    setDate(next.size || date !== today ? date : null)
    setPicked(next)
  }
  const day = useDiaryDay(date)
  const meals = (day?.meals ?? []).filter(m => m.entries.length > 0)
  const chosen = meals.flatMap(m => m.entries).filter(e => picked.has(e.id))
  const go = (n: number) => {
    const to = addDays(date, n)
    setDate(to === today ? null : to)
    setPicked(new Set())
  }
  return (
    <>
      <div className="food-pick-day">
        <button type="button" className="iconbtn" aria-label={t('Previous day')} onClick={() => go(-1)}>
          <Icon name="chevronLeft" />
        </button>
        <span className="food-pick-date">{dayTitle(date, today)}</span>
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Next day')}
          disabled={date >= today}
          onClick={() => go(1)}
        >
          <Icon name="chevronRight" />
        </button>
      </div>
      {!day && <div className="muted food-loading">{t('Loading…')}</div>}
      {day && meals.length === 0 && <div className="muted small food-note">{t('Nothing logged on this day.')}</div>}
      {meals.map(m => (
        <MealPick key={m.id} meal={m} picked={picked} setPicked={pick} />
      ))}
      {meals.length > 0 && (
        <div className="food-pick-go">
          <Button variant="primary" disabled={!chosen.length} onClick={() => onAdd(chosen)}>
            {chosen.length ? t('Add {0}', foodsCount(chosen.length)) : t('Pick the foods')}
          </Button>
        </div>
      )}
    </>
  )
}
