// The daily check-in on Home (lib/daily-form.ts), once a day while it is switched on, on rest days too. An answer is saved
// as it is tapped. With all four answered it folds into one quiet line, and so does a day answered in part once you
// come back to Home; a tap on the line opens it again. Before the first answer its × puts it away for the day. It
// records and never comments: nothing here says what an answer means, or offers a lighter session.
import { useEffect, useRef, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import type { State } from '@forklift/core/model'
import {
  FORM_KEYS,
  allAnswered,
  asksWhere,
  checkinMode,
  formOf,
  onlySuggested,
  suggestSleep,
  withForm,
  type DayForm,
  type FormKey
} from '../lib/daily-form.ts'
import { SPOTS } from '../lib/sore-spots.ts'
import { useHealthFile } from '../lib/use-health-file.ts'
import { sleepHoursOn } from '../lib/vitals.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import CardHead from './CardHead.tsx'
import { CheckinQuestions, FORM_ROWS, wordOf } from './DailyCheckin.tsx'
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

/** The answers as one line: each question's icon and the word chosen. */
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
  const said = FORM_KEYS.flatMap(k => {
    const v = form[k]
    if (v == null) return []
    const at = k === 'fresh' && places.length ? ` (${places.join(', ')})` : ''
    return [{ k, word: wordOf(k, v), text: `${FORM_ROWS[k]().label}: ${wordOf(k, v)}${at}` }]
  })
  return (
    <button
      ref={ref}
      type="button"
      className="card dfc-line"
      aria-expanded={false}
      aria-label={t('Daily check-in. {0}', said.map(x => x.text).join('. '))}
      onClick={onOpen}
    >
      <span className="dfc-said">
        {said.map(({ k, word }) => (
          <span key={k}>
            <Icon name={FORM_ROWS[k]().icon} />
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
  const stored = formOf(S, today)
  const { form, suggested } = suggestSleep(stored, h?.readVitals ? sleepHoursOn(h.vitals, today) : null)
  // Open until it has an answer; after that as it was last left.
  const [left, setLeft] = useState<'answering' | 'opened' | 'folded' | null>(null)
  if (stored && (!left || left === 'folded')) {
    // As the open card has it: a suggested sleep follows what the watch sends later.
    const said = { ...form, sleep: stored.sleep == null ? null : form.sleep }
    return <Folded form={said} onOpen={() => setLeft('opened')} focus={left === 'folded'} />
  }
  const save = (next: DayForm, k: FormKey | null) => {
    update(s => {
      // With the last answer taken back, the sleep that was filled in beside it is no check-in.
      s.dayForm = withForm(s.dayForm, today, onlySuggested(next) ? null : next)
    })
    // The last answer folds it, unless that one asks where. Opened again to change something, it stays open.
    const last = k && !allAnswered(form) && allAnswered(next) && !(k === 'fresh' && asksWhere(next))
    setLeft(last ? 'folded' : left === 'opened' ? 'opened' : 'answering')
  }
  return (
    <div className="card dfc-card" data-checkin-card>
      <CardHead
        icon="moon"
        tint="var(--indigo)"
        title={t('How are you today?')}
        action={
          stored ? (
            <FoldButton onFold={() => setLeft('folded')} focus={left === 'opened'} />
          ) : (
            <button type="button" className="iconbtn" onClick={() => putAway(today)} aria-label={t('Hide for today')}>
              <Icon name="xmark" />
            </button>
          )
        }
      />
      <div className="dfc-tight">
        <CheckinQuestions form={form} suggested={suggested} onForm={save} />
      </div>
    </div>
  )
}

export default function DailyCheckinCard({ S }: { S: State }) {
  const today = todayISO()
  return checkinMode(S, today) ? <Card key={today} S={S} today={today} /> : null
}
