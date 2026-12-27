// The daily check-in on Home (lib/daily-form.ts), once a day while it is switched on, on rest days too. An answer is saved
// as it is tapped. All good folds it into one quiet line at once, and any other answer does once you come back to Home; a tap
// on the line opens it again. Before the first answer its × puts it away for the day, and leaving it alone is fine too. It
// records and never comments: nothing here says what an answer means, or offers an easier workout.
import { useEffect, useRef, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import type { State } from '@forklift/core/model'
import {
  THINGS,
  allGood,
  checkinMode,
  formOf,
  isAnswered,
  keptHours,
  openDay,
  sayOf,
  withForm,
  type DayForm
} from '../lib/daily-form.ts'
import { SPOTS } from '../lib/sore-spots.ts'
import { useHealthFile } from '../lib/use-health-file.ts'
import { sleepMinOn } from '../lib/vitals.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import CardHead from './CardHead.tsx'
import { CheckinAnswers, THING_WORDS, sleptWord } from './DailyCheckin.tsx'
import Icon from './Icon.tsx'

const update = (fn: (s: State) => void) => useStore.getState().update(fn)

function putAway(today: string) {
  update(s => {
    s.dailyFormDay = today
  })
  useUI.getState().toast(t('Hidden for today. Back tomorrow.'), {
    action: t('Undo'),
    onAction: () =>
      update(s => {
        s.dailyFormDay = null
      })
  })
}

/** What was said, as one line. */
function Folded({ form, onOpen, focus }: { form: DayForm; onOpen: () => void; focus: boolean }) {
  const ref = useRef<HTMLButtonElement>(null)
  // The button that was tapped last has folded away: a keyboard or a screen reader goes on from here, and the line, which is
  // where the top of the card was, stays in sight.
  useEffect(() => {
    if (!focus) return
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [focus])
  const places = SPOTS.filter(s => form.where.includes(s.id)).map(s => t(s.name))
  // An app from before #631 could leave one out, and then the good ones it has don't say All good.
  const partly = THINGS.some(k => form[k] == null)
  const said: { icon: string; word: string; more?: string }[] = allGood(form)
    ? [{ icon: 'check', word: t('All good') }]
    : THINGS.flatMap(k => {
        const { icon, label, between, fine } = THING_WORDS[k]()
        const say = sayOf(form[k])
        if (say === 'between') return [{ icon, word: between }]
        if (say === 'fine' && partly) return [{ icon, word: fine }]
        return say === 'wrong' ? [{ icon, word: label, more: k === 'fresh' ? places.join(', ') : '' }] : []
      })
  if (form.sleep != null) said.push({ icon: 'moon', word: sleptWord(form.sleep) })
  return (
    <button
      ref={ref}
      type="button"
      className="card dfc-line"
      aria-expanded={false}
      aria-label={t('Daily check-in. {0}', said.map(x => (x.more ? `${x.word} (${x.more})` : x.word)).join('. '))}
      onClick={onOpen}
    >
      <span className="dfc-said">
        {said.map(({ icon, word }) => (
          <span key={word}>
            <Icon name={icon} />
            {word}
          </span>
        ))}
      </span>
      <Icon name="chevronDown" className="chev" />
    </button>
  )
}

/** Folds the card again. `focus`: it was opened from the line, which has gone, so a keyboard or a screen reader goes on here. */
function FoldButton({ onFold, focus }: { onFold: () => void; focus: boolean }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: true })
  }, [focus])
  return (
    <button
      ref={ref}
      type="button"
      className="iconbtn"
      onClick={onFold}
      aria-label={t('Fold the daily check-in')}
      aria-expanded
    >
      <Icon name="chevronUp" />
    </button>
  )
}

function Card({ S, today }: { S: State; today: string }) {
  const h = useHealthFile()
  const day = formOf(S, today)
  const answered = isAnswered(day)
  const kept = keptHours(S, today)
  const min = (h?.readVitals ? sleepMinOn(h.vitals, today) : null) ?? (kept && Math.round(kept * 60))
  const form = openDay(day, min)
  // Open until it has an answer; after that as it was last left.
  const [left, setLeft] = useState<'answering' | 'opened' | 'folded' | null>(null)
  if (answered && (!left || left === 'folded'))
    return <Folded form={form} onOpen={() => setLeft('opened')} focus={left === 'folded'} />
  const save = (next: DayForm, all = false) => {
    update(s => {
      s.dayForm = withForm(s.dayForm, today, next)
    })
    setLeft(all && allGood(next) ? 'folded' : left === 'opened' ? 'opened' : 'answering')
  }
  return (
    <div className="card dfc-card" data-checkin-card>
      <CardHead
        icon="moon"
        tint="var(--indigo)"
        title={t('How are you today?')}
        action={
          answered ? (
            <FoldButton onFold={() => setLeft('folded')} focus={left === 'opened'} />
          ) : (
            <button type="button" className="iconbtn" onClick={() => putAway(today)} aria-label={t('Hide for today')}>
              <Icon name="xmark" />
            </button>
          )
        }
      />
      <CheckinAnswers form={form} min={min} onForm={save} />
    </div>
  )
}

export default function DailyCheckinCard({ S }: { S: State }) {
  const today = todayISO()
  return checkinMode(S, today) ? <Card key={today} S={S} today={today} /> : null
}
