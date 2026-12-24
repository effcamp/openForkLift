import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtDate, fmtNum, todayISO, uid } from '@forklift/core/format'
import { NOTE_MAX } from '@forklift/core/history'
import { tappable, useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import {
  SPORTS,
  SPORT_LABEL,
  SPORT_ICON,
  SPORT_PRESETS,
  ACTIVITY_MIN_MAX,
  activitiesOf,
  withActivity,
  activityName,
  kcalText
} from '../lib/activities.ts'
import DateField from './DateField.tsx'
import Icon from './Icon.tsx'
import { Button, Stepper } from './ui.tsx'
import type { State } from '@forklift/core/model'

// Activities (lib/activities.ts): a run, a ride, a padel match. Most arrive by themselves from
// Health Connect, or from an import; this sheet logs one by hand (web, no watch)
// and opens an existing one to fix or remove. Opened from History and a day in the calendar.

/** One activity as lib/activities.ts activitiesOf reads it back. */
export interface Activity {
  id: string
  d: string
  sport: string
  min: number
  km?: number
  at?: number
  title?: string
  note?: string
  kcal?: number
  kcalWithRest?: number
  src: string
}

const LABEL: Record<string, string | undefined> = SPORT_LABEL
const ICON: Record<string, string | undefined> = SPORT_ICON

const SOURCE_LINE: Record<string, string | undefined> = {
  hc: 'From Health Connect',
  ah: 'From Apple Health',
  import: 'From an import',
  or: 'From openRunning'
}

// Distances in the profile's unit: km, or miles next to lb.
const MI = 1.609344
export const distText = (S: State | null | undefined, km: number) =>
  S?.unit === 'lb'
    ? t('{0} mi', fmtNum(Math.round((km / MI) * 10) / 10))
    : t('{0} km', fmtNum(Math.round(km * 10) / 10))

// Where it came from, what logging it does, and what the watch says of it.
function About({ had, sport }: { had?: Activity | null | undefined; sport: string }) {
  const kcal = kcalText(had, t)
  return (
    <>
      {had && SOURCE_LINE[had.src] ? t(SOURCE_LINE[had.src] ?? '') + '. ' : ''}
      {sport === 'walk'
        ? t('A walk shows in your history and calendar and counts as cardio. It adds no sets and tires no muscles.')
        : t(
            'Sport outside the gym. It shows in your history and calendar and tires the muscles it used, but adds no sets.'
          )}
      {kcal && ' ' + t('Your watch estimates {0}.', kcal)}
    </>
  )
}

// What saving says.
const savedText = (had: unknown, sport: string): string => {
  if (had) return t('Saved')
  return sport === 'walk' ? t('Walk logged') : t('{0} logged. Your legs have opinions.', t(LABEL[sport] ?? ''))
}

// The watch's calories are of its own minutes: with other minutes nobody knows them.
function keptOf(had: Activity | null | undefined, min: number): Partial<Activity> {
  if (!had || had.min === min) return had ?? {}
  const { kcal: _k, kcalWithRest: _r, ...rest } = had
  return rest
}

interface ActivityLogProps {
  id?: string | null
  day?: string | null
  close: () => void
}

function ActivityLog({ id = null, day = null, close }: ActivityLogProps) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const had = id ? (activitiesOf(S) as Activity[]).find(a => a.id === id) : null
  const [sport, setSport] = useState(had?.sport || 'run')
  const [min, setMin] = useState<number>(had?.min || (SPORT_PRESETS[1] ?? 60))
  // today until a day is picked, the new one when the sheet is still open after midnight
  const [dSet, setD] = useState(had?.d || day)
  const d = dSet || todayISO()
  const [note, setNote] = useState(had?.note || '')
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const onNoteFocus = useSheetKeyboard(noteRef)
  const save = () => {
    if (!(min >= 1) || d > todayISO()) return
    update((s: State) => {
      s.activities = withActivity(s.activities, id || 'm' + uid(), {
        ...keptOf(had, min),
        d,
        sport,
        min,
        note: note.trim().slice(0, NOTE_MAX),
        src: had?.src || 'manual'
      })
    })
    close()
    toast(savedText(had, sport))
  }
  const remove = () => {
    update((s: State) => {
      s.activities = withActivity(s.activities, id, null)
    })
    close()
    toast(t('Activity removed'))
  }
  return (
    <>
      <h3>{had ? t('Edit activity') : t('Log an activity')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        <About had={had} sport={sport} />
      </div>
      <div
        className="chips rec-kinds"
        role="radiogroup"
        aria-label={t('Sport')}
        style={{ margin: '0 0 12px', flexWrap: 'wrap' }}
      >
        {SPORTS.map(k => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={sport === k}
            className={'chip nocap ichip' + (sport === k ? ' on' : '')}
            onClick={() => setSport(k)}
          >
            <Icon name={ICON[k] ?? 'flag'} />
            {t(LABEL[k] ?? '')}
          </button>
        ))}
      </div>
      <div className="small muted" style={{ marginBottom: 6 }}>
        {t('How long')}
      </div>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {SPORT_PRESETS.map(m => (
          <button
            key={m}
            type="button"
            className={'chip nocap' + (min === m ? ' on' : '')}
            aria-pressed={min === m}
            onClick={() => setMin(m)}
          >
            {t('{0} min', m)}
          </button>
        ))}
        <Stepper
          value={min}
          min={1}
          max={ACTIVITY_MIN_MAX}
          step={5}
          decimal={false}
          onChange={setMin}
          unit={t('min')}
          ariaLabel={t('Minutes')}
        />
      </div>
      <label className="measure-date">
        <span>{t('Date')}</span>
        <DateField value={d} max={todayISO()} onChange={setD} label={t('Date')} />
      </label>
      <textarea
        ref={noteRef}
        className="input"
        rows={2}
        maxLength={NOTE_MAX}
        value={note}
        placeholder={t('How was it? (optional)')}
        onFocus={onNoteFocus}
        onChange={e => setNote(e.target.value)}
      />
      <div style={{ height: 16 }} />
      <Button variant="primary" icon="check" onClick={save} disabled={!(min >= 1)}>
        {t('Save')}
      </Button>
      {had && (
        <>
          <div style={{ height: 8 }} />
          <Button variant="ghost" icon="trash" onClick={remove}>
            {t('Remove')}
          </Button>
        </>
      )}
    </>
  )
}

/** Log a new activity (on `day`, else today), or open the one with `id`. */
export const activitySheet = ({ id = null, day = null }: { id?: string | null; day?: string | null } = {}) =>
  useUI.getState().openSheet((close: () => void) => <ActivityLog id={id} day={day} close={close} />)

/** One activity as a list row, the way History lists a workout. */
export function ActivityRow({ a, showDate = true }: { a: Activity; showDate?: boolean }) {
  const S = useStore(s => s.S)
  return (
    <div className="item act-row" data-activity={a.id} {...tappable(() => activitySheet({ id: a.id }))}>
      <span
        className="lrow-i act-i"
        aria-hidden="true"
        style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19 }}
      >
        <Icon name={ICON[a.sport] ?? 'flag'} />
      </span>
      <div className="grow">
        <div className="tt">{activityName(a, t)}</div>
        <div className="ss">
          {[
            showDate ? fmtDate(a.d, true) : null,
            t('{0} min', a.min),
            a.km ? distText(S, a.km) : null,
            kcalText(a, t),
            a.note
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
      <Icon name="chevronRight" className="chev" />
    </div>
  )
}
