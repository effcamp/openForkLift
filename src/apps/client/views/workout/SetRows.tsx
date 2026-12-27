// A set's row: its number, its columns and its check. A unilateral set is an L and an R row beside one number.
import type { CSSProperties } from 'react'
import { t } from '@forklift/core/i18n'
import { setTagName, setTagOf } from '@forklift/core/set-tags'
import { isFailureSet, isSideSet, type Side } from '@forklift/core/workout-model'
import Icon from '../../components/Icon.tsx'
import { Check } from '../../components/ui.tsx'
import { trendGlyph, trendLabel } from '../../lib/set-trend.ts'
import { useUI } from '../../store/useUI.ts'
import { sideName } from './names.ts'
import { ColumnCell, EffortCell, SideCell } from './SetCells.tsx'
import { SetExtras } from './SetExtras.tsx'
import { openSetMenu } from './set-menu.tsx'
import type { SetRow } from '@forklift/core/model'
import type { Block } from './block.ts'
import type { Past } from './past.ts'

export interface RowProps {
  b: Block
  s: SetRow
  i: number
  trends: Past['trends']
  /** Says what the number's button holds, for a screen reader. */
  optsId: string
}

// The number is the button every row's menu opens from. It wears a small "F" for a set taken to failure,
// the set's colour tag and an arrow against last time; its name says all three.
function SetNumber({ b, s, i, trends, optsId }: RowProps) {
  const failed = isFailureSet(s)
  const tag = setTagOf(s)
  const trend = trends?.[i]
  const name = [
    b.names.set(s, i),
    failed && t('Taken to failure'),
    tag && setTagName(tag.id),
    trend && trendLabel(trend, b.S.unit)
  ]
  return (
    <button
      type="button"
      className="n"
      aria-label={b.names.inEx(name.filter(Boolean).join(', '))}
      aria-describedby={optsId}
      title={t('More')}
      onClick={() => openSetMenu(b, s, i)}
    >
      {b.names.numberOf(i)}
      {failed && (
        <span className="failmark" aria-hidden="true">
          {t('F')}
        </span>
      )}
      {tag && (
        <span className="settag" style={{ '--tag': tag.color } as CSSProperties} aria-hidden="true">
          {tag.shape}
        </span>
      )}
      {trend && (
        <span className={'settrend ' + (trend.dir > 0 ? 'up' : trend.dir < 0 ? 'down' : 'same')} aria-hidden="true">
          {trendGlyph(trend)}
        </span>
      )}
    </button>
  )
}

// Left or Right on a timed per-side row. Both words sit in the pill's one grid cell (::before/::after,
// hidden), so the two are as wide as the longer one and the inputs after them line up (#322).
function SidePill({ side }: { side: unknown }) {
  const name = sideName(side)
  if (!name) return null
  return (
    <span className="tag acc nocap sidepill" data-l={t('Left')} data-r={t('Right')}>
      <span className="full">{name}</span>
      <span className="short" aria-hidden="true">
        {side === 'L' ? t('L') : t('R')}
      </span>
    </span>
  )
}

// A timed set is started, not typed: the timer counts the hold down and checks the set off itself. The
// check stays for anyone who timed it on their own watch.
function StartHold({ b, s, i }: { b: Block; s: SetRow; i: number }) {
  // Off while a hold runs, and while this one counts in: the bar has its Go now, Pause and Cancel.
  const working = useUI(u => {
    const { owner, paused } = u.countIn ?? {}
    return !!u.work || (!paused && owner?.idx === b.props.entryIdx && owner.i === i)
  })
  return (
    <button
      className="setgo"
      aria-label={b.names.inSet(s, i, t('Start set'))}
      disabled={s.done || working}
      onClick={() => b.props.onStartTimed(i)}
    >
      <Icon name="play" />
    </button>
  )
}

