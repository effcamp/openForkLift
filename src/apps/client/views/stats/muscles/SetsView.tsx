import { useNavigate } from 'react-router-dom'
import { fmtNum, fmtDate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { nameIn } from '../../../lib/a11y-name.ts'
import Icon from '../../../components/Icon.tsx'
import { muscleTargetsSheet } from '../../../components/WeeklySets.tsx'
import { statusOf } from '../../../lib/muscle-targets.ts'
import { BarRow, ChartLegend, type LegendItem } from '../../../components/StatBars.tsx'
import BodyMap, { BodyMapLegend } from '../../../components/BodyMap.tsx'
import { MUSCLE_NAME } from '@forklift/core/muscles'
import { Button, Segmented, MenuButton } from '../../../components/ui.tsx'
import type { State } from '@forklift/core/model'
import type { MusclePick } from './muscle-pick.ts'
import { type MuscleRow, muscleRows, type SetsIn, type SetsPick, setsIn } from './muscle-sets.ts'
import type { Dispatch, SetStateAction } from 'react'

const SET_STATUS: Record<string, () => string> = {
  below: () => t('room for more'),
  in: () => t('in range'),
  above: () => t('above range')
}

/** One muscle's bar: its sets against its target range, with the plan as a tick. */
function MuscleBar({ r, top, picked }: { r: MuscleRow; top: number; picked: boolean }) {
  const name = t(MUSCLE_NAME[r.m] ?? r.m)
  const status = r.range ? statusOf(r.v, r.range) : null
  const label = [name + ': ' + t('{0} sets', fmtNum(r.v))]
  if (r.range) label.push(t('Target range') + ' ' + r.range[0] + '–' + r.range[1], SET_STATUS[status ?? '']?.() ?? '')
  if (r.plan != null) label.push(t('Planned') + ' ' + t('{0} sets', fmtNum(r.plan)))
  return (
    <BarRow
      data-muscle-volume={r.m}
      className={picked ? 'on' : ''}
      label={name}
      tone={status || 'neutral'}
      fill={r.v / top}
      band={r.range ? [r.range[0] / top, r.range[1] / top] : null}
      tick={r.plan != null && r.plan > 0 ? r.plan / top : null}
      value={
        <>
          <b>{fmtNum(r.v)}</b>
          {r.range && (
            <span className="sbar-of">
              {' '}
              / {r.range[0]}–{r.range[1]}
            </span>
          )}
        </>
      }
      ariaLabel={label.join(', ')}
    />
  )
}

const periodOpts = () => [
  { value: 7, label: t('Week') },
  { value: 30, label: '30d' },
  { value: 90, label: '90d' },
  { value: 0, label: t('All') }
]

interface Controls {
  pick: SetsPick
  /** Changes what is counted, and lets go of the picked muscle and of Show more. */
  change: (patch: Partial<SetsPick>) => void
}

/** The week being read, with the arrows to the ones before it. */
function WeekStepper({ week, weekOffset, change }: { week: string; weekOffset: number; change: Controls['change'] }) {
  return (
    <div className="mus-week">
      <button
        className="iconbtn sm"
        aria-label={t('Previous week')}
        onClick={() => change({ weekOffset: weekOffset - 1 })}
      >
        <Icon name="chevronLeft" />
      </button>
      <span className="small">{t('Week of {0}', fmtDate(week))}</span>
      <button
        className="iconbtn sm"
        aria-label={t('Next week')}
        disabled={weekOffset === 0}
        onClick={() => change({ weekOffset: Math.min(0, weekOffset + 1) })}
      >
        <Icon name="chevronRight" />
      </button>
    </div>
  )
}

interface HardToggle {
  on: boolean
  rated: boolean
  onToggle: () => void
}

/** Over a longer window: what the figures are, and the switch to only the hard sets. */
function AverageLine({ on, rated, onToggle }: HardToggle) {
  return (
    <div className="mus-cap row between">
      <span className="small dim">{on ? t('by hard sets') : t('Average sets a week')}</span>
      {rated && (
        <Button size="sm" icon="gauge" aria-pressed={on} className={on ? 'mus-hard on' : 'mus-hard'} onClick={onToggle}>
          {on ? t('Hard') : t('All')}
        </Button>
      )}
    </div>
  )
}

/** Under the controls: the week and its arrows, or what the figures are. */
function PeriodLine({
  sets,
  weekOffset,
  change,
  toggleHard
}: {
  sets: SetsIn
  weekOffset: number
  change: Controls['change']
  toggleHard: () => void
}) {
  if (sets.planned) return <div className="mus-cap small dim">{t('Planned sets per week, from your plan.')}</div>
  if (sets.weekly) return <WeekStepper week={sets.selectedWeek} weekOffset={weekOffset} change={change} />
  return <AverageLine on={sets.on} rated={sets.rated} onToggle={toggleHard} />
}

/** One line of controls: what to count, and over which stretch. */
function SetsControls({ pick, change }: Controls) {
  return (
    <div className="mus-ctl">
      <Segmented
        className="seg-inline mus-mode"
        value={pick.mode}
        onChange={mode => change({ mode })}
        options={[
          { value: 'done', label: t('Completed') },
          { value: 'planned', label: t('Planned') }
        ]}
      />
      {pick.mode !== 'planned' && (
        <MenuButton
          title={t('Period')}
          value={pick.win}
          options={periodOpts()}
          onChange={win => change({ win, weekOffset: 0 })}
        />
      )}
    </div>
  )
}

/** The muscles the window left out: folded to one line with its count, the chips a tap away. A chip
    opens the exercises for that muscle (#553). A muscle on a row above is not repeated here. */
function MissedMuscles({
  missed,
  on,
  open,
  setOpen,
  openMuscle
}: {
  missed: string[]
  on: boolean
  open: boolean
  setOpen: (f: (open: boolean) => boolean) => void
  openMuscle: (m: string) => void
}) {
  return (
    <>
      <button type="button" className="mus-miss" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span>{on ? t('No hard sets in this period') : t('Not trained in this period')}</span>
        <span className="mus-miss-n">{missed.length}</span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} className="chev" />
      </button>
      {open && (
        <div className="mchips">
          {missed.map(m => (
            <button
              type="button"
              key={m}
              className="mchip miss"
              data-muscle={m}
              aria-label={t('Exercises for {0}', t(MUSCLE_NAME[m]))}
              onClick={() => openMuscle(m)}
            >
              {t(MUSCLE_NAME[m])}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/** The bars' key and the way to the target ranges. The fill is the figure at the end of its row; the
    key names the two marks that are not written out: the range and the plan. */
function BarsKey({ tickOn }: { tickOn: boolean }) {
  return (
    <div className="mus-key">
      <ChartLegend
        items={[
          { key: 'r', mark: 'band', label: t('Target range') },
          ...(tickOn ? [{ key: 'p', mark: 'tick', label: t('Planned') } satisfies LegendItem] : [])
        ]}
      />
      <Button size="sm" variant="ghost" icon="slider" onClick={muscleTargetsSheet}>
        {t('Ranges')}
      </Button>
    </div>
  )
}

/** What the card keeps while another view is open, so Sets comes back as it was left. */
export interface SetsState extends MusclePick {
  pick: SetsPick
  setPick: Dispatch<SetStateAction<SetsPick>>
  setSel: (m: string | null) => void
  more: boolean
  setMore: Dispatch<SetStateAction<boolean>>
  missOpen: boolean
  setMissOpen: Dispatch<SetStateAction<boolean>>
}

/** The picked muscle's way to its exercises, when it got no sets. */
function FindExercises({ m, openMuscle }: { m: string; openMuscle: (m: string) => void }) {
  return (
    <div className="sbar-find">
      <button
        type="button"
        className="mchip mfind"
        data-find-exercises={m}
        aria-label={t('Exercises for {0}', t(MUSCLE_NAME[m] ?? m))}
        onClick={() => openMuscle(m)}
      >
        {t('Exercises')}
        <Icon name="chevronRight" />
      </button>
    </div>
  )
}

export function SetsView({ S, now, state }: { S: State; now: number; state: SetsState }) {
  const nav = useNavigate()
  const { pick, setPick, sel, setSel, toggleSel, more, setMore, missOpen, setMissOpen } = state
  const { mode, weekOffset } = pick
  const sets = setsIn(S, pick, now)
  const { planned, weekly, selectedWeek, inWin, on, done, plan, hasPlan, tickOn } = sets
  const { top, rows, missed, foldable } = muscleRows(S, sets, sel, more)
  const empty = planned ? !hasPlan : !inWin.length && !tickOn
  const selFind = sel && !planned && !((done[sel] ?? 0) > 0)
  const change = (patch: Partial<SetsPick>) => {
    setPick(p => ({ ...p, ...patch }))
    setSel(null)
    setMore(false)
  }
  const toggleHard = () => {
    setPick(p => ({ ...p, hard: !p.hard }))
    setSel(null)
  }
  // The exercises for a muscle (#553): the untrained chips, and an untrained muscle picked.
  const openMuscle = (m: string) => void nav('/muscles?m=' + encodeURIComponent(m), { state: { from: '/stats' } })

  return (
    <div data-weekly-volume-comparison data-mode={mode} data-week={weekly && !planned ? selectedWeek : undefined}>
      <SetsControls pick={pick} change={change} />
      <PeriodLine sets={sets} weekOffset={weekOffset} change={change} toggleHard={toggleHard} />
      <BodyMap className="tappable" load={planned ? plan : done} body={S.body} selected={sel} onMuscle={toggleSel} />
      <BodyMapLegend />
      {empty ? (
        <div className="muted small">
          {planned ? t('No muscle volume planned.') : t('No workouts in this period yet.')}
        </div>
      ) : (
        <>
          <div className="sbar-list">
            {rows.map(r => (
              <MuscleBar key={r.m} r={r} top={top} picked={sel === r.m} />
            ))}
          </div>
          {selFind && <FindExercises m={sel} openMuscle={openMuscle} />}
          {!sel && foldable && (
            <Button
              className="weekly-volume-toggle"
              trailingIcon={more ? 'chevronUp' : 'chevronDown'}
              aria-expanded={more}
              aria-label={nameIn(t('Muscles'), t(more ? 'Show less' : 'Show more'))}
              onClick={() => setMore(v => !v)}
            >
              {t(more ? 'Show less' : 'Show more')}
            </Button>
          )}
          <BarsKey tickOn={tickOn} />
        </>
      )}
      {!sel && missed.length > 0 && inWin.length > 0 && (
        <MissedMuscles missed={missed} on={on} open={missOpen} setOpen={setMissOpen} openMuscle={openMuscle} />
      )}
    </div>
  )
}
