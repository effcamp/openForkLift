// The daily check-in (lib/daily-form.ts): All good, or what is wrong, and last night's sleep, which needs no answer.
// <CheckinAnswers> is the answers, for Home's card (components/DailyCheckinCard.tsx) and for the sheet before a
// workout below, which adds Start. The answers are kept and change nothing about the workout. Opened by
// sheets/StartWorkout.tsx startFlow; switched in Settings → Workout → Before and during.
import { useEffect, useState, type ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { Button } from './ui.tsx'
import Icon from './Icon.tsx'
import { useStore } from '../store/useStore.ts'
import {
  FINE,
  THINGS,
  WRONG,
  allGood,
  isAnswered,
  openDay,
  sayOf,
  tapAllGood,
  tapSleep,
  tapSpot,
  tapThing,
  type DayForm,
  type Thing
} from '../lib/daily-form.ts'
import { SPOTS, firstSpots, type SpotId } from '../lib/sore-spots.ts'

/** What can be wrong: its icon and its words, and how the middle and the good answer of before #631 read. */
export const THING_WORDS: Record<Thing, () => { icon: string; label: string; between: string; fine: string }> = {
  energy: () => ({ icon: 'bolt', label: t('Tired'), between: t('Energy OK'), fine: t('Energy high') }),
  fresh: () => ({ icon: 'figureStrength', label: t('Sore'), between: t('Muscles meh'), fine: t('Muscles fresh') }),
  calm: () => ({ icon: 'cloud', label: t('Stressed or headache'), between: t('Mind OK'), fine: t('Mind calm') })
}
export const sleptWord = (v: number): string =>
  sayOf(v) === 'wrong' ? t('Slept badly') : sayOf(v) === 'fine' ? t('Slept well') : t('Slept OK')

/** One answer to tap: on or off. */
function Pick({ on, className = '', onTap, children }: PickProps) {
  return (
    <button type="button" className={'dfc-pick ' + className + (on ? ' on' : '')} aria-pressed={on} onClick={onTap}>
      {children}
    </button>
  )
}
interface PickProps {
  on: boolean
  className?: string
  onTap: () => void
  children: ReactNode
}

/** Where it is sore, under Sore: the places trained lately, and the rest behind More, always top to bottom. */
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

const hoursAndMinutes = (min: number): string => {
  const h = Math.floor(min / 60),
    rest = Math.round(min % 60)
  return rest ? t('{0} h {1} min', fmtNum(h), fmtNum(rest)) : t('{0} h', fmtNum(h))
}

/** Last night: what was measured, and what can be said over it. Neither needs an answer. */
function Sleep({ form, min, onForm }: { form: DayForm; min: number | null; onForm: (next: DayForm) => void }) {
  const measured = min ?? (form.sleepHours == null ? null : Math.round(form.sleepHours * 60))
  return (
    <div className="dfc-sleep" role="group" aria-labelledby="dfc-sleep">
      <div className="dfc-q" id="dfc-sleep">
        <Icon name="moon" />
        <span>
          {t('Sleep')}
          {measured != null && <small>{hoursAndMinutes(measured)}</small>}
        </span>
      </div>
      <div className="dfc-picks">
        {[WRONG, FINE].map(v => (
          <Pick key={v} on={sayOf(form.sleep) === sayOf(v)} onTap={() => onForm(tapSleep(form, v))}>
            {sleptWord(v)}
          </Pick>
        ))}
      </div>
    </div>
  )
}

/** The answers over `form` (openDay). `min`: the minutes slept that Health Connect has. `onForm` gets the answers after each
    tap, and whether that was All good. */
export function CheckinAnswers({
  form,
  min,
  onForm
}: {
  form: DayForm
  min: number | null
  onForm: (next: DayForm, all?: boolean) => void
}) {
  return (
    <>
      <Pick className="all" on={allGood(form)} onTap={() => onForm(tapAllGood(form), true)}>
        {t('All good')}
      </Pick>
      <div className="dfc-picks things">
        {THINGS.map(k => (
          <Pick key={k} on={sayOf(form[k]) === 'wrong'} onTap={() => onForm(tapThing(form, k))}>
            {THING_WORDS[k]().label}
          </Pick>
        ))}
      </div>
      {sayOf(form.fresh) === 'wrong' && <Where where={form.where} onTap={id => onForm(tapSpot(form, id))} />}
      <Sleep form={form} min={min} onForm={next => onForm(next)} />
    </>
  )
}

/**
 * The sheet before a workout. `sleep`: a promise of the minutes slept last night from the phone's health store, or null.
 * `onDone(form)` starts the workout with the answers, if there are any, `onSkip()` without.
 */
export default function DailyCheckin({
  sleep = null,
  onDone,
  onSkip
}: {
  sleep?: Promise<number | null> | null
  onDone: (form: DayForm) => void
  onSkip: () => void
}) {
  const [given, setGiven] = useState<DayForm | null>(null)
  const [min, setMin] = useState<number | null>(null)
  useEffect(() => {
    if (!sleep) return undefined
    let gone = false
    sleep
      .then(m => {
        if (!gone && m) setMin(m)
        return undefined
      })
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [sleep])
  const form = openDay(given, min)
  return (
    <div className="dfc">
      <h3>{t('How are you today?')}</h3>
      <CheckinAnswers form={form} min={min} onForm={setGiven} />
      <Button variant="primary" icon="play" onClick={() => onDone(form)}>
        {isAnswered(form) ? t('Start workout') : t('Start without answering')}
      </Button>
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={onSkip}>
        {t('Skip for today')}
      </Button>
    </div>
  )
}
