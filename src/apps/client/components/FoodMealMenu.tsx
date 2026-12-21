// ⋯ on a meal of the diary: a small menu at the button. Copying the same meal from the day before is
// one tap; copying it to other days and saving it each open a short sheet of their own. Planning is
// part of saving, behind a switch: a planned meal is a saved one that waits on its weekdays. Make a
// recipe opens a new recipe with the meal's foods in it.
import { useState } from 'react'
import { useUI } from '../store/useUI.ts'
import { diary, patchSettings } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtDate, todayISO } from '@forklift/core/format'
import { nextDays } from '../lib/food-copy.ts'
import { daysCount, foodsCount, mealLabel } from '../lib/food-labels.ts'
import { MAX_PLAN, newPlanId } from '../lib/food-plan.ts'
import { foodUser } from '../lib/food-queries.ts'
import { nav } from '../lib/nav.ts'
import { menuPopover } from '../sheets.tsx'
import { DayChips } from './FoodPlan.tsx'
import { Button, Row, Switch, TextField } from './ui.tsx'
import type { DiaryEntry, DiaryMeal } from '@forklift/contract/food/types'
import { weekdayOf } from '@forklift/core/time'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)
const says = (e: unknown) => toast((e as Error).message)

interface SheetProps {
  meal: DiaryMeal
  date: string
  close: () => void
}

function CopyTo({ meal, date, close }: SheetProps) {
  const [days, setDays] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const copy = async () => {
    setBusy(true)
    const made: DiaryEntry[] = []
    try {
      for (const d of days)
        made.push(...(await diary.copy({ fromDate: date, toDate: d, fromMeal: meal.id, toMeal: meal.id })))
      toast(t('Copied to {0}', daysCount(days.length)), {
        action: t('Undo'),
        onAction: () => void diary.removeMany(made).catch(says)
      })
      close()
    } catch (e) {
      says(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="food-mealmenu">
      <h3>{t('Copy {0} to', mealLabel(meal))}</h3>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a strip of chips, as everywhere in the app */}
      <div className="chips" role="group" aria-label={t('Copy to')}>
        {nextDays(date).map(d => (
          <button
            key={d}
            type="button"
            className={'chip nocap' + (days.includes(d) ? ' on' : '')}
            aria-pressed={days.includes(d)}
            onClick={() => setDays(s => (s.includes(d) ? s.filter(x => x !== d) : [...s, d]))}
          >
            {fmtDate(d)}
          </button>
        ))}
      </div>
      <Button variant="primary" disabled={busy || !days.length} onClick={() => void copy()}>
        {days.length ? t('Copy to {0}', daysCount(days.length)) : t('Pick the days')}
      </Button>
    </div>
  )
}

function SaveMeal({ meal, date, close }: SheetProps) {
  const own = mealLabel(meal)
  const [name, setName] = useState('')
  const [planned, setPlanned] = useState(false)
  const [days, setDays] = useState<number[]>(() => [weekdayOf(date)])
  const [busy, setBusy] = useState(false)
  // saved already, when only planning it failed: a second try does not save it twice
  const [savedId, setSavedId] = useState<string | null>(null)
  const save = async () => {
    // no name typed: it takes the meal's name, as the placeholder says
    const label = name.trim() || own
    setBusy(true)
    try {
      const current = planned ? ((await foodUser()).settings.mealPlan ?? []) : []
      if (current.length >= MAX_PLAN) {
        toast(t('The meal plan is full.'))
        return
      }
      const id = savedId ?? (await diary.saveMeal(label, meal.entries)).id
      setSavedId(id)
      if (planned) {
        await patchSettings({ mealPlan: [...current, { id: newPlanId(), mealId: id, slot: meal.id, days }] })
        toast(t('Planned. It waits in {0} on its days.', own), {
          action: t('See plan'),
          onAction: () => nav('/food/plan')
        })
      } else toast(t('Saved {0}', label))
      close()
    } catch (e) {
      says(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="food-mealmenu">
      <h3>{t('Save as meal')}</h3>
      <TextField
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder={own}
        maxLength={80}
        aria-label={t('Name of the saved meal')}
      />
      <div className="muted small">
        {t('Log these {0} again in one tap, from Saved meals when you add food.', foodsCount(meal.entries.length))}
      </div>
      <div className="sect-b">
        <Row title={t('Plan it on days')}>
          <Switch checked={planned} onChange={setPlanned} />
        </Row>
      </div>
      {planned && (
        <>
          <DayChips days={days} onChange={setDays} label={t('Plan it on days')} />
          <div className="muted small">{t('It waits in {0} on those days, one tap to log.', own)}</div>
        </>
      )}
      <Button variant="primary" disabled={busy} onClick={() => void save()}>
        {planned ? t('Save and plan') : t('Save')}
      </Button>
    </div>
  )
}

/** Opens it at the button. `copyBefore` copies the same meal of the day before into this one. */
export function mealMenu(button: HTMLElement, meal: DiaryMeal, date: string, copyBefore: () => void): void {
  const { openSheet } = useUI.getState()
  const full = meal.entries.length > 0
  menuPopover(button, t('More for {0}', mealLabel(meal)), [
    {
      icon: 'repeat',
      label: date === todayISO() ? t('Copy from yesterday') : t('Copy from the day before'),
      onClick: copyBefore
    },
    // an empty meal has nothing to copy on or to save
    full && {
      icon: 'copy',
      label: t('Copy to…'),
      onClick: () => void openSheet(close => <CopyTo meal={meal} date={date} close={close} />)
    },
    full && {
      icon: 'star',
      label: t('Save as meal'),
      onClick: () => void openSheet(close => <SaveMeal meal={meal} date={date} close={close} />)
    },
    // its foods at the amounts logged, in a new recipe that can then take their place (views/RecipeEdit.tsx)
    meal.entries.some(e => e.foodId) && {
      icon: 'note',
      label: t('Make a recipe'),
      onClick: () => nav('/food/recipes/new?' + new URLSearchParams({ from: 'meal', meal: meal.id, date }).toString())
    }
  ])
}
