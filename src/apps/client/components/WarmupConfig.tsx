// The warm-up part of an exercise's settings (#156, #525): where its warm-ups come from, and the
// rows of a block of your own. The rules live in core/warmup-ramp.ts; this only edits the slot's
// `warmup`, `warmupRows` and the older `warmupSets` count.
import { useState } from 'react'
import { t } from '@forklift/core/i18n'
import { SelectRow, Segmented, Stepper, Button } from './ui.tsx'
import { fmtNum } from '@forklift/core/format'
import { MAX_PLANNED_WARMUPS, barFloor, isBw, modeOf, setLabel } from '@forklift/core/history'
import { dropGrid } from '@forklift/core/plates'
import {
  warmupAutoOf,
  warmupModeOf,
  warmupBlock,
  ownRowsOf,
  ownRowsFromSession,
  isFixedRow,
  autoRungs,
  rampOf,
  MAX_OWN_WARMUPS,
  OWN_PCT_MAX,
  OWN_PCT_MIN
} from '@forklift/core/warmup-ramp'
import { lastWarmups } from '@forklift/core/session-start'
import { dbLoadFor, historyAs } from '@forklift/core/dumbbells'
import { isWarmupRow } from '@forklift/core/workout-model'
import { rungWeight, snapDown } from '@forklift/core/warmup-snap'
import { defaultIncrement, isAssisted } from '@forklift/core/exercises'
import { isMainLift } from '@forklift/core/lift-kind'
import type { OwnRow } from '@forklift/core/warmup-ramp'
import type { ExCfg, Exercise, State, WarmupRow } from '@forklift/core/model'

export type { WarmupRow }

/** A plan slot's settings, with the warm-up keys this edits. */
export type WarmupSlot = ExCfg

const LB_KG = 0.45359237

/** Which of the six choices the sheet shows for a config. */
export const warmupChoiceOf = (c: WarmupSlot): string =>
  warmupModeOf(c) || ((Math.round(c?.warmupSets ?? NaN) || 0) > 0 ? 'count' : 'default')

/** The config with `choice` picked: the keys of the others cleared, a block of your own seeded. */
export function withWarmupChoice(c: WarmupSlot, choice: string, seedRows: WarmupRow[]): WarmupSlot {
  const { warmup: _w, warmupRows, warmupSets: _s, ...rest } = c
  if (choice === 'default') return rest
  if (choice === 'count') return { ...rest, warmupSets: Math.max(1, Math.round(c.warmupSets ?? NaN) || 2) }
  if (choice === 'own') return { ...rest, warmup: 'own', warmupRows: warmupRows?.length ? warmupRows : seedRows }
  return { ...rest, warmup: choice }
}

/** The rows today's work weight would open with, as "20 × 10 · 40 × 5". Null when there is none to show. */
function previewLine(st: State, cfg: WarmupSlot, work: number, unit: string) {
  if (!(work > 0)) return null
  const rows = warmupBlock(st, cfg, [{ w: work, r: cfg.reps || 5 }], {
    grid: dropGrid(st, cfg),
    floor: barFloor(st, cfg.id),
    unit
  })
  if (!rows) return null
  if (!rows.length) return t('Nothing at {0} {1}: that one starts cold.', fmtNum(work), unit)
  return rows
    .filter(isWarmupRow)
    .map(r => fmtNum(r.w) + ' × ' + (r.sides ? r.sides.L.r : r.r))
    .join(' · ')
}

/** Rows as weights or as shares of the work weight, each where the other would have put it. */
export function withRowKind(
  rows: readonly OwnRow[],
  kind: 'fixed' | 'share',
  { work, floor, grid, bw }: { work: number; floor: number; grid: Parameters<typeof snapDown>[1]; bw: boolean }
): WarmupRow[] {
  // Without a work weight yet, 100 stands in, as it does for a first block.
  const at = work > 0 ? work : 100
  return rows.map(r => {
    if (kind === 'fixed') return isFixedRow(r) ? r : { w: rungWeight(r, at, grid, floor), r: r.r }
    if (!isFixedRow(r)) return r
    if (floor > 0 && r.w <= floor) return { wb: true, r: r.r }
    if (bw && r.w === 0) return { wp: 0, r: r.r }
    return { wp: Math.min(OWN_PCT_MAX, Math.max(OWN_PCT_MIN, Math.round((r.w / at) * 100))), r: r.r }
  })
}

interface WarmupConfigProps {
  /** The routine the slot is in: its own last session is "last time" first. */
  rid?: string
  st: State
  ex: Exercise
  c: WarmupSlot
  setC: (fn: (x: WarmupSlot) => WarmupSlot) => void
}

