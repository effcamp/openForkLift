import { t } from '@forklift/core/i18n'
import Stepper from '../../components/Stepper.ts'
import { speedUnitOf, toSpeed, fromSpeed } from '@forklift/core/speed'
import {
  clampIncline,
  inclineFits,
  INCLINE_MAX,
  INCLINE_STEP,
  clampLevel,
  levelFits,
  LEVEL_MAX
} from '@forklift/core/incline'
import { backoffOffered } from '../ProgressionFields.tsx'
import type { Draft, SectionProps } from './draft.ts'
import { PLAN_MAX_SETS, PLAN_MAX_REPS } from './limits.ts'

const withIncline = ({ ex, c }: Draft) => inclineFits(ex) || (c.incline ?? 0) > 0
const withLevel = ({ ex, c }: Draft) => levelFits(ex) || (c.level ?? 0) > 0

function CardioTargets({ d }: SectionProps) {
  const { c, setC, st } = d
  const speedUnit = speedUnitOf(st)
  return (
    <>
      <Stepper
        label={t('Intervals')}
        value={c.sets!}
        step={1}
        decimal={false}
        onChange={v => setC(x => ({ ...x, sets: v }))}
      />
      <Stepper
        label={t('Minutes')}
        value={c.min!}
        step={1}
        decimal={false}
        onChange={v => setC(x => ({ ...x, min: v }))}
      />
      {/* Typed and stepped in the profile's unit, kept in km/h (core/speed.ts). */}
      <Stepper
        label={speedUnit === 'mph' ? t('Speed (mph)') : t('Speed (km/h)')}
        value={toSpeed(c.speed!, speedUnit)}
        step={0.5}
        onChange={v => setC(x => ({ ...x, speed: fromSpeed(v, speedUnit) }))}
      />
      {/* The grade it starts at, where the exercise has one (core/incline.ts); the workout rows
            take it from here when last time had none. */}
      {withIncline(d) && (
        <Stepper
          label={t('Incline (%)')}
          value={c.incline || 0}
          step={INCLINE_STEP}
          max={INCLINE_MAX}
          onChange={v => setC(x => ({ ...x, incline: clampIncline(v) }))}
        />
      )}
      {/* The resistance level it starts at on a bike, a rower or a cross trainer. */}
      {withLevel(d) && (
        <Stepper
          label={t('Level')}
          value={c.level || 0}
          step={1}
          decimal={false}
          max={LEVEL_MAX}
          onChange={v => setC(x => ({ ...x, level: clampLevel(v) }))}
        />
      )}
    </>
  )
}

function DistanceTargets({ d }: SectionProps) {
  const { c, setC, bw, st } = d
  return (
    <>
      {/* A carry or a sled (Reddit, #1011): metres per set, and the load. */}
      <Stepper
        label={t('Sets')}
        value={c.sets!}
        step={1}
        min={1}
        max={PLAN_MAX_SETS}
        decimal={false}
        onChange={v => setC(x => ({ ...x, sets: v }))}
      />
      <Stepper label={t('Metres')} value={c.m!} step={5} decimal={false} onChange={v => setC(x => ({ ...x, m: v }))} />
      {!bw && (
        <Stepper
          label={t('Weight ({0})', st.unit)}
          value={c.weight!}
          step={2.5}
          onChange={v => setC(x => ({ ...x, weight: v }))}
        />
      )}
    </>
  )
}

function TimeTargets({ d }: SectionProps) {
  const { c, setC, bw, st } = d
  return (
    <>
      <Stepper
        label={t('Sets')}
        value={c.sets!}
        step={1}
        min={1}
        max={PLAN_MAX_SETS}
        decimal={false}
        onChange={v => setC(x => ({ ...x, sets: v }))}
      />
      <Stepper
        label={t('Seconds')}
        value={c.sec!}
        step={5}
        decimal={false}
        onChange={v => setC(x => ({ ...x, sec: v }))}
      />
      {/* A bodyweight hold's load is the "Added" row below — showing both put two fields on
            one value. */}
      {!bw && (
        <Stepper
          label={t('Weight ({0})', st.unit)}
          value={c.weight!}
          step={2.5}
          onChange={v => setC(x => ({ ...x, weight: v }))}
        />
      )}
    </>
  )
}

function RepsTargets({ d }: SectionProps) {
  const { ex, c, setC, mode, bw, perSide, pyramid, ranged, rule, st } = d
  return (
    <>
      {/* Rest-pause always trains as exactly two rows — a warm-up at this rep count, then one
            rest-pause work set — so "Sets" has nothing left to mean and only invites a mismatch. */}
      {c.intensifier?.type !== 'restpause' && !pyramid && (
        <Stepper
          label={
            rule?.setting === 'setsMax'
              ? t('Sets from')
              : c.backoffSets && backoffOffered(c, mode, ex, bw)
                ? t('Top sets')
                : t('Sets')
          }
          value={c.sets!}
          step={1}
          min={1}
          max={PLAN_MAX_SETS}
          decimal={false}
          onChange={v => setC(x => ({ ...x, sets: v }))}
        />
      )}
      {!ranged && !pyramid && (
        <Stepper
          label={t('Reps')}
          value={c.reps!}
          step={perSide ? 2 : 1}
          max={PLAN_MAX_REPS}
          decimal={false}
          onChange={v => setC(x => ({ ...x, reps: v }))}
        />
      )}
      {/* On bodyweight work the weight stepper is the click #32 is about, so it is not here
            until there is a belt to describe — see the added-weight row below. */}
      {!bw && !pyramid && (
        <Stepper
          label={t('Weight ({0})', st.unit)}
          value={c.weight!}
          step={2.5}
          onChange={v => setC(x => ({ ...x, weight: v }))}
        />
      )}
    </>
  )
}

/** The numbers of a set: its count, and its reps, seconds, metres or minutes, and the weight. */
export function Targets({ d }: SectionProps) {
  const { mode, cardio } = d
  return (
    <>
      {/* Cardio with an incline or a level has four steppers: two rows of two on a phone, or the
        minutes show one digit (#338). */}
      <div
        className={'row cfgrow' + (cardio && (withIncline(d) || withLevel(d)) ? ' cfgrow-4' : '')}
        style={{ marginBottom: mode === 'time' ? 8 : 18 }}
      >
        {cardio ? (
          <CardioTargets d={d} />
        ) : mode === 'distance' ? (
          <DistanceTargets d={d} />
        ) : mode === 'time' ? (
          <TimeTargets d={d} />
        ) : (
          <RepsTargets d={d} />
        )}
      </div>
    </>
  )
}
