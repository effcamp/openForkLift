import { t } from '@forklift/core/i18n'
import { SIDE_TIMES, WARMUP_TIMES, fmtRest, restStartValue } from '../../lib/duration.ts'
import { defaultRest, warmupRest, warmupRestChoice } from '@forklift/core/rest-defaults'
import { ownExerciseRest } from '@forklift/core/supersetFlow'
import { RestRow } from '../../components/RestRow.tsx'
import { SelectRow } from '../../components/ui.tsx'
import { countInSecFor } from '../../lib/auto-holds.ts'
import { countInOptions } from '../../lib/count-in-options.ts'
import type { SectionProps } from './draft.ts'

const restText = (sec: number) => (sec > 0 ? fmtRest(sec) : t('No timer'))

// The default rest, no timer, or a time of its own: the warm-ups' three choices. The picker
// opens on the rest that applies now (#735), and 0:00 on it is no timer.
function OwnRest({ d }: SectionProps) {
  const { ex, c, setC, st, cardio } = d
  // No rest of its own: the default rest timer's, which may itself be off, and none for cardio.
  return (
    <RestRow
      {...{ c, setC }}
      kind="rest"
      tint="var(--orange)"
      title={t('Rest for this exercise')}
      note={t('Rest after each set of this exercise. No timer means no countdown, you go when you’re ready.')}
      byDefault={cardio ? null : t('Default ({0})', fmtRest(defaultRest(st, ex.id, c)))}
      start={restStartValue(c.restSec, c.restOff === true ? 0 : defaultRest(st, ex.id, c))}
    />
  )
}

// The rest after this exercise's last set, into the next one (D#487): the profile's, else like the
// work sets.
function NextRest({ d }: SectionProps) {
  const { c, setC, st, cardio } = d
  const nextAll = typeof st.nextRestSec === 'number' && !cardio ? st.nextRestSec : null
  return (
    <RestRow
      {...{ c, setC }}
      kind="nextRest"
      tint="var(--teal)"
      title={t('Rest before the next exercise')}
      note={t('The break after this exercise’s last set, to change machines before the next one.')}
      byDefault={nextAll === null ? t('Like the work sets') : t('Default ({0})', restText(nextAll))}
      start={(c.nextRestSec ?? 0) > 0 ? c.nextRestSec! : nextAll !== null && nextAll > 0 ? nextAll : 120}
    />
  )
}

// The warm-ups' own rest: the profile's (no field, as always), no timer, or a time of their own.
// The last warm-up still rests the full work rest before the first work set.
function WarmupRest({ d }: SectionProps) {
  const { ex, c, setC, st } = d
  // What a warm-up rests without one of its own, for its row and for its picker to open on (#735):
  // the profile's choice, a share of the work sets' rest or a time (core/rest-defaults.ts).
  const warmApplies = warmupRest(st.warmupRestSec, ownExerciseRest(c) ?? defaultRest(st, ex.id, c))
  return (
    <RestRow
      {...{ c, setC }}
      kind="warmupRest"
      tint="var(--yellow)"
      title={t('Rest between warm-ups')}
      note={t(
        'Warm-ups are light, so they can rest less, or not at all. The last one still gets the full rest before your first work set.'
      )}
      byDefault={
        warmupRestChoice(st.warmupRestSec) === 'work'
          ? t('Like the work sets')
          : t('Default ({0})', restText(warmApplies))
      }
      start={restStartValue(c.warmupRestSec, warmApplies)}
      times={WARMUP_TIMES}
    />
  )
}

// The break between the two sides of a per-side set. A reps set has none by default, so 0 in the
// picker is its "no timer". A hold's default is the 10 s switch (SWITCH_SIDES_SEC in
// core/rest-in-unit.ts), so it gets the three choices to turn it off (#636).
function SideRest({ d }: SectionProps) {
  const { c, setC, mode } = d
  return (
    <RestRow
      {...{ c, setC }}
      kind="sideRest"
      icon="sides"
      tint="var(--blue)"
      title={t('Rest between sides')}
      note={t('A breather after one side, before the other. The full rest comes once both sides are done.')}
      byDefault={mode === 'time' ? t('Default ({0})', fmtRest(10)) : null}
      start={(c.sideRestSec ?? 0) > 0 ? c.sideRestSec! : mode === 'time' ? 10 : 0}
      times={SIDE_TIMES}
    />
  )
}

// The countdown before a hold and holds that start by themselves (both Settings → Workout): as
// Settings says, or this exercise's own (a plank starts by itself, a dead hang you want to chalk up
// for does not). The one never switches the other.
function Holds({ d }: SectionProps) {
  const { c, setC, st } = d
  return (
    <div className="sect-b" style={{ marginBottom: 18 }}>
      <SelectRow<number | 'default'>
        icon="timer"
        iconTint="var(--teal)"
        title={t('Countdown before a hold')}
        value={c.countInSec ?? 'default'}
        onChange={v =>
          setC(x => {
            const { countInSec, ...rest } = x
            return v === 'default' ? rest : { ...rest, countInSec: v }
          })
        }
        options={[
          { value: 'default', label: t('As in Settings ({0})', fmtRest(countInSecFor(st, null))) },
          ...countInOptions(c.countInSec)
        ]}
      />
      <SelectRow
        icon="stopwatch"
        iconTint="var(--orange)"
        title={t('Holds start by themselves')}
        sheetTitle={t('Holds start by themselves')}
        value={c.autoHold === true ? 'on' : c.autoHold === false ? 'off' : 'default'}
        onChange={v =>
          setC(x => {
            const { autoHold, ...rest } = x
            return v === 'on' ? { ...rest, autoHold: true } : v === 'off' ? { ...rest, autoHold: false } : rest
          })
        }
        options={[
          { value: 'default', label: t('As in Settings') },
          { value: 'on', label: t('On') },
          { value: 'off', label: t('Off') }
        ]}
      />
    </div>
  )
}

// Per-exercise rest (issue #10). Outside every mode because a heavy triple, a plank and a cardio
// interval all rest: they just do not all want the same break.
export function Rests({ d }: SectionProps) {
  const { cardio, perSide, mode } = d
  return (
    <>
      <OwnRest d={d} />
      <NextRest d={d} />
      {!cardio && <WarmupRest d={d} />}
      {!cardio && perSide && <SideRest d={d} />}
      {!cardio && mode === 'time' && <Holds d={d} />}
    </>
  )
}
