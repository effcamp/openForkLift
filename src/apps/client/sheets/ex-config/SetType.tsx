import type { ExCfg, Intensifier } from '@forklift/core/model'
import { t } from '@forklift/core/i18n'
import Stepper from '../../components/Stepper.ts'
import { Segmented, SelectRow } from '../../components/ui.tsx'
import type { SectionProps } from './draft.ts'

/** The intensifier a pick starts with, keeping the numbers the last one had. */
function picked(
  type: string,
  { intensifier: had, reps }: ExCfg,
  restPauseSec: number | null | undefined
): Intensifier | undefined {
  if (!type) return undefined
  if (type === 'dropset') return { type: 'dropset', count: had?.count || 1, pct: had?.pct || 20 }
  // A cluster set keeps the sets and reps above and cuts each set into mini-sets.
  if (type === 'cluster')
    return {
      type: 'cluster',
      size: had?.size || Math.min(3, Math.max(1, Math.round((reps || 9) / 3))),
      restSec: had?.type === 'cluster' ? had.restSec : 20
    }
  // The activation set's own reps are whatever "Reps" above already says — a rest-pause plan only
  // adds two new numbers: the total extra reps wanted past it, and the rest between the bursts that
  // total gets split into.
  return { type: 'restpause', totalReps: had?.totalReps || reps || 8, restSec: had?.restSec || restPauseSec || 15 }
}

/** What the picked type does to the sets, in words. */
function explained(x: Intensifier, reps: number) {
  if (x.type === 'dropset')
    return x.on === 'last'
      ? t(
          'Your last set becomes a drop-set: after it, {0} drop(s) with no rest, each about {1}% lighter. The other sets stay straight.',
          x.count,
          x.pct
        )
      : t(
          'Every set becomes a drop-set: after the main set, {0} drop(s) with no rest, each about {1}% lighter.',
          x.count,
          x.pct
        )
  return x.type === 'cluster'
    ? t(
        'Every set becomes a cluster: {0} reps in mini-sets of {1}, {2}s to breathe between them, same weight throughout. Heavy work with fewer ugly last reps.',
        reps,
        x.size,
        x.restSec
      )
    : t(
        'Every set becomes rest-pause: {0} reps to start, then {1} more split into short bursts, {2}s rest before each, roughly halving each time.',
        reps,
        x.totalReps,
        x.restSec
      )
}

type NumbersProps = { x: Intensifier; set: (change: Partial<Intensifier>) => void }
function DropNumbers({ x, set }: NumbersProps) {
  return (
    <>
      {/* Reddit: drops on the last set only, planned once instead of added every session. */}
      <Segmented
        className="seg-drops"
        value={x.on === 'last' ? 'last' : 'all'}
        onChange={v => set({ on: v === 'last' ? 'last' : undefined })}
        options={[
          { value: 'all', label: t('Every set') },
          { value: 'last', label: t('Last set only') }
        ]}
      />
      <div className="row cfgrow" style={{ marginBottom: 8, marginTop: 8 }}>
        <Stepper
          label={t('Drops')}
          value={x.count!}
          step={1}
          min={1}
          decimal={false}
          onChange={v => set({ count: v })}
        />
        <Stepper
          label={t('Weight drop (%)')}
          value={x.pct!}
          step={5}
          min={5}
          decimal={false}
          onChange={v => set({ pct: v })}
        />
      </div>
    </>
  )
}

function RestPauseNumbers({ x, set }: NumbersProps) {
  return (
    <div className="row cfgrow" style={{ marginBottom: 8 }}>
      <Stepper
        label={t('Rest-pause reps')}
        value={x.totalReps!}
        step={1}
        min={1}
        decimal={false}
        onChange={v => set({ totalReps: v })}
      />
      <Stepper
        label={t('Rest (s)')}
        value={x.restSec!}
        step={5}
        min={5}
        decimal={false}
        onChange={v => set({ restSec: v })}
      />
    </div>
  )
}

function ClusterNumbers({ x, set }: NumbersProps) {
  return (
    <div className="row cfgrow" style={{ marginBottom: 8 }}>
      <Stepper
        label={t('Reps per mini-set')}
        value={x.size!}
        step={1}
        min={1}
        decimal={false}
        onChange={v => set({ size: v })}
      />
      <Stepper
        label={t('Rest (s)')}
        value={x.restSec!}
        step={5}
        min={5}
        decimal={false}
        onChange={v => set({ restSec: v })}
      />
    </div>
  )
}

// A pyramid already shapes every set; a drop-set or rest-pause would reshape them again.
/** Straight sets, or a drop-set, rest-pause or cluster with its numbers. */
export function SetType({ d }: SectionProps) {
  const { c, setC, st } = d
  const x = c.intensifier
  const set = (change: Partial<Intensifier>) => setC(y => ({ ...y, intensifier: { ...y.intensifier, ...change } }))
  return (
    <>
      <h4 className="sec">{t('Set type')}</h4>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        <SelectRow
          title={t('Intensifier')}
          sheetTitle={t('Intensifier')}
          value={x?.type || ''}
          onChange={v => setC(y => ({ ...y, intensifier: picked(v, y, st.restPauseSec) }))}
          options={[
            { value: '', label: t('None') },
            { value: 'dropset', label: t('Drop-set') },
            { value: 'restpause', label: t('Rest-pause') },
            { value: 'cluster', label: t('Cluster') }
          ]}
        />
      </div>
      {x?.type === 'dropset' && <DropNumbers {...{ x, set }} />}
      {x?.type === 'restpause' && <RestPauseNumbers {...{ x, set }} />}
      {x?.type === 'cluster' && <ClusterNumbers {...{ x, set }} />}
      {x?.type && (
        <div className="small dim" style={{ marginTop: -2, marginBottom: 18 }}>
          {explained(x, c.reps || 0)}
        </div>
      )}
    </>
  )
}
