// The card with an exercise's sets: the column headings, each set with the lines under it, and the buttons
// that add one.
import { Fragment, useId } from 'react'
import { t, tn } from '@forklift/core/i18n'
import { modeOf, setSpanAt } from '@forklift/core/history'
import { fmtNum } from '@forklift/core/format'
import { setBandsOf, usesBands } from '@forklift/core/bands'
import { isOff } from '@forklift/core/cut-sets'
import { withCardioBy } from '@forklift/core/distance'
import { maxRecordAt } from '@forklift/core/pyramid'
import { setNoteOf } from '@forklift/core/set-notes'
import { hasCompletedWork, isWarmupRow } from '@forklift/core/workout-model'
import { rowsText } from '../../sheets/SessionLines.tsx'
import { setNoteSheet } from '../../sheets.tsx'
import { BandChips } from '../../components/Bands.tsx'
import CardioEffortChip from '../../components/CardioEffortChip.tsx'
import Icon from '../../components/Icon.tsx'
import { RecordHintLine, RecordMark } from '../../components/SetRecord.tsx'
import { Button } from '../../components/ui.tsx'
import { PlateLine } from './PlateLine.tsx'
import { ExtraShortcuts, SetExtras } from './SetExtras.tsx'
import { AnyRow, PlainRow, type RowProps } from './SetRows.tsx'
import { SwipeHint, SwipeSet } from './SwipeSet.tsx'
import { doTopSet } from './screen/rows.ts'
import { openCardioEffort } from './set-menu.tsx'
import { useLiveStore } from './types.ts'
import type { SetRow } from '@forklift/core/model'
import type { Block } from './block.ts'
import type { Past } from './past.ts'

// Cardio's second heading switches between speed and distance (#887).
function SecondHeading({ b }: { b: Block }) {
  const { second, byDistance } = b.columns
  if (b.mode !== 'cardio' || b.props.editing) return second.hd
  const label = byDistance ? t('Log speed instead') : t('Log distance instead')
  const flip = () =>
    useLiveStore.getState().update(s => {
      s.cardioBy = withCardioBy(s.cardioBy, b.entry.id, byDistance ? 'speed' : 'distance')
    })
  return (
    <button type="button" className="hd-swap" onClick={flip} aria-label={label} title={label}>
      {second.hd}
      <Icon name="swap" />
    </button>
  )
}

// The headings carry the same eff3/timed sizing as the rows, or they drift off their columns; over L/R rows
// they also skip the side badge that sits in front of the weight.
function Headings({ b }: { b: Block }) {
  const { first, second, third } = b.columns
  const timed = b.mode === 'time'
  const cls = [
    'sethead',
    third && 'eff3',
    timed && 'timed',
    b.perSide && !b.joined && 'per-side',
    !b.controls.steppers && 'plain'
  ]
  return (
    <div className={cls.filter(Boolean).join(' ')}>
      <span className="n-sp" />
      <span className="w-sp">{first.hd}</span>
      <span className={second.dec ? 'r-sp dec' : 'r-sp'}>
        <SecondHeading b={b} />
      </span>
      {third && <span className={third.eff ? 'eff-sp' : 'r-sp inc-sp'}>{third.hd}</span>}
      {timed && <span className="ck-sp" />}
      <span className="ck-sp" />
    </div>
  )
}

// A pyramid's Max set: the reps are what you managed, not a number to hit, with the record to beat at this
// set's weight or heavier, from before this session.
function MaxLine({ b, s, H }: { b: Block; s: SetRow; H: Past['H'] }) {
  const rec = maxRecordAt(H.workouts, b.entry.id, s.w)
  const record =
    rec &&
    (rec.w > 0
      ? tn('Record: {0} rep at {1}', 'Record: {0} reps at {1}', rec.r, fmtNum(rec.w) + ' ' + b.S.unit)
      : tn('Record: {0} rep', 'Record: {0} reps', rec.r))
  return <div className="setph">{[t('Max: as many reps as you can'), record].filter(Boolean).join(' · ')}</div>
}

