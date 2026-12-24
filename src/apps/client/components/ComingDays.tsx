// The next seven days on Lift, for a loop (#586): what is set for each, and a tap to set or change it (the day sheet,
// sheets/DayOverrideSheet.tsx). A day nothing is set for says "Open", in the quiet grey: what is next in the loop is
// named on the first of them alone, and moves on with the training (core/coming-days.ts).
import { DAYS, fmtDate, todayISO } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { comingDays, type ComingDay } from '@forklift/core/coming-days'
import { weekdayOf } from '@forklift/core/time'
import type { State } from '@forklift/core/model'
import { dayOverrideSheet } from '../sheets.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import Icon from './Icon.tsx'

/** What is set for the day, and the few words beside it. */
function wordsOf(S: State, d: ComingDay): { title: string; side: string } {
  const name = (id: string) => S.routines.find(r => r.id === id)?.name ?? id
  if (d.kind === 'done') {
    const names = S.workouts.filter(w => w.d === d.iso).map(w => w.name)
    return { title: names.filter(Boolean).join(' + ') || t('Workout'), side: t('Done') }
  }
  if (d.kind === 'rest') return { title: t('Rest day'), side: d.by === 'loop' ? t('From the loop') : t('Set') }
  if (d.kind === 'planned')
    return { title: d.ids.map(name).join(' + '), side: d.by === 'weekday' ? t('Fixed day') : t('Set') }
  return { title: t('Open'), side: d.next ? t('Next: {0}', name(d.next)) : '' }
}

function iconOf(S: State, d: ComingDay): string {
  if (d.kind === 'done') return 'check'
  if (d.kind === 'rest') return 'moon'
  return d.kind === 'planned' ? glyphOf(S.routines.find(r => r.id === d.ids[0])?.emoji) : 'plus'
}

function Day({ S, d, today }: { S: State; d: ComingDay; today: string }) {
  const { title, side } = wordsOf(S, d)
  const isToday = d.iso === today
  return (
    <button
      type="button"
      className={'coming-day is-' + d.kind}
      data-coming={d.iso}
      aria-label={[isToday ? t('Today') : fmtDate(d.iso, true), title, side].filter(Boolean).join(', ')}
      onClick={() => dayOverrideSheet(d.iso)}
    >
      <span className={'coming-n' + (isToday ? ' today' : '')}>
        {isToday ? t('Today') : `${t(DAYS[weekdayOf(d.iso)])} ${Number(d.iso.slice(8))}`}
      </span>
      <span className="coming-i" aria-hidden="true">
        <Icon name={iconOf(S, d)} />
      </span>
      <span className="coming-w">
        <span className="coming-t">{title}</span>
        {side && <span className="coming-s">{side}</span>}
      </span>
      <Icon name="chevronRight" className="chev" />
    </button>
  )
}

export default function ComingDays({ S }: { S: State }) {
  const today = todayISO()
  return (
    <section aria-label={t('The next 7 days')}>
      <h4 className="sec">{t('The next 7 days')}</h4>
      <div className="card coming">
        {comingDays(S, today).map(d => (
          <Day key={d.iso} S={S} d={d} today={today} />
        ))}
      </div>
      <p className="sect-f">
        {t('Tap a day to set a rest or a routine. On an open day you train what is next in the loop.')}
      </p>
    </section>
  )
}
