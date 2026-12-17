import { tempoSheet } from '../../components/Tempo.tsx'
import { normalizeTempo, repSec } from '../../lib/tempo.ts'
import { fmtNum } from '@forklift/core/format'
import { sideReps } from '@forklift/core/history'
import { t, tn } from '@forklift/core/i18n'
import { withBandEx, setBandsOf, toggleSetBand } from '@forklift/core/bands'
import { pyramidFromFlat, flatFromPyramid } from '@forklift/core/pyramid'
import { BandChips } from '../../components/Bands.tsx'
import { Row, Switch } from '../../components/ui.tsx'
import { update } from '../shared.ts'
import { heldToRange, type Draft, type SectionProps } from './draft.ts'

function BodyweightRow({ d }: SectionProps) {
  const { setC, mode, bw } = d
  return (
    <Row
      icon="figureStrength"
      iconTint="var(--acc)"
      title={t('Bodyweight')}
      subtitle={
        bw
          ? mode === 'time'
            ? t('No weight to enter. Just time the hold.')
            : t('No weight to enter. Just log the reps.')
          : t('Ask for a weight on every set.')
      }
    >
      <Switch checked={bw} onChange={v => setC(x => ({ ...x, bodyweight: v, weight: v ? 0 : x.weight }))} />
    </Row>
  )
}

function perSideText({ c, mode, perSide }: Draft) {
  if (mode === 'time')
    return perSide
      ? tn(
          '{0} set becomes {1}: one on each side, {2}s held every time.',
          '{0} sets become {1}: one on each side, {2}s held every time.',
          c.sets || 0,
          (c.sets || 0) * 2,
          c.sec || 0
        )
      : t('For side planks, single-arm holds and the like. Trains each side on its own.')
  return perSide
    ? t('You still log the total: {0} is {1} per side.', c.reps || 0, fmtNum(sideReps(c.reps)))
    : t('For lunges, single-arm rows and the like.')
}
function PerSideRow({ d }: SectionProps) {
  const { setC, mode, perSide } = d
  return (
    <Row icon="sides" iconTint="var(--blue)" title={t('Per side')} subtitle={perSideText(d)}>
      {/* Reps: turning it on rounds the target up to an even number, since half of an odd total
            is a rep one side does not get. Time: nothing to round — a hold's whole duration
            happens twice, so only the flag changes (buildWorkSets doubles the planned sets). */}
      <Switch
        checked={perSide}
        onChange={v =>
          setC(x => {
            if (mode === 'time') return { ...x, side: v || undefined }
            return heldToRange(
              { ...x, side: v || undefined, reps: v ? Math.ceil((x.reps || 0) / 2) * 2 : x.reps },
              'reps',
              d
            )
          })
        }
      />
    </Row>
  )
}

// Resistance bands (Reddit): chips under every set, and the bands each set starts with. Bands per
// set (core/bands.ts): the exercise's own say lives in S.bandEx, for every slot of it.
function BandRows({ d }: SectionProps) {
  const { ex, c, setC, bandsByEq, bandsOn } = d
  const setBandsOn = (on: boolean) =>
    update(s => {
      s.bandEx = withBandEx(s.bandEx, ex.id, on, bandsByEq)
    })
  return (
    <>
      <Row
        icon="kettlebell"
        iconTint="var(--pink)"
        title={t('Log with bands')}
        subtitle={
          bandsOn
            ? t('Each set gets band chips. Pick the ones it starts with below.')
            : t('Pick the band colour per set, "15 × Red".')
        }
      >
        <Switch checked={bandsOn} onChange={setBandsOn} />
      </Row>
      {bandsOn && (
        <div style={{ padding: '4px 12px 10px' }}>
          <BandChips
            className="plan"
            label={t('Bands every set starts with')}
            value={setBandsOf({ bands: c.bands })}
            onToggle={id => setC(x => ({ ...x, bands: toggleSetBand({ bands: x.bands }, id).bands }))}
          />
        </div>
      )}
    </>
  )
}

// The last work set of every session is marked as taken to failure, like Greyskull's final AMRAP
// set (workout-model isFailureSet, history.ts applyFailurePlan). A pyramid already has its Max set
// for that.
function FailureRow({ d }: SectionProps) {
  const { c, setC } = d
  return (
    <Row
      icon="gauge"
      iconTint="var(--purple)"
      title={t('Last set to failure')}
      subtitle={
        c.lastToFailure
          ? t('The last set goes until nothing is left, and counts as all-out effort unless you rate it.')
          : t('Plan the final set as an all-out one.')
      }
    >
      <Switch checked={c.lastToFailure === true} onChange={v => setC(x => ({ ...x, lastToFailure: v || undefined }))} />
    </Row>
  )
}

// Off keeps the list as `pyramidDraft`, so a stray tap does not lose it before Save (save writes
// neither field unless the toggle is on).
function PyramidRow({ d }: SectionProps) {
  const { setC, pyramid } = d
  return (
    <Row
      icon="steps"
      iconTint="var(--acc)"
      title={t('Pyramid sets')}
      subtitle={t('A different rep target for each set, e.g. 12 · 8 · 6 · Max · 12.')}
    >
      <Switch
        checked={pyramid}
        onChange={v =>
          setC(x =>
            v
              ? { ...x, pyramid: x.pyramidDraft || pyramidFromFlat(x), intensifier: undefined }
              : { ...x, ...flatFromPyramid(x.pyramid!), pyramidDraft: x.pyramid, pyramid: undefined }
          )
        }
      />
    </Row>
  )
}

// Tempo (#572): seconds down, pause, up, squeeze, shown on the exercise in every workout with a
// guide that counts it. Written only when set, so a slot without keeps its shape.
function TempoRow({ d }: SectionProps) {
  const { c, setC } = d
  const tempo = normalizeTempo(c.tempo)
  return (
    <Row
      icon="stopwatch"
      iconTint="var(--teal)"
      title={t('Tempo')}
      subtitle={
        tempo
          ? t('{0} s per rep, a guide in the workout counts it for you.', repSec(c.tempo))
          : t('Like 3-1-1-0: three seconds down, one at the bottom, one up.')
      }
      value={tempo || t('None')}
      accessory="chevron"
      onClick={() =>
        tempoSheet({
          value: tempo,
          onDone: v => setC(x => ({ ...x, tempo: v || undefined }))
        })
      }
    />
  )
}

/** The switches: bodyweight, per side, bands, last set to failure, pyramid and tempo (#31, #32, #33). */
export function SetOptions({ d }: SectionProps) {
  const { mode, pyramid } = d
  return (
    <div className="sect-b" style={{ marginBottom: 8 }}>
      <BodyweightRow d={d} />
      {mode !== 'cardio' && mode !== 'distance' && <PerSideRow d={d} />}
      {mode === 'reps' && <BandRows d={d} />}
      {!pyramid && <FailureRow d={d} />}
      {mode === 'reps' && <PyramidRow d={d} />}
      {mode === 'reps' && <TempoRow d={d} />}
    </div>
  )
}