/** Any row but a reps L/R stack. */
export function PlainRow(row: RowProps) {
  const { b, s, i } = row
  const { first, second, third } = b.columns
  const { onSetRowRef, onToggle, editing } = b.props
  const timed = b.mode === 'time'
  return (
    <div
      ref={el => onSetRowRef?.(i, el)}
      data-tour="set"
      className={'setrow' + (s.done ? ' done' : '') + (third ? ' eff3' : '') + (timed ? ' timed' : '')}
    >
      <SetNumber {...row} />
      <SidePill side={s.side} />
      <ColumnCell b={b} s={s} i={i} col={first} cls="w" />
      <ColumnCell b={b} s={s} i={i} col={second} cls={second.dec ? 'r dec' : 'r'} />
      {third &&
        (third.eff ? (
          <EffortCell b={b} s={s} i={i} col={third} />
        ) : (
          <ColumnCell b={b} s={s} i={i} col={third} cls="r inc" />
        ))}
      {timed && !editing && <StartHold b={b} s={s} i={i} />}
      <Check checked={!!s.done} tour="tick" label={b.names.done(s, i)} onChange={() => onToggle(i)} />
    </div>
  )
}

function SideRow({ b, s, i, side }: { b: Block; s: SetRow; i: number; side: Side }) {
  const { first, second, third } = b.columns
  const sd: SetRow = s.sides?.[side] ?? { w: 0, r: 0, done: false }
  return (
    <div className={'setrow side' + (sd.done ? ' done' : '') + (third ? ' eff3' : '')}>
      <span className="sidetag" aria-hidden="true">
        {side === 'L' ? t('L') : t('R')}
      </span>
      <SideCell b={b} s={s} sd={sd} i={i} side={side} col={first} cls="w" />
      <SideCell b={b} s={s} sd={sd} i={i} side={side} col={second} cls="r" />
      {third && <EffortCell b={b} s={s} i={i} col={third} side={side} />}
      <Check checked={!!sd.done} label={b.names.done(s, i, side)} onChange={() => b.props.onToggleSide(i, side)} />
    </div>
  )
}

/** A unilateral set on one row (#390): the numbers are each side's, and the tick takes both. */
function JoinedRow(row: RowProps) {
  const { b, s, i } = row
  const { first, second, third } = b.columns
  const each: SetRow = s.sides?.L ?? {}
  return (
    <div
      ref={el => b.props.onSetRowRef?.(i, el)}
      data-tour="set"
      className={'setrow' + (s.done ? ' done' : '') + (third ? ' eff3' : '')}
    >
      <SetNumber {...row} />
      <SideCell b={b} s={s} sd={each} i={i} side="both" col={first} cls="w" />
      <SideCell b={b} s={s} sd={each} i={i} side="both" col={second} cls="r" />
      {third && <EffortCell b={b} s={s} i={i} col={third} side="both" />}
      <Check checked={!!s.done} tour="tick" label={b.names.done(s, i)} onChange={() => b.props.onToggle(i)} />
    </div>
  )
}

/** A unilateral set with its sides apart: the number beside a two-row L/R stack, each side logged and ticked on its own
 *  (issue #60). Warm-ups split the same way as the work sets they ramp toward (#388). */
function SidesRow(row: RowProps) {
  const { b, s, i } = row
  return (
    <div ref={el => b.props.onSetRowRef?.(i, el)} className={'setrow-side' + (s.done ? ' done' : '')}>
      <SetNumber {...row} />
      <div className="side-rows">
        <SideRow b={b} s={s} i={i} side="L" />
        <SetExtras b={b} s={s} i={i} side="L" />
        <SideRow b={b} s={s} i={i} side="R" />
        <SetExtras b={b} s={s} i={i} side="R" />
      </div>
    </div>
  )
}

/** A set's row, whichever of the three it is. */
export function AnyRow(row: RowProps) {
  if (!row.b.perSide || !isSideSet(row.s)) return <PlainRow {...row} />
  return row.b.joined ? <JoinedRow {...row} /> : <SidesRow {...row} />
}
