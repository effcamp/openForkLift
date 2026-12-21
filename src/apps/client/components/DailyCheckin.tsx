// The daily-form check-in before a workout (lib/daily-form.ts): four questions of three choices, bad on the left and
// good on the right, all optional, then Start. On a rough day it offers to go lighter, never picks it for you. Opened by
// sheets/StartWorkout.tsx startFlow; switched in Settings → Workout → Before and during.
import { useEffect, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { Button, Segmented } from './ui.tsx'
import Icon from './Icon.tsx'
import {
  CHOICES,
  FORM_KEYS,
  isRough,
  sleepRatingOf,
  type FormAnswers,
  type FormKey,
  type Lighter,
  type SleepSaid
} from '../lib/daily-form.ts'
import { fmtNum } from '@forklift/core/format'

export type { FormKey, Lighter } from '../lib/daily-form.ts'
/** Each answer 1 to 5, or null when skipped. */
export type DailyForm = FormAnswers

// Each question: its icon, its name, and the words of its three choices.
export const FORM_ROWS: Record<FormKey, () => { icon: string; label: string; words: [string, string, string] }> = {
  sleep: () => ({ icon: 'moon', label: t('Sleep'), words: [t('Poor'), t('OK'), t('Great')] }),
  energy: () => ({ icon: 'bolt', label: t('Energy'), words: [t('Low'), t('OK'), t('High')] }),
  fresh: () => ({ icon: 'figureStrength', label: t('Muscles'), words: [t('Sore'), t('Meh'), t('Fresh')] }),
  calm: () => ({ icon: 'cloud', label: t('Mind'), words: [t('Stressed'), t('OK'), t('Calm')] })
}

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

/**
 * `lighter`: which ways of going lighter this
 * session can take (['load', 'sets'], from lib/daily-form.ts canGoLighter). `sleep`: a promise of
 * last night's sleep from the phone's health store ({ hours, platform } or null), to fill the sleep row.
 * `onDone({ form, slept, lighter })` starts the workout; `onSkip()` starts it as planned.
 */
export default function DailyCheckin({
  lighter = [],
  sleep = null,
  onDone,
  onSkip
}: {
  lighter?: readonly Lighter[]
  sleep?: Promise<{ hours: number | null } | null> | null
  onDone: (r: { form: DailyForm; slept: SleepSaid; lighter: Lighter | null }) => void
  onSkip: () => void
}) {
  const [f, setF] = useState<DailyForm>({ sleep: null, energy: null, fresh: null, calm: null })
  const [hours, setHours] = useState<number | null>(null)
  // Whether the sleep row was tapped: until then it is Health Connect's, if it knows the hours.
  const [sleepTapped, setSleepTapped] = useState(false)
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
  const answers: DailyForm = sleepTapped ? f : { ...f, sleep: sleepRatingOf(hours) }
  const tap = (k: FormKey) => (v: number) => {
    // The first tap on a suggested answer makes it yours; on one that is yours already, it takes it back.
    const confirms = k === 'sleep' && !sleepTapped
    if (k === 'sleep') setSleepTapped(true)
    setF({ ...f, [k]: answers[k] === v && !confirms ? null : v })
  }
  const rough = isRough(answers) && lighter.length > 0
  const options: { value: 'planned' | Lighter; label: string }[] = [
    { value: 'planned', label: t('As planned') },
    ...(lighter.includes('load') ? [{ value: 'load' as const, label: t('10% lighter') }] : []),
    ...(lighter.includes('sets') ? [{ value: 'sets' as const, label: t('One set fewer') }] : [])
  ]
  const answered = FORM_KEYS.some(k => answers[k] != null)
  const start = () =>
    onDone({
      form: answers,
      slept: { sleepHours: hours, sleepTapped: answers.sleep == null ? null : sleepTapped },
      lighter: rough && pick !== 'planned' ? pick : null
    })
  const h = Math.floor(hours || 0),
    min = Math.round(((hours || 0) - h) * 60)
  return (
    <div className="dfc">
      <h3>{t('How are you today?')}</h3>
      <div className="muted small dfc-sub">{t('Tap what fits, skip what does not.')}</div>
      {FORM_KEYS.map(k => (
        <div key={k}>
          <Choices k={k} value={answers[k]} suggested={k === 'sleep' && !sleepTapped} onTap={tap(k)} />
          {k === 'sleep' && hours != null && hours > 0 && (
            <div className="small dim dfc-hint">
              {t(
                '{0} last night, from Health Connect',
                min ? t('{0} h {1} min', fmtNum(h), fmtNum(min)) : t('{0} h', fmtNum(h))
              )}
            </div>
          )}
        </div>
      ))}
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
      <Button variant="primary" icon="play" onClick={start}>
        {answered ? t('Start workout') : t('Start without answering')}
      </Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={onSkip}>
        {t('Skip for today')}
      </Button>
    </div>
  )
}