// The trophy a set earned, and how close the next one is (lib/set-records.ts).
function RecordLine({ records, i }: { records: Past['records']; i: number }) {
  if (!records) return null
  const kinds = records.earned?.[i]
  return (
    <>
      {kinds && kinds.length > 0 && <RecordMark kinds={kinds} assisted={records.base.assisted} />}
      {records.hint && records.next === i && <RecordHintLine hint={records.hint} />}
    </>
  )
}

// The set's own note (core/set-notes.ts): a quiet line under the row, a tap edits it.
function NoteLine({ b, s, i }: { b: Block; s: SetRow; i: number }) {
  const note = setNoteOf(s)
  if (!note) return null
  return (
    <button
      type="button"
      className="setnote-line"
      aria-label={t('Edit note') + ': ' + note}
      onClick={() => setNoteSheet(b.entryIdx, i, b.names.title(s, i))}
    >
      <Icon name="note" />
      <span>{note}</span>
    </button>
  )
}

/** The lines under a set that belong to the set itself, not to one of its drops. */
function SetLines({ b, s, i, past }: { b: Block; s: SetRow; i: number; past: Past }) {
  const cardio = b.mode === 'cardio' && !isWarmupRow(s)
  const bands = b.mode === 'reps' && usesBands(b.S, b.entry.id, b.entry.target)
  return (
    <>
      {/* Cardio's "how hard it felt", on the row instead of only in the set menu (Q5). Its own line under
        the inputs, so a narrow phone keeps all three columns. */}
      {cardio && (
        <div className="cardio-eff-line">
          <CardioEffortChip value={s.rpe ?? null} onOpen={() => openCardioEffort(b, s, i)} />
        </div>
      )}
      <SwipeHint b={b} i={i} />
      <PlateLine loading={b.loading} at={String(i)} />
      {/* One choice for both sides of a per-side set (core/bands.ts): "15 × Red + Yellow". */}
      {bands && (
        <BandChips
          value={setBandsOf(s)}
          label={t('Bands for set {0}', b.names.numberOf(i))}
          onToggle={id => b.edit.band(i, id)}
        />
      )}
      <RecordLine records={past.records} i={i} />
      <NoteLine b={b} s={s} i={i} />
    </>
  )
}

const hasDoneWarmup = (s: SetRow) => isWarmupRow(s) && hasCompletedWork(s)

function SetItem({ b, s, i, past, optsId }: Omit<RowProps, 'trends'> & { past: Past }) {
  const { entry, mode } = b
  const warm = isWarmupRow(s)
  const warmBefore = i > 0 && isWarmupRow(entry.sets[i - 1])
  // A timed per-side hold is an L row and an R row that delete and copy as one set, so they also swipe as
  // one: the L row's turn draws both, the R row's neither.
  const [first, rows] = setSpanAt(entry.sets, i)
  const second = rows === 2 && first === i ? entry.sets[i + 1] : undefined
  const drawnBefore = first !== i
  const row = { b, trends: past.trends, optsId }
  // A warm-up the work sets began without (core/cut-sets.ts): it steps back, and can still be ticked.
  const passed = (k: number) => isWarmupRow(entry.sets[k]) && !hasCompletedWork(entry.sets[k]) && isOff(entry, k)
  return (
    <div className={passed(i) ? 'passed' : undefined}>
      {warm && !warmBefore && (
        <div className="setph">
          {entry.sets.some(hasDoneWarmup) || !passed(i) ? t('Warm-up') : t('Warm-up · skipped')}
        </div>
      )}
      {!warm && warmBefore && <div className="setsep" />}
      {!warm && s.max && <MaxLine b={b} s={s} H={past.H} />}
      {!drawnBefore && (
        <>
          <SwipeSet b={b} s={s} i={i}>
            <AnyRow {...row} s={s} i={i} />
            {second && <PlainRow {...row} s={second} i={i + 1} />}
          </SwipeSet>
          <SetLines b={b} s={s} i={i} past={past} />
        </>
      )}
      {drawnBefore && <SwipeHint b={b} i={i} />}
      {!warm && mode === 'reps' && (
        <>
          <SetExtras b={b} s={s} i={i} side={b.joined ? 'both' : undefined} />
          {b.controls.setShortcuts && <ExtraShortcuts b={b} s={s} i={i} />}
        </>
      )}
    </div>
  )
}

