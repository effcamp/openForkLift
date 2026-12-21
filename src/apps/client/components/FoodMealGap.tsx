// A main meal with nothing logged in it, on a day that is over: skipped, or forgotten? Only a day with
// nothing missing counts towards what you burn (the weekly check-in, Stats → Food and weight), and
// nobody but you knows which it was. One question at a time, the newest first, for the last week on
// today's diary, or for the day you are looking at. A meal you seldom log is not asked about; the
// server decides (nutrition's lib/full-days.ts).
import { useMutation, useQuery } from '@tanstack/react-query'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtDate } from '@forklift/core/format'
import { mealLabel } from '../lib/food-labels.ts'
import { gapsChanged } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { Button } from './ui.tsx'
import type { MealGap } from '@forklift/contract/food/types'
import { addDays } from '@forklift/core/time'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

/** Answers for a meal, with Undo, which works too when the card or the diary is gone by then. */
function useAnswer() {
  const { mutate } = useMutation(
    trpc.food.diary.answerGap.mutationOptions({
      onSuccess: async (_, { answer, ...gap }) => {
        await gapsChanged()
        if (answer)
          toast(answer === 'skipped' ? t('Noted: the day counts without it.') : t('Noted: that day is left out.'), {
            action: t('Undo'),
            onAction: () => mutate({ ...gap, answer: null })
          })
      },
      onError: e => toast(e.message)
    })
  )
  return (gap: MealGap, answer: 'skipped' | 'unknown') => mutate({ date: gap.date, mealSlot: gap.mealSlot, answer })
}

export function FoodMealGap({ date, today, go }: { date: string; today: string; go: (d: string) => void }) {
  const onToday = date === today
  const range = onToday ? { from: addDays(today, -7), to: addDays(today, -1) } : { from: date, to: date }
  const { data } = useQuery(
    trpc.food.diary.gaps.queryOptions(range, { enabled: date <= today, select: (r): MealGap[] => r.items })
  )
  const answer = useAnswer()
  const gap = data?.[0]
  if (!gap) return null
  const name = mealLabel({ id: gap.mealSlot, name: gap.name })
  const day = gap.date === addDays(today, -1) ? t('yesterday') : t('on {0}', fmtDate(gap.date, true))
  return (
    <div className="card food-gap">
      <b>{onToday ? t('Nothing in {0} {1}', name, day) : t('Nothing in {0}', name)}</b>
      <p className="muted small">
        {t('Did you skip it, or forget to log it? A day counts only when nothing is missing.')}
      </p>
      <div className="food-gap-btns">
        <Button size="sm" variant="tinted" onClick={() => answer(gap, 'skipped')}>
          {t('Skipped it')}
        </Button>
        {onToday && (
          <Button size="sm" onClick={() => go(gap.date)}>
            {t('Log it')}
          </Button>
        )}
        <Button size="sm" variant="plain" onClick={() => answer(gap, 'unknown')}>
          {t('Don’t remember')}
        </Button>
      </div>
    </div>
  )
}
