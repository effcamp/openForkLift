import { editGymRecords } from '../store/gym-records.ts'
import { fmtClockTime, fmtDate, fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import type { Reading } from '@forklift/core/weigh-ins'
import { isOurs, removeWithValues, restoreWithValues } from '@forklift/core/scale-log'
import { bwSheet } from './BodyWeightSheet.tsx'
import { confirmSheet } from './ConfirmSheet.tsx'
import { ui } from './shared.ts'

// One weigh-in with its delete button, in the log sheet's recent three and in the full list.
// Tapping the date and time opens it to change its weight, time or day (#859).
// The full list asks first (`confirm`): it is months of history scrolled through on a phone, and a
// stray tap on one of its trash buttons took a past weigh-in with nothing to bring it back. The log
// sheet's three are the ones just typed, where taking back a typo in one tap is the point.
// Either way the toast offers Undo (#756): the weigh-in comes back as it was, and the store
// records it as added back (stampDeletions, or the reading stamped anew), so a device that synced
// the removal keeps it too. `dayShown` false leaves the date out (it heads the day's group).
export function WeighInRow({
  d,
  r,
  unit,
  confirm = false,
  dayShown = true
}: {
  d: string
  r: Reading
  unit: string | undefined
  confirm?: boolean
  dayShown?: boolean
}) {
  const time = fmtClockTime(r.at)
  const delEntry = () => {
    let undo: ReturnType<typeof removeWithValues> = null
    editGymRecords(s => {
      undo = removeWithValues(s, d, r.id)
    })
    if (!undo) return
    ui().toast(t('Weigh-in deleted'), {
      action: t('Undo'),
      onAction: () =>
        editGymRecords(s => {
          restoreWithValues(s, undo)
        })
    })
  }
  const when = [dayShown ? fmtDate(d, true) : '', time].filter(Boolean).join(' · ') || fmtDate(d, true)
  // For a screen reader the day is always said (P4): a day's second weigh-in shows only its time,
  // and "Delete weigh-in, 6:30 AM" would be the name of one button per day.
  const whenSaid = [fmtDate(d, true), time].filter(Boolean).join(' · ')
  const ask = () =>
    confirmSheet({
      title: t('Delete weigh-in?'),
      message: `${[fmtDate(d, true), time].filter(Boolean).join(' · ')} · ${fmtNum(r.w)} ${unit}`,
      confirmText: t('Delete'),
      danger: true,
      onConfirm: delEntry
    })
  return (
    <div className={'row between bw-row' + (dayShown ? '' : ' bw-sub')} data-reading={r.id}>
      <button
        type="button"
        className="bw-when-btn small muted"
        onClick={() => bwSheet({ edit: { d, id: r.id } })}
        aria-label={t('Edit weigh-in') + ', ' + whenSaid}
      >
        {when}
        {r.src && r.src !== 'import' && <Icon name={isOurs(r.src) ? 'scale' : 'heart'} className="bw-src" />}
      </button>
      <span className="row" style={{ gap: 12 }}>
        <b>
          {fmtNum(r.w)} {unit}
        </b>
        <button
          className="iconbtn"
          data-tour="weighin-del"
          style={{ width: 32, height: 30, borderRadius: 8, fontSize: 'var(--fs-subhead)', color: 'var(--red)' }}
          onClick={confirm ? ask : delEntry}
          aria-label={t('Delete weigh-in') + ', ' + whenSaid}
        >
          <Icon name="trash" />
        </button>
      </span>
    </div>
  )
}
