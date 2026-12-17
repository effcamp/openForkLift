// The controls of a set row: a number with − and +, and the effort rating.
import { t } from '@forklift/core/i18n'
import { stepEffort, warmupEffortOn } from '@forklift/core/history'
import { fmtNum } from '@forklift/core/format'
import { viewEntry } from '@forklift/core/ex-unit'
import { isWarmupRow } from '@forklift/core/workout-model'
import { effortPickerSheet } from '../../sheets.tsx'
import Icon from '../../components/Icon.tsx'
import { NumberField } from '../../components/ui.tsx'
import { effortColor } from '../../lib/effort.ts'
import { nameIn } from '../../lib/a11y-name.ts'
import { valueOf, viewOf } from './columns.ts'
import { type Col, sideKey, type Sides, useLiveStore } from './types.ts'
import type { SetRow } from '@forklift/core/model'
import type { Block } from './block.ts'

type Num = number | null | undefined
/** Names a control, for a screen reader: label() is "Set 2: Reps", label('Increase') "Set 2: Reps: Increase". */
type Label = (what?: string) => string

/** A step up or down from a number on screen, never below 0. */
export const stepFrom = (v: unknown, by: number): number => Math.max(0, Math.round(((Number(v) || 0) + by) * 100) / 100)

// A row as it is now in the store, in the exercise's unit. In a superset both blocks share one store, so a
// tap on one redraws the other; reading the store keeps every tap on the real current value.
const liveRow = (entryIdx: number, i: number) => {
  const { S } = useLiveStore.getState()
  return viewEntry(S, S.active?.entries[entryIdx])?.sets[i]
}

/** A number with − and + around it, or without them when Workout controls has them off. */
export function StepCell({
  cls,
  label,
  value,
  decimal,
  nullable,
  steppers = true,
  onChange,
  onStep
}: {
  cls: string
  label: Label
  value: Num
  decimal?: boolean
  nullable?: boolean
  steppers?: boolean
  onChange: (v: number | null) => void
  onStep: (dir: 1 | -1) => void
}) {
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset brings its own layout into the row
    <div className={'stp ' + cls + (steppers ? '' : ' plain')} role="group" aria-label={label()}>
      {steppers && (
        <button aria-label={label(t('Decrease'))} onClick={() => onStep(-1)}>
          <Icon name="minus" />
        </button>
      )}
      <span className="val">
        <NumberField
          decimal={decimal}
          nullable={nullable}
          value={value ?? ''}
          aria-label={label()}
          onChange={onChange}
        />
      </span>
      {steppers && (
        <button aria-label={label(t('Increase'))} onClick={() => onStep(1)}>
          <Icon name="plus" />
        </button>
      )}
    </div>
  )
}

interface CellProps {
  b: Block
  s: SetRow
  i: number
  col: Col
}
const labelOf =
  ({ b, s, i, col }: CellProps, side?: Sides): Label =>
  what =>
    b.names.inSet(s, i, nameIn(col.hd, what), side)

/** One column of a row. */
export function ColumnCell({ cls, ...cell }: CellProps & { cls: string }) {
  const { b, s, i, col } = cell
  const { onField } = b.props
  const step = (dir: number) => {
    const now = valueOf(col, liveRow(b.entryIdx, i) ?? s)
    if (b.mode === 'reps' && col.f === 'w') return onField(i, col.f, b.columns.stepLoad(now, col.step ?? 0, dir))
    // The step is in the unit on screen: +0.5 mph, not +0.5 km/h shown as +0.31.
    const next = stepFrom(viewOf(col, now), dir * (col.step ?? 0))
    onField(i, col.f, col.store ? col.store(next) : next)
  }
  return (
    <StepCell
      cls={cls}
      label={labelOf(cell)}
      value={viewOf(col, valueOf(col, s)) as Num}
      decimal={col.dec}
      nullable={col.opt}
      steppers={b.controls.steppers}
      onChange={v => onField(i, col.f, col.store ? col.store(v as number) : v)}
      onStep={step}
    />
  )
}

