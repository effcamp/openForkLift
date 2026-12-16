// The diary's day: a day back or ahead with the arrows, any other from a calendar behind the date
// (it has a Today button). The arrows keep their place whatever day is shown.
import { t } from '@forklift/core/i18n'
import { fmtDate } from '@forklift/core/format'
import { shiftDay } from '../lib/food-day.ts'
import { lastPlanDay } from '../lib/food-plan.ts'
import { datePickerSheet } from './DateField.tsx'
import Icon from './Icon.tsx'

/** "Today", "Yesterday", or the date. */
function dayTitle(date: string, today: string): string {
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
      <button
        type="button"
        className="food-daybar-d"
        aria-haspopup="dialog"
        aria-label={t('{0}, pick another day', title)}
        onClick={() => datePickerSheet({ value: date, max: last, label: t('Day'), onPick: go })}
      >
        <Icon name="calendar" />
        {title}
      </button>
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