// A block of your own starts from the warm-ups you did last time (#164), else from your ramp in
// Settings (#1423), else from what Auto would do, so there is something to edit.
function seedRows({
  st,
  id,
  mode,
  last,
  floor,
  bw,
  ramp,
  work,
  kg
}: {
  st: State
  id: string
  mode: string
  last: ReturnType<typeof lastWarmups>
  floor: number
  bw: boolean
  ramp: ReturnType<typeof rampOf>
  work: number
  kg: number
}): WarmupRow[] {
  const mine = mode === 'reps' ? ownRowsFromSession(last, floor, { fixed: true }) : null
  if (mine) return mine
  // The ramp's bar row only where there is a bar: the body alone on a bodyweight lift, else left out.
  const own = ramp.flatMap(r => (!r.wb || floor > 0 ? [r] : bw ? [{ wp: 0, r: r.r }] : []))
  if (own.length) return own
  const rungs = autoRungs({ work: work || 100, kg: kg || 100, bar: floor, compound: isMainLift(st, id), bw })
  return (rungs.length ? rungs : [{ wp: 50, r: 10 }]).slice(0, MAX_OWN_WARMUPS)
}

function warmupOptions(defaultLabel: string, hasRamp: boolean) {
  return [
    { value: 'default', label: defaultLabel, subtitle: t('Follows Settings → Workout → Automatic warm-ups.') },
    {
      value: 'auto',
      label: t('Auto'),
      subtitle: hasRamp
        ? t('Your warm-up ramp from Settings, scaled to the work weight.')
        : t('Ramped from the work weight: more rungs when it is heavy, fewer when it is light.')
    },
    {
      value: 'own',
      label: t('My own'),
      subtitle: t('Your rows: weights you pick, or a share of the work weight that grows with it.')
    },
    {
      value: 'last',
      label: t('Like last time'),
      subtitle: t('Opens with the warm-ups you logged last time, ready to change.')
    },
    {
      value: 'count',
      label: t('A number of ramp sets'),
      subtitle: t('Each one closes half the gap to the work weight.')
    },
    { value: 'none', label: t('None'), subtitle: t('Straight into the work sets.') }
  ]
}

// The block's own rows, as weights or as shares of the work weight.
function OwnBlock({
  ex,
  mode,
  kind,
  rows,
  setRows,
  asKind,
  lowest,
  floor,
  fixed,
  unit,
  work,
  grid
}: {
  ex: Exercise
  mode: string
  kind: 'fixed' | 'share'
  rows: WarmupRow[]
  setRows: (next: WarmupRow[], k?: 'fixed' | 'share') => void
  asKind: (k: 'fixed' | 'share') => WarmupRow[]
  lowest: number
  floor: number
  fixed: boolean
  unit: string
  work: number
  grid: ReturnType<typeof dropGrid>
}) {
  return (
    <>
      {mode === 'reps' && (
        <div style={{ margin: '10px 0' }}>
          <Segmented
            of={t('Warm-ups')}
            options={[
              { value: 'fixed', label: t('Weights') },
              { value: 'share', label: t('% of work weight') }
            ]}
            value={kind}
            onChange={k => setRows(asKind(k), k)}
          />
        </div>
      )}
      <OwnWarmupRows
        rows={rows}
        setRows={setRows}
        lowest={lowest}
        bar={floor > 0}
        weights={
          fixed
            ? {
                unit,
                step: defaultIncrement(ex.id, unit),
                // The bare bar first, then halfway from the last one to the work set, on this gym's plates.
                next: from =>
                  !from && floor ? floor : work > from ? Math.max(from, floor, snapDown((from + work) / 2, grid)) : from
              }
            : undefined
        }
      />
    </>
  )
}

// What a count of ramp sets does, with or without warm-ups in the volume, on a machine that helps or not.
function countNote(inVolume: boolean, assisted: boolean): string {
  if (inVolume)
    return assisted
      ? t(
          'Added before your work sets. They count in your volume (Settings), but stay out of records and progression. On an assistance machine each one has more help than the work set, stepping down toward it, and you can still change any of them mid-session.'
        )
      : t(
          'Added before your work sets. They count in your volume (Settings), but stay out of records and progression. Each one closes half the gap to the work weight, never below the bar on a barbell lift, and you can still change any of them mid-session.'
        )
  return assisted
    ? t(
        'Added before your work sets and left out of volume, records and progression. On an assistance machine each one has more help than the work set, stepping down toward it, and you can still change any of them mid-session.'
      )
    : t(
        'Added before your work sets and left out of volume, records and progression. Each one closes half the gap to the work weight, never below the bar on a barbell lift, and you can still change any of them mid-session.'
      )
}

