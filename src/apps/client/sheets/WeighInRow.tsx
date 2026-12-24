import { useId, useState, type ReactNode } from 'react'
import { editGymRecords } from '../store/gym-records.ts'
import { fmtClockTime, fmtDate, fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import { courseLabel, type SaidLine } from '../lib/scale-course.ts'
import { removeWeighIn, restoreWeighIn, type Reading } from '@forklift/core/weigh-ins'
import { isOurs } from '@forklift/core/scale-log'
import { bwSheet } from './BodyWeightSheet.tsx'
import { confirmSheet } from './ConfirmSheet.tsx'
import { ui } from './shared.ts'

// One weigh-in with its delete button, in the log sheet's recent three and in the full list.
// Tapping the date and time opens it to change its weight, time or day (#859).
// The full list asks first (`confirm`): it is months of history scrolled through on a phone, and a
// stray tap on one of its trash buttons took a past weigh-in with nothing to bring it back. The log
// sheet's three are the ones just typed, where taking back a typo in one tap is the point.
// Either way the toast offers Undo (#756): the weigh-in comes back as it was, as an edit of
// now, so a device that synced the removal gets it back too. `dayShown` false leaves the date out (it heads the day's group).
// With `said`, what a scale gave with it (#587), a tap opens that below the row instead, with the button to edit in it.
export function WeighInRow({
  d,
  r,
  unit,
  confirm = false,
  dayShown = true,
  said
}: {
  d: string
  r: Reading
  unit: string | undefined
  confirm?: boolean
  dayShown?: boolean
  /** Worked out only for a row that is open: there can be thousands. */
  said?: (() => { lines: SaidLine[]; from: string | null }) | undefined
}) {
  const [open, setOpen] = useState(false)
  const panel = useId()
  const time = fmtClockTime(r.at)
  const delEntry = () => {
    let undo: ReturnType<typeof removeWeighIn> = null
    editGymRecords(s => {
      undo = removeWeighIn(s, d, r.id)
    })
    if (!undo) return
    ui().toast(t('Weigh-in deleted'), {
      action: t('Undo'),
      onAction: () =>
        editGymRecords(s => {
          restoreWeighIn(s, undo)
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
  const edit = () => bwSheet({ edit: { d, id: r.id } })
  const whenShown: ReactNode = (
    <>
      {when}
      {r.src && r.src !== 'import' && <Icon name={isOurs(r.src) ? 'scale' : 'heart'} className="bw-src" />}
    </>
  )
  const row = (
    <div className={'row between bw-row' + (dayShown ? '' : ' bw-sub') + (open ? ' is-open' : '')} data-reading={r.id}>
      {said ? (
        <button
          type="button"
          className="bw-when-btn bw-opens small muted"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={open ? panel : undefined}
          aria-label={t('What the scale said') + ', ' + whenSaid}
        >
          {whenShown}
          <Icon name={open ? 'chevronUp' : 'chevronDown'} />
        </button>
      ) : (
        <button
          type="button"
          className="bw-when-btn small muted"
          onClick={edit}
          aria-label={t('Edit weigh-in') + ', ' + whenSaid}
        >
          {whenShown}
        </button>
      )}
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
  if (!said || !open) return row
  const { lines, from } = said()
  return (
    <>
      {row}
      <div className="bw-said" id={panel}>
        <dl>
          {lines.map(l => (
            <div key={l.kind}>
              <dt>{courseLabel(l.kind)}</dt>
              <dd>
                {l.beside && <i>{l.beside}</i>}
                <b>{l.value}</b>
              </dd>
            </div>
          ))}
        </dl>
        {from && <p className="small dim">{from}</p>}
        <Button size="sm" icon="pencil" onClick={edit} aria-label={t('Edit weigh-in') + ', ' + whenSaid}>
          {t('Edit weigh-in')}
        </Button>
      </div>
    </>
  )
}
