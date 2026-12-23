import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { weighInOff } from '../lib/weigh-in-check.ts'
import { fmtNum, todayISO } from '@forklift/core/format'
import { lastBW } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import DateField from '../components/DateField.tsx'
import { Button } from '../components/ui.tsx'
import {
  addWeighIn,
  editWeighIn,
  readingsOf,
  allReadings,
  defaultTimeFor,
  cleanTime,
  timeOf,
  DEFAULT_TIME
} from '@forklift/core/weigh-ins'
import { moveValues } from '@forklift/core/scale-log'
import { confirmSheet } from './ConfirmSheet.tsx'
import { WeighInRow } from './WeighInRow.tsx'
import { weighInsSheet } from './WeighInsSheet.tsx'
import { bwTooHeavy, WeightInput } from './WeightInput.tsx'
import { toast, ui } from './shared.ts'

/* ============================ body weight ============================ */
// A weigh-in has a time (#859): a day can hold several, and the profile's daily value
// (Settings → Units, core/weigh-ins.ts) picks the one the charts and the trend use. `edit` opens
// one weigh-in ({ d, id }) to change; `initial` is a weight an assistant heard (lib/voice.ts).
export interface BwSheetOpts {
  onDone?: (w: number) => void
  /** A weight an assistant heard. */
  initial?: number | string | null
  /** The weigh-in to change. */
  edit?: { d: string; id: string | number }
}
function BwSheet({ onDone, close, initial, edit }: BwSheetOpts & { close: () => void }) {
  const st = useStore(s => s.S)
  const unit = st.unit
  const bw = lastBW(st)
  const editing = useMemo(
    () =>
      edit
        ? (readingsOf((st.bodyweight ?? []).find(b => b.d === edit.d)).find(r => r.id === String(edit.id)) ?? null)
        : null,
    []
  )
  const [v, setV] = useState<number>(
    editing ? editing.w : Number(initial) > 0 ? Math.round(Number(initial) * 10) / 10 : bw ? bw.w! : 70
  )
  // Today until a day is picked, the new one when the sheet is still open after midnight.
  const today = todayISO()
  const [day, setDay] = useState(editing ? edit!.d : null)
  const date = day ?? today
  // Now for today; another day starts on the time of its first weigh-in, or 08:00. Once picked
  // by hand, the time stays when the date changes.
  const [time, setTime] = useState(editing ? editing.at || DEFAULT_TIME : timeOf(Date.now()))
  const [timeSet, setTimeSet] = useState(!!editing)
  const [timeFor, setTimeFor] = useState(date)
  if (timeFor !== date) {
    setTimeFor(date)
    if (!timeSet) setTime(defaultTimeFor(st, date, today))
  }
  const save = () => {
    const n = Math.round((v || 0) * 10) / 10
    if (!n || n <= 0) {
      toast(t('Enter a valid weight'))
      return
    }
    if (bwTooHeavy(n, unit)) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) {
      toast(t('Choose a valid date'))
      return
    }
    const at = cleanTime(time) || (date === todayISO() ? timeOf(Date.now()) : DEFAULT_TIME)
    const commit = () => {
      editGymRecords(s => {
        if (edit && editing) {
          editWeighIn(s, edit.d, edit.id, { d: date, at, w: n })
          if (date !== edit.d || at !== editing.at) moveValues(s, String(edit.id), date, at)
        } else addWeighIn(s, { d: date, at, w: n })
      })
      close()
      if (onDone) onDone(n)
      else toast(editing ? t('Weigh-in updated') : t('Weight saved'))
    }
    // Far off the last weigh-in (lib/weigh-in-check.ts) asks first, the way a mistyped set does.
    // An edit is a correction already, and a first weigh-in has nothing to be off from.
    if (!editing && bw && weighInOff(n, bw.w)) {
      const kg = (x: number | null) => fmtNum(x) + ' ' + unit
      confirmSheet({
        title: t('Is that right?'),
        message: t('{0} is more than 15% off your last weigh-in, {1}.', kg(n), kg(bw.w)),
        confirmText: t('Fix it'),
        cancelText: t('Save as typed'),
        onCancel: commit
      })
      return
    }
    commit()
  }
  const recent = useMemo(() => allReadings(st.bodyweight).reverse().slice(0, 3), [st.bodyweight])
  return (
    <>
      <h3>{editing ? t('Edit weigh-in') : t('Log body weight')}</h3>
      <div className="row bw-when">
        <label className="measure-date">
          <span>{t('Date')}</span>
          <DateField value={date} max={todayISO()} onChange={setDay} label={t('Date')} />
        </label>
        <label className="measure-date bw-time">
          <span>{t('Time')}</span>
          <input
            type="time"
            className="timef"
            value={time}
            aria-label={t('Time')}
            onChange={e => {
              setTime(e.target.value)
              setTimeSet(true)
              setDay(date) // a time typed is a time on the day shown
            }}
          />
        </label>
      </div>
      <WeightInput value={v} setValue={setV} unit={unit} />
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
      {!editing && recent.length > 0 && (
        <>
          <h4 className="sec">{t('Recent weigh-ins')}</h4>
          <div className="list" style={{ gap: 0 }}>
            {recent.map(r => (
              <WeighInRow key={r.d + '|' + r.id} d={r.d} r={r} unit={unit} />
            ))}
          </div>
          {allReadings(st.bodyweight).length > recent.length && (
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
              <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={weighInsSheet}>
                {t('All weigh-ins')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  )
}
export function bwSheet(opts: BwSheetOpts = {}) {
  const h = ui().openSheet(close => <BwSheet {...opts} close={close} />)
  return h
}
