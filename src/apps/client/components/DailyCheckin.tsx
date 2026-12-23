// The daily check-in (lib/daily-form.ts): four questions of three choices, bad on the left and good on the right, all
// optional. <CheckinQuestions> is the questions, for Home's card (components/DailyCheckinCard.tsx) and for the sheet before a
// workout below, which adds Start and, on a rough day, the offer to go lighter (never picked for you). Opened by
// sheets/StartWorkout.tsx startFlow; switched in Settings → Workout → Before and during.
import { useEffect, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { Button, Segmented } from './ui.tsx'
import Icon from './Icon.tsx'
import { useStore } from '../store/useStore.ts'
import {
  CHOICES,
  FORM_KEYS,
  asksWhere,
  isRough,
  suggestSleep,
  tapAnswer,
  tapSpot,
  type DayForm,
  type FormKey,
  type Lighter
} from '../lib/daily-form.ts'
import { SPOTS, firstSpots, type SpotId } from '../lib/sore-spots.ts'

export type { FormKey, Lighter } from '../lib/daily-form.ts'

// Each question: its icon, its name, and the words of its three choices.
export const FORM_ROWS: Record<FormKey, () => { icon: string; label: string; words: [string, string, string] }> = {
  sleep: () => ({ icon: 'moon', label: t('Sleep'), words: [t('Poor'), t('OK'), t('Great')] }),
  energy: () => ({ icon: 'bolt', label: t('Energy'), words: [t('Low'), t('OK'), t('High')] }),
  fresh: () => ({ icon: 'figureStrength', label: t('Muscles'), words: [t('Sore'), t('Meh'), t('Fresh')] }),
  calm: () => ({ icon: 'cloud', label: t('Mind'), words: [t('Stressed'), t('OK'), t('Calm')] })
}
/** The word of an answer, 1 to 5. A day from before #487 may hold a 2 or a 4. */
export const wordOf = (k: FormKey, v: number): string => FORM_ROWS[k]().words[v < 3 ? 0 : v === 3 ? 1 : 2]

/** `suggested`: the answer is Health Connect's, and waits for a tap to be yours. */
function Choices({
  k,
  value,
  suggested,
  onTap
}: {
  k: FormKey
  value: number | null
  suggested: boolean
  onTap: (v: number) => void
}) {
  const row = FORM_ROWS[k]()
  const id = 'dfc-' + k
  return (
    <div className="dfc-row">
      <div className="dfc-q" id={id}>
        <Icon name={row.icon} />
        <span>{row.label}</span>
      </div>
      <div className="dfc-scale" role="radiogroup" aria-labelledby={id}>
        {CHOICES.map((n, i) => {
          const on = value === n
          const word = row.words[i]
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={on && suggested ? t('{0}, suggested by Health Connect', word) : undefined}
              className={'dfc-pip' + (on ? (suggested ? ' suggested' : ' on') : '')}
              onClick={() => onTap(n)}
            >
              {word}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Where it is sore, under Sore and Meh: the places trained lately, and the rest behind More, always top to bottom. */
function Where({ where, onTap }: { where: readonly SpotId[]; onTap: (id: SpotId) => void }) {
  // Kept while it is open, so that no button moves or goes under the thumb. What was said before is there too.
  const [first] = useState(() => new Set([...firstSpots(useStore.getState().S, todayISO()), ...where]))
  const [all, setAll] = useState(false)
  const shown = SPOTS.filter(s => all || first.has(s.id))
  return (
    <fieldset className="dfc-where">
      <legend>{t('Where?')}</legend>
      <div className="dfc-spots">
        {shown.map(s => (
          <button
            key={s.id}
            type="button"
            className={'dfc-spot' + (where.includes(s.id) ? ' on' : '')}
            aria-pressed={where.includes(s.id)}
            onClick={() => onTap(s.id)}
          >
            {t(s.name)}
          </button>
        ))}
        {shown.length < SPOTS.length && (
          <button
            type="button"
            className="dfc-spot more"
            aria-label={t('More places')}
            onClick={e => {
              // The button goes: a keyboard or a screen reader goes on at the first place.
              e.currentTarget.parentElement?.querySelector('button')?.focus({ preventScroll: true })
              setAll(true)
            }}
          >
            {t('More')}
          </button>
        )}
      </div>
    </fieldset>
  )
}

function SleptHint({ hours }: { hours: number }) {
  const h = Math.floor(hours),
    min = Math.round((hours - h) * 60)
  return (
    <div className="small dim dfc-hint">
      {t(
        '{0} last night, from Health Connect',
        min ? t('{0} h {1} min', fmtNum(h), fmtNum(min)) : t('{0} h', fmtNum(h))
      )}
    </div>
  )
}

/** The four questions over `form` (suggestSleep). `onForm` gets the answers after each tap, and the question tapped, or
    null for a place. */
export function CheckinQuestions({
  form,
  suggested,
  onForm
}: {
  form: DayForm
  suggested: boolean
  onForm: (next: DayForm, k: FormKey | null) => void
}) {
  return FORM_KEYS.map(k => (
    <div key={k}>
      <Choices
        k={k}
        value={form[k]}
        suggested={k === 'sleep' && suggested}
        onTap={v => onForm(tapAnswer(form, k, v), k)}
      />
      {k === 'sleep' && form.sleepHours != null && <SleptHint hours={form.sleepHours} />}
      {k === 'fresh' && asksWhere(form) && <Where where={form.where} onTap={id => onForm(tapSpot(form, id), null)} />}
    </div>
  ))
}

/**
 * The sheet before a workout. `lighter`: which ways of going lighter this
 * session can take (['load', 'sets'], from lib/daily-form.ts canGoLighter). `sleep`: a promise of
 * last night's sleep from the phone's health store ({ hours } or null), to fill the sleep row.
 * `onDone(form)` starts the workout with the answers, `form.lighter` among them; `onSkip()` starts it as planned.
 */
export default function DailyCheckin({
  lighter = [],
  sleep = null,
  onDone,
  onSkip
}: {
  lighter?: readonly Lighter[]
  sleep?: Promise<{ hours: number | null } | null> | null
  onDone: (form: DayForm) => void
  onSkip: () => void
}) {
  const [given, setGiven] = useState<DayForm | null>(null)
  const [hours, setHours] = useState<number | null>(null)
  const [pick, setPick] = useState<'planned' | Lighter>('planned')
  useEffect(() => {
    if (!sleep || typeof sleep.then !== 'function') return undefined
    let gone = false
    sleep
      .then(r => {
        if (!gone && r?.hours != null && r.hours > 0) setHours(r.hours)
        return undefined
      })
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [sleep])
  const { form, suggested } = suggestSleep(given, hours)
  const rough = isRough(form) && lighter.length > 0
  const options: { value: 'planned' | Lighter; label: string }[] = [
    { value: 'planned', label: t('As planned') },
    ...(lighter.includes('load') ? [{ value: 'load' as const, label: t('10% lighter') }] : []),
    ...(lighter.includes('sets') ? [{ value: 'sets' as const, label: t('One set fewer') }] : [])
  ]
  const answered = FORM_KEYS.some(k => form[k] != null)
  return (
    <div className="dfc">
      <h3>{t('How are you today?')}</h3>
      <div className="muted small dfc-sub">{t('Tap what fits, skip what does not.')}</div>
      <CheckinQuestions form={form} suggested={suggested} onForm={setGiven} />
      {rough && (
        <div className="dfc-light" role="group" aria-label={t('Take it easier today?')}>
          <div className="dfc-light-t">{t('Rough one. Take it easier today?')}</div>
          <Segmented className="seg-inline" options={options} value={pick} onChange={setPick} />
          <div className="small muted">
            {pick === 'planned'
              ? t('Your call. Nothing changes unless you pick it.')
              : t('Just today. This session sits out of progression, so your next targets stay put.')}
          </div>
        </div>
      )}
      <Button
        variant="primary"
        icon="play"
        onClick={() => onDone({ ...form, lighter: rough && pick !== 'planned' ? pick : null })}
      >
        {answered ? t('Start workout') : t('Start without answering')}
      </Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={onSkip}>
        {t('Skip for today')}
      </Button>
    </div>
  )
}
