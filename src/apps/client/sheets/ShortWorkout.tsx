// "Short on time" (issue #476): the quick version of a workout before it starts, or of what is left of one that
// runs. How it is made is core/short-session.ts; here you pick the minutes, and take an exercise out or put it back.
import { hasOpenSets, isSkipped } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import type { Entry } from '@forklift/core/model'
import { SHORT_CHOICES, SHORT_CHOICES_LEFT } from '@forklift/core/short-session'
import { useMemo, useState, type ReactNode } from 'react'
import { Button, Segmented } from '../components/ui.tsx'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.ts'
import { minutesLeft, shortOnAt, shortRest, shortStart, withOut } from '../lib/short-session.ts'
import { sessionMinutes } from '../lib/time-left.ts'
import { changeRest, runInTheWay } from './change-rest.ts'
import { SessionLines } from './SessionLines.tsx'
import { S, ui, update } from './shared.ts'
import { startFlow } from './StartWorkout.tsx'

interface ShortProps {
  title: string
  intro: string
  choices: readonly number[]
  initial: number
  /** The short version for these minutes, and how long some version of it takes. */
  plan: (minutes: number) => Entry[]
  minutesOf: (entries: Entry[]) => number
  /** The way on, for the version on screen. */
  foot: (entries: Entry[], minutes: number) => ReactNode
}

function ShortWorkout({ title, intro, choices, initial, plan, minutesOf, foot }: ShortProps) {
  const [minutes, setMinutes] = useState(initial)
  // What you took out or put back yourself, by its place in the list.
  const [own, setOwn] = useState<Record<number, boolean>>({})
  // Built once per choice of minutes: a sync while the sheet is open must not move the list under the thumb.
  // oxlint-disable-next-line react-hooks/exhaustive-deps, react/memo-dependencies
  const short = useMemo(() => plan(minutes), [minutes])
  const entries = short.map((e, i) => withOut(e, own[i] ?? isSkipped(e)))
  const takes = minutesOf(entries)
  return (
    <div data-short-workout>
      <h3 style={{ marginBottom: 2 }}>{t('Short on time')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {title}. {intro}
      </div>
      <Segmented
        value={minutes}
        onChange={v => {
          setMinutes(v)
          setOwn({})
        }}
        options={choices.map(m => ({ value: m, label: t('{0} min', m) }))}
      />
      <output className="small muted sb-total" style={{ display: 'block' }}>
        {takes > minutes
          ? t('About {0} min, more than you have. Main lifts stay, so take something out yourself.', takes)
          : t('About {0} min.', takes)}
      </output>
      <SessionLines entries={entries} onOut={(i, out) => setOwn(o => ({ ...o, [i]: out }))} />
      <div className="sb-actions">{foot(entries, minutes)}</div>
    </div>
  )
}

/** Before a planned workout. `onFull` starts it the normal way. */
export function shortWorkoutSheet(ids: readonly string[], onFull: () => void) {
  const st = S()
  const built = buildCombinedEntries(st, ids)
  const on = shortOnAt(st)
  ui().openSheet(close => (
    <ShortWorkout
      title={deriveSessionName(built.routines.map(r => r.name)) ?? ''}
      intro={t('One hard set of each lift, at your usual weight. Nothing left out counts as missed.')}
      choices={SHORT_CHOICES}
      initial={on ?? 30}
      plan={minutes => shortStart(st, built.entries, minutes)}
      minutesOf={entries => sessionMinutes(st, entries)}
      foot={(entries, minutes) => (
        <>
          <Button
            variant="primary"
            icon="play"
            disabled={!entries.some(hasOpenSets)}
            onClick={() => {
              close()
              // It stays on for a busy week, and Start opens this sheet until the full workout is picked.
              if (shortOnAt(S()) !== minutes)
                update(s => {
                  s.shortMin = minutes
                })
              startFlow(built.routineIds, { short: minutes, entries })
            }}
          >
            {t('Start short workout')}
          </Button>
          <Button
            variant="ghost"
            className="dim"
            onClick={() => {
              close()
              if (S().shortMin != null)
                update(s => {
                  s.shortMin = null
                })
              onFull()
            }}
          >
            {t('Do the full workout')}
          </Button>
          <div className="small dim" style={{ textAlign: 'center' }}>
            {on
              ? t('Short on time is on. The full workout switches it off.')
              : t('Stays on for your next workouts, until you pick the full workout.')}
          </div>
        </>
      )}
    />
  ))
}

/** The rest of the running workout, when time runs out on the way. Only sets not done yet change. */
export function shortenWorkoutSheet() {
  const st = S()
  const { active } = st
  const run = runInTheWay()
  if (!active || run === true) return
  const apply = (entries: Entry[], minutes: number) =>
    changeRest(active, { entries, short: minutes }, () =>
      t('Shortened to about {0} min', minutesLeft(S(), { ...active, entries }, entries, null))
    )
  ui().openSheet(close => (
    <ShortWorkout
      title={active.name ?? ''}
      intro={t('How long do you have left? One hard set of each lift to come, and nothing left out counts as missed.')}
      choices={SHORT_CHOICES_LEFT}
      initial={30}
      plan={minutes => shortRest(st, active, minutes, run)}
      minutesOf={entries => minutesLeft(st, active, entries, run)}
      foot={(entries, minutes) => (
        <Button
          variant="primary"
          icon="check"
          onClick={() => {
            close()
            apply(entries, minutes)
          }}
        >
          {t('Shorten the workout')}
        </Button>
      )}
    />
  ))
}