/** One column of one side of a unilateral row (issue #60), or of both at once. */
export function SideCell({ cls, sd, side, ...cell }: CellProps & { cls: string; sd: SetRow; side: Sides }) {
  const { b, i, col } = cell
  const step = (dir: number) => {
    const now = liveRow(b.entryIdx, i)?.sides?.[sideKey(side)]?.[col.f] ?? 0
    if (col.f === 'w') return b.edit.side(i, side, col.f, b.columns.stepLoad(now, col.step ?? 0, dir))
    // Reps step by one per side: the column's step of two keeps the combined total evenly splittable,
    // but here each side is logged directly, so one tap is one rep.
    b.edit.side(i, side, col.f, stepFrom(now, dir * (col.f === 'r' ? 1 : (col.step ?? 0))))
  }
  return (
    <StepCell
      cls={cls}
      label={labelOf(cell, side)}
      value={sd[col.f] as Num}
      decimal={col.dec}
      steppers={b.controls.steppers}
      onChange={v => b.edit.side(i, side, col.f, v)}
      onStep={step}
    />
  )
}

// A button, not a stepper from 0: the rating in the profile's scale, tinted by how close to failure it was
// (the same colour whether it is logged as RIR or RPE). A tap opens the picker; − and + walk the scale.
function Rating({
  col,
  value,
  steppers,
  label,
  onPick
}: {
  col: Col
  value: number | null
  steppers: boolean
  label: Label
  /** `picked`: chosen from the picker, not stepped. */
  onPick: (v: number | null, picked: boolean) => void
}) {
  const open = () => col.eff && effortPickerSheet(col.eff, value, (v: number | null) => onPick(v, true))
  if (value == null)
    return (
      <button className="effcell is-empty" aria-label={label()} onClick={open}>
        {col.hd}
      </button>
    )
  const color = effortColor(col.eff === 'rpe' ? 10 - value : value)
  const step = (dir: number) => onPick(stepEffort(col.eff, value, dir), false)
  return (
    <div
      className={'stp effcell-stp' + (steppers ? '' : ' plain')}
      style={
        color
          ? { color, borderColor: color, background: `color-mix(in srgb, ${color} 20%, var(--surface-2))` }
          : undefined
      }
    >
      {steppers && (
        <button aria-label={label(t('Decrease'))} onClick={() => step(-1)}>
          <Icon name="minus" />
        </button>
      )}
      <button className="val" aria-label={label()} onClick={open}>
        {fmtNum(value)}
      </button>
      {steppers && (
        <button aria-label={label(t('Increase'))} onClick={() => step(1)}>
          <Icon name="plus" />
        </button>
      )}
    </div>
  )
}

/**
 * The effort of a set, or of one `side` of it. Picking a rating concludes the set (issue #64): it ticks the
 * set and starts the rest, sparing a second tap. Clearing one never un-ticks: undoing a set stays a tap on
 * the check. Warm-ups keep an empty slot when they are not rated (#1374), so the columns stay in line.
 */
export function EffortCell({ side, ...cell }: CellProps & { side?: Sides }) {
  const { b, s, i, col } = cell
  const { onField, onToggle, onToggleSide } = b.props
  if (isWarmupRow(s) && !warmupEffortOn(b.S)) return <span className="effcell effgap" aria-hidden="true" />
  const partOf = (set?: SetRow) => (side ? set?.sides?.[sideKey(side)] : set)
  const row = partOf(s)
  const rate = (v: number | null, picked: boolean) => {
    if (side) b.edit.side(i, side, col.f, v)
    else onField(i, col.f, v)
    if (!picked || v == null) return
    // From the store: a superset redraw may have left this row behind.
    const part = partOf(liveRow(b.entryIdx, i))
    if (!part || part.done) return
    if (side === 'L' || side === 'R') onToggleSide(i, side)
    else onToggle(i)
  }
  return (
    <Rating
      col={col}
      value={(row?.[col.f] as Num) ?? null}
      steppers={b.controls.steppers}
      label={labelOf(cell, side)}
      onPick={rate}
    />
  )
}