// The line under the choice: what it does, or what it would open with today.
function warmupNote({
  st,
  ex,
  cfg,
  choice,
  last,
  fixed,
  preview,
  work,
  unit,
  followsAuto
}: {
  st: State
  ex: Exercise
  cfg: WarmupSlot & { id: string }
  choice: string
  last: ReturnType<typeof lastWarmups>
  fixed: boolean
  preview: string | null
  work: number
  unit: string
  followsAuto: boolean
}): string {
  // Settings > Units can count warm-ups in volume (#719); records and progression never do.
  if (choice === 'last')
    return last
      ? t('Last time: {0}', last.map(r => setLabel(ex.id, { ...r, rir: undefined, rpe: undefined }, cfg)).join(' · '))
      : t('None logged yet. The ones you add in a workout come back in the next.')
  if (fixed) return t('Every workout opens with exactly these. They stay put when the work weight changes.')
  if (preview) return t('With {0} {1} today: {2}', fmtNum(work), unit, preview)
  if (choice === 'count') return countNote(st.volumeWarmups === true, isAssisted(cfg))
  return choice === 'none' || (choice === 'default' && !followsAuto)
    ? t('Ramp-up sets added before the work sets, so you do not have to add them by hand each session.')
    : t('Built from your work weight when the workout starts.')
}

// What the editor reads off the slot and the profile.
function slotFacts(st: State, ex: Exercise, c: WarmupSlot) {
  const cfg = { ...c, id: ex.id }
  const setting = warmupAutoOf(st)
  // The work weight the preview is built on: the slot's own, else the confirmed working weight.
  const work = Number(c.weight) > 0 ? Number(c.weight) : Number(st.exWeights?.[ex.id]?.w) || 0
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  return {
    cfg,
    mode: modeOf(cfg),
    choice: warmupChoiceOf(c),
    floor: barFloor(st, ex.id),
    bw: isBw(cfg),
    followsAuto: setting === 'all' || (setting === 'compounds' && isMainLift(st, ex.id)),
    work,
    unit,
    kg: unit === 'lb' ? work * LB_KG : work,
    grid: dropGrid(st, cfg)
  } as const
}

// Weights are for reps; a hold or a carry keeps shares. A block is shown as one or the other.
// Emptied, it stays what it was, so the next row added is of the same kind.
const rowKind = (mode: string, saved: readonly OwnRow[], emptyKind: 'fixed' | 'share'): 'fixed' | 'share' =>
  mode !== 'reps' ? 'share' : saved.length ? (saved.some(isFixedRow) ? 'fixed' : 'share') : emptyKind

export default function WarmupConfig({ rid, st, ex, c, setC }: WarmupConfigProps) {
  const { cfg, mode, choice, floor, bw, followsAuto, work, unit, kg, grid } = slotFacts(st, ex, c)
  const defaultLabel = followsAuto ? t('Default (auto)') : t('Default (none)')
  // Last time's warm-ups as the next workout would open with them, read in what a weight means here now.
  const last = lastWarmups(historyAs(st, ex.id, dbLoadFor(st, cfg)), cfg, rid)
  const ramp = rampOf(st)
  const seed = (): WarmupRow[] => seedRows({ st, id: ex.id, mode, last, floor, bw, ramp, work, kg })
  const pick = (v: string) => setC(x => withWarmupChoice(x, v, seed()))
  const saved = ownRowsOf(c)
  // Weights are for reps; a hold or a carry keeps shares. A block is shown as one or the other.
  // Emptied, it stays what it was, so the next row added is of the same kind.
  const [emptyKind, setEmptyKind] = useState<'fixed' | 'share'>('share')
  const kind = rowKind(mode, saved, emptyKind)
  const fixed = choice === 'own' && kind === 'fixed'
  const asKind = (k: 'fixed' | 'share') => withRowKind(saved, k, { work, floor, grid, bw })
  const rows = asKind(kind)
  const setRows = (next: WarmupRow[], k = kind) => {
    setEmptyKind(k)
    setC(x => ({ ...x, warmup: 'own', warmupRows: next }))
  }
  const options = warmupOptions(defaultLabel, ramp.length > 0)
  const shown = choice === 'auto' || (choice === 'default' && followsAuto) || (choice === 'own' && !fixed)
  const preview = shown && mode === 'reps' ? previewLine(st, cfg, work, unit) : null
  // The lightest a rung can be: the bar on a barbell lift, the body alone on a bodyweight one.
  const lowest = floor > 0 || bw ? 0 : 5
  return (
    <div className="warmup-cfg" style={{ marginBottom: 18 }}>
      <div className="sect-b" style={{ marginBottom: 6 }}>
        <SelectRow
          icon="sunrise"
          iconTint="var(--orange)"
          title={t('Warm-ups')}
          value={choice}
          onChange={pick}
          options={options}
        />
      </div>
      {choice === 'count' && (
        <div className="row cfgrow" style={{ marginBottom: 6 }}>
          <Stepper
            label={t('Warm-up sets')}
            value={c.warmupSets || 1}
            step={1}
            min={1}
            max={MAX_PLANNED_WARMUPS}
            decimal={false}
            onChange={v =>
              setC(x => ({ ...x, warmupSets: Math.max(1, Math.min(MAX_PLANNED_WARMUPS, Math.round(v) || 1)) }))
            }
          />
        </div>
      )}
      {choice === 'own' && (
        <OwnBlock
          ex={ex}
          mode={mode}
          kind={kind}
          rows={rows}
          setRows={setRows}
          asKind={asKind}
          lowest={lowest}
          floor={floor}
          fixed={fixed}
          unit={unit}
          work={work}
          grid={grid}
        />
      )}
      <div className="small dim" style={{ marginTop: 6 }}>
        {/* Settings > Units can count warm-ups in volume (#719); records and progression never do. */}
        {warmupNote({ st, ex, cfg, choice, last, fixed, preview, work, unit, followsAuto })}
      </div>
    </div>
  )
}

