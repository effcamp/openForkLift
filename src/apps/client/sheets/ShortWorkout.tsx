// "Short on time" (issue #476): the quick version of a workout before it starts, or of what is left of one that
// runs. How it is made is core/short-session.ts; here you pick the minutes, and take an exercise out or put it back.
import { hasOpenSets, isShort, isSkipped } from '@forklift/core/cut-sets'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { setLabel, setsDoneActive } from '@forklift/core/history'
import { exerciseNameClass, exerciseNameFor, t } from '@forklift/core/i18n'
import type { Entry, State, Workout } from '@forklift/core/model'
import { SHORT_CHOICES, SHORT_CHOICES_LEFT, shortAim } from '@forklift/core/short-session'
import { speedUnitOf } from '@forklift/core/speed'
import { viewEntry } from '@forklift/core/ex-unit'
import { isWarmupRow } from '@forklift/core/workout-model'
import { useMemo, useState, type ReactNode } from 'react'
import Icon from '../components/Icon.tsx'
import { Button, Segmented } from '../components/ui.tsx'
import { buildCombinedEntries, deriveSessionName } from '../lib/session-merge.ts'
import { minutesLeft, shortOnAt, shortRest, shortStart, withOut } from '../lib/short-session.ts'
import { sessionMinutes } from '../lib/time-left.ts'
import { useCircuit } from '../store/useCircuit.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { S, toast, ui, update } from './shared.ts'
import { startFlow } from './StartWorkout.tsx'

// What is left of an exercise: "60 kg × 8, stop with 1 or 2 left".
function leftLine(st: State, entry: Entry): string {
  if (isSkipped(entry)) return t('Left out')
  const shown = viewEntry(st, entry)
  const open = shown.sets.filter(s => !isWarmupRow(s) && !s.done)
  const labels = [
    ...new Set(open.map(s => setLabel(entry.id, { ...s, failure: false }, entry.target, speedUnitOf(st))))
  ]
  const line = (open.length > 1 && labels.length === 1 ? `${open.length} × ` : '') + labels.join(', ')
  const aim = open.length ? shortAim(st, entry) : null
  if (aim === 'top') return t('{0}, stop with 1 or 2 left', line)
  return aim === 'failure' ? t('{0}, to failure', line) : line
}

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
  const st = useStore(s => s.S)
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
      <div className="list" style={{ marginTop: 10 }}>
        {entries.map((e, i) => {
          // Done already, and nothing left of it to change.
          if (!isSkipped(e) && !hasOpenSets(e)) return null
          const ex = exOr(e.id)
          const out = isSkipped(e)
          const label = out ? t('Put {0} back', exerciseNameText(ex)) : t('Take {0} out', exerciseNameText(ex))
          return (
            <div key={e.id + ':' + i} className={'lrow' + (out ? ' short-out' : '')}>
              <span className="lrow-m">
                <span className={'lrow-t ' + exerciseNameClass(ex)}>{exerciseNameFor(ex)}</span>
                <span className="lrow-s">{leftLine(st, e)}</span>
              </span>
              <button
                type="button"
                className="iconbtn"
                aria-label={label}
                title={label}
                onClick={() => setOwn(o => ({ ...o, [i]: !out }))}
              >
                <Icon name={out ? 'plus' : 'xmark'} />
              </button>
            </div>
          )
        })}
      </div>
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
              startFlow(built.routineIds, { short: { minutes, entries } })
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

const sameSession = (A: Workout | null | undefined, id: string): A is Workout => A?.id === id

/** The rest of the running workout, when time runs out on the way. Only sets not done yet change. */
export function shortenWorkoutSheet() {
  const st = S()
  const { active } = st
  const { run } = useCircuit.getState()
  if (!active) return
  if (run && !run.ended) {
    toast(t('End the circuit first.'))
    return
  }
  const apply = (entries: Entry[], minutes: number) => {
    const before = active.entries
    const { cur, short } = active
    const done = setsDoneActive(active)
    // A set ticked on another device, or by the lock screen, while the sheet was open: that one wins.
    const untouched = (A: Workout | null | undefined): A is Workout =>
      sameSession(A, active.id) && setsDoneActive(A) === done && A.entries.length === before.length
    if (!untouched(S().active)) {
      toast(t('The workout moved on meanwhile. Try again.'))
      return
    }
    useUI.getState().stopWork()
    update(s => {
      if (!s.active) return
      s.active.entries = entries
      s.active.short = minutes
      // On to the next exercise with something left, or back to the first one.
      const open = entries.flatMap((e, i) => (hasOpenSets(e) ? [i] : []))
      const at = cur ?? 0
      s.active.cur = open.find(i => i >= at) ?? open[0] ?? at
    })
    useUI.getState().rebookRest()
    ui().toast(t('Shortened to about {0} min', minutesLeft(S(), { ...active, entries }, entries, null)), {
      action: t('Undo'),
      onAction: () => {
        update(s => {
          if (!untouched(s.active)) return
          s.active.entries = before
          s.active.cur = cur ?? 0
          if (isShort({ short })) s.active.short = short
          else delete s.active.short
        })
        useUI.getState().rebookRest()
      }
    })
  }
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