function AddButton({
  b,
  icon,
  label,
  disabled,
  onClick
}: {
  b: Block
  icon: string
  label: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Button
      className="wk-add"
      size="sm"
      icon={icon}
      aria-label={b.names.several ? b.names.inEx(label) : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  )
}

// No work set done yet, on an exercise that warms up in sets (rest-pause builds its own, cardio has none).
const warmupsOpen = ({ entry, cfg }: Block) =>
  modeOf(cfg) !== 'cardio' &&
  entry.target?.intensifier?.type !== 'restpause' &&
  !entry.sets.some(s => !isWarmupRow(s) && hasCompletedWork(s))

/** One tap to another warm-up until the work sets begin (#164); after that it is in the ⋯ menu, unless the
 *  set shortcuts are on (Workout controls). */
function AddButtons({ b }: { b: Block }) {
  const { entry, controls, props } = b
  const all = controls.setShortcuts
  return (
    <div className="row" style={{ flexWrap: 'wrap' }}>
      {(all || warmupsOpen(b)) && (
        <AddButton b={b} icon="sunrise" label={t('Add warm-up set')} onClick={props.onAddWarmup} />
      )}
      {all && (
        <AddButton
          b={b}
          icon="minus"
          label={t('Remove set')}
          disabled={entry.sets.length <= setSpanAt(entry.sets, entry.sets.length - 1)[1]}
          onClick={props.onRemoveSet}
        />
      )}
      <AddButton b={b} icon="plus" label={t('Add set')} onClick={props.onAddSet} />
    </div>
  )
}

// The heavy top set of an easy session (core/easy-session.ts), in its place between the warm-ups and the lighter sets:
// not asked for, and one tap makes it a set like any other.
function OptionalTop({ b }: { b: Block }) {
  const many = (b.entry.optional?.sets.length ?? 0) > 1
  const sets = rowsText(b.S, b.entry, b.entry.optional?.sets ?? [])
  const label = many ? t('Do the top sets: {0}', sets) : t('Do the top set: {0}', sets)
  return (
    <button type="button" className="opt-top" aria-label={b.names.inEx(label)} onClick={() => doTopSet(b.entryIdx)}>
      <span className="grow">
        <span className="opt-top-t">{many ? t('Top sets, optional today') : t('Top set, optional today')}</span>
        <span className="opt-top-s">{sets}</span>
      </span>
      <span className="opt-top-do">{t('Do it')}</span>
    </button>
  )
}

// The row the optional sets stand in front of: the first work set after those that were before them.
function optionalAt({ entry, props }: Block): number {
  if (props.editing || !entry.optional?.sets?.length) return -1
  const work = entry.sets.flatMap((s, i) => (isWarmupRow(s) ? [] : [i]))
  return work[entry.optional.at] ?? entry.sets.length
}

export function SetList({ b, past }: { b: Block; past: Past }) {
  const optsId = useId()
  const optional = optionalAt(b)
  return (
    <div className="card" style={{ marginTop: 12, marginBottom: 0 }}>
      <Headings b={b} />
      <span id={optsId} className="vh">
        {t('Options: copy, remove')}
      </span>
      {b.entry.sets.map((s, i) => (
        <Fragment key={i}>
          {i === optional && <OptionalTop b={b} />}
          <SetItem b={b} s={s} i={i} past={past} optsId={optsId} />
        </Fragment>
      ))}
      {optional === b.entry.sets.length && <OptionalTop b={b} />}
      <div style={{ height: 8 }} />
      <AddButtons b={b} />
    </div>
  )
}