const pctLabel = (r: WarmupRow) => (r.wb ? t('Bar') : r.wp === 0 ? t('Body') : r.wp + '%')

/**
 * The rows of a block of your own: a share of the work weight and the reps, per row. `lowest` is
 * the lightest a row may go (0 lets it reach the bar or the body alone), `bar` whether that 0 is
 * the bar. Shared by an exercise's settings and Settings → Your warm-up ramp (#1423).
 */
interface OwnWarmupRowsProps {
  rows: WarmupRow[]
  setRows: (rows: WarmupRow[]) => void
  lowest?: number
  bar?: boolean
  /** The rows hold weights rather than percents: their unit and step, and the weight of one added after `from`. */
  weights?: { unit: string; step: number; next: (from: number) => number }
}

export function OwnWarmupRows({ rows, setRows, lowest = 5, bar = false, weights }: OwnWarmupRowsProps) {
  return (
    <div className="warmup-rows">
      {rows.map((r, i) => (
        <div className="row cfgrow warmup-row" key={i} style={{ marginBottom: 6, alignItems: 'flex-end' }}>
          {weights ? (
            <Stepper
              label={t('Warm-up {0}', i + 1)}
              ariaLabel={t('Warm-up {0}', i + 1) + ' (' + weights.unit + ')'}
              value={r.w ?? 0}
              step={weights.step}
              unit={weights.unit}
              onChange={w => setRows(rows.map((x, j) => (j !== i ? x : { w, r: x.r })))}
            />
          ) : (
            <Stepper
              label={t('Warm-up {0}', i + 1)}
              value={r.wb ? 0 : (r.wp ?? 0)}
              step={5}
              min={lowest}
              max={OWN_PCT_MAX}
              decimal={false}
              ariaLabel={t('Warm-up {0}', i + 1) + ': ' + pctLabel(r)}
              unit="%"
              display={r.wb ? t('Bar') : r.wp === 0 ? t('Body') : undefined}
              onChange={v =>
                setRows(
                  rows.map((x, j) =>
                    j !== i
                      ? x
                      : v <= 0
                        ? bar
                          ? { wb: true, r: x.r }
                          : { wp: 0, r: x.r }
                        : { wp: Math.max(5, v), r: x.r }
                  )
                )
              }
            />
          )}
          <Stepper
            label={t('Reps')}
            value={r.r}
            step={1}
            min={1}
            max={30}
            decimal={false}
            onChange={v => setRows(rows.map((x, j) => (j !== i ? x : { ...x, r: Math.max(1, Math.round(v) || 1) })))}
          />
          <Button
            size="sm"
            icon="trash"
            aria-label={t('Remove warm-up {0}', i + 1)}
            onClick={() => setRows(rows.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      {rows.length < MAX_OWN_WARMUPS && (
        <Button
          size="sm"
          icon="plus"
          onClick={() => {
            const last = rows[rows.length - 1]
            const next: WarmupRow = weights
              ? { w: weights.next(last?.w ?? 0), r: last ? Math.max(1, last.r - 2) : 10 }
              : last
                ? { wp: Math.min(OWN_PCT_MAX, (last.wb ? 40 : (last.wp ?? 0)) + 20), r: Math.max(1, last.r - 2) }
                : { wp: 50, r: 8 }
            setRows([...rows, next])
          }}
        >
          {t('Add a warm-up')}
        </Button>
      )}
    </div>
  )
}
