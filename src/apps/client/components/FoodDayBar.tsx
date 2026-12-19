// The diary's day: a day back or ahead with the arrows (or a swipe on the totals, views/Food.tsx),
// back to today with a tap on the day's name, and any other from the calendar beside it, which shows
// what was logged. The arrows keep their place whatever day is shown.
import { t } from '@forklift/core/i18n'
import { fmtDate } from '@forklift/core/format'
import { shiftDay } from '../lib/food-day.ts'
import { lastPlanDay } from '../lib/food-plan.ts'
import { foodCalendarSheet } from './FoodCalendar.tsx'
import Icon from './Icon.tsx'

/** "Today", "Yesterday", or the date. */
export function dayTitle(date: string, today: string): string {
  if (date === today) return t('Today')
  if (date === shiftDay(today, -1)) return t('Yesterday')
  if (date === shiftDay(today, 1)) return t('Tomorrow')
  return fmtDate(date, true)
}

export default function FoodDayBar({ date, today, go }: { date: string; today: string; go: (day: string) => void }) {
  const title = dayTitle(date, today)
  const last = lastPlanDay(today)
  return (
    <div className="food-daybar">
      <button type="button" className="iconbtn" aria-label={t('Previous day')} onClick={() => go(shiftDay(date, -1))}>
        <Icon name="chevronLeft" />
      </button>
      <div className="food-daybar-m">
        <button
          type="button"
          className="food-daybar-d"
          disabled={date === today}
          aria-label={date === today ? title : t('{0}, back to today', title)}
          onClick={() => go(today)}
        >
          {title}
        </button>
        <button
          type="button"
          className="food-daybar-c"
          aria-haspopup="dialog"
          aria-label={t('Calendar')}
          onClick={() => foodCalendarSheet(date, go)}
        >
          <Icon name="calendar" />
        </button>
      </div>
      <button
        type="button"
        className="iconbtn"
        aria-label={t('Next day')}
        disabled={date >= last}
        onClick={() => go(shiftDay(date, 1))}
      >
        <Icon name="chevronRight" />
      </button>
    </div>
  )
}
