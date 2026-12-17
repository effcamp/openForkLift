import type { ExCfg } from '@forklift/core/model'
import { t } from '@forklift/core/i18n'
import { nameIn } from '../../lib/a11y-name.ts'
import Stepper from '../../components/Stepper.ts'
import { Button } from '../../components/ui.tsx'
import { pyramidLabel, PYRAMID_MAX, MAX_PYRAMID_SETS, PYRAMID_PRESETS } from '@forklift/core/pyramid'
import type { SectionProps } from './draft.ts'

/** A number for every set of the pyramid, 0 where the list has none. */
const perSet = (x: ExCfg, list: number[] | undefined) => x.pyramid!.map((_, j) => list?.[j] || 0)
const withLastAgain = (x: ExCfg, list: number[] | undefined) => {
  if (!list?.length) return list
  const all = perSet(x, list)
  return [...all, all.at(-1) || 0]
}

/** One set: its reps or Max, its rest and its weight. */
function PyramidSet({ d, p, i }: SectionProps & { p: number | 'max'; i: number }) {
  const { c, setC, st, bw, perSide } = d
  const setPyramidAt = (v: number | 'max') =>
    setC(x => ({ ...x, pyramid: x.pyramid!.map((q, j) => (j === i ? v : q)) }))
  return (
    <div style={{ marginBottom: 10 }}>
      <div className="row cfgrow" style={{ marginBottom: 4 }}>
        {p === PYRAMID_MAX ? (
          <div className="small">
            <strong>{t('Set {0}', i + 1)}</strong> · {t('Max: as many reps as you can')}
          </div>
        ) : (
          <Stepper
            label={t('Set {0}', i + 1)}
            value={p}
            step={perSide ? 2 : 1}
            min={1}
            decimal={false}
            onChange={v => setPyramidAt(v)}
          />
        )}
        <Stepper
          label={t('Rest (s)')}
          of={t('Set {0}', i + 1)}
          value={c.pyramidRest?.[i] || 0}
          step={15}
          decimal={false}
          onChange={v => setC(x => ({ ...x, pyramidRest: perSet(x, x.pyramidRest).map((r, j) => (j === i ? v : r)) }))}
        />
      </div>
      {/* Bodyweight work has its one "Added" load below instead. */}
      {!bw && (
        <div className="row cfgrow" style={{ marginBottom: 4 }}>
          <Stepper
            label={t('Weight ({0})', st.unit)}
            of={t('Set {0}', i + 1)}
            value={c.pyramidWeight?.[i] || 0}
            step={2.5}
            onChange={v =>
              setC(x => ({ ...x, pyramidWeight: perSet(x, x.pyramidWeight).map((r, j) => (j === i ? v : r)) }))
            }
          />
        </div>
      )}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <Button
          size="sm"
          variant={p === PYRAMID_MAX ? 'primary' : 'plain'}
          aria-pressed={p === PYRAMID_MAX}
          aria-label={nameIn(t('Set {0}', i + 1), t('Max'))}
          onClick={() => setPyramidAt(p === PYRAMID_MAX ? c.reps || 10 : PYRAMID_MAX)}
        >
          {t('Max')}
        </Button>
        {c.pyramid!.length > 1 && (
          <Button
            size="sm"
            icon="trash"
            aria-label={nameIn(t('Set {0}', i + 1), t('Remove set'))}
            title={t('Remove set')}
            onClick={() =>
              setC(x => ({
                ...x,
                pyramid: x.pyramid!.filter((_, j) => j !== i),
                pyramidRest: x.pyramidRest?.filter((_, j) => j !== i),
                pyramidWeight: x.pyramidWeight?.filter((_, j) => j !== i)
              }))
            }
          />
        )}
      </div>
    </div>
  )
}

// Pyramid sets: a row per set, each with its own reps or Max, rest and weight. A set left
// at 0 weight starts from that same set last time (buildSets).
export function PyramidSets({ d }: SectionProps) {
  const { c, setC, bw } = d
  return (
    <div style={{ marginTop: -10, marginBottom: 18 }}>
      {/* Presets replace the list (and its rests and weights) in one tap; the sheet is not saved
          until Save. */}
      <div className="chips" style={{ marginBottom: 10 }}>
        {PYRAMID_PRESETS.map((preset, k) => (
          <button
            key={k}
            type="button"
            className="chip"
            onClick={() =>
              setC(x => ({ ...x, pyramid: [...preset], pyramidRest: undefined, pyramidWeight: undefined }))
            }
          >
            {pyramidLabel(preset)}
          </button>
        ))}
      </div>
      {c.pyramid!.map((p, i) => (
        <PyramidSet key={i} {...{ d, p, i }} />
      ))}
      <Button
        size="sm"
        icon="plus"
        disabled={c.pyramid!.length >= MAX_PYRAMID_SETS}
        onClick={() =>
          setC(x => ({
            ...x,
            pyramid: [...x.pyramid!, x.pyramid![x.pyramid!.length - 1]!],
            // The new set copies the last one's rest and weight too, like its target.
            pyramidRest: withLastAgain(x, x.pyramidRest),
            pyramidWeight: withLastAgain(x, x.pyramidWeight)
          }))
        }
      >
        {t('Add set')}
      </Button>
      <div className="small dim" style={{ marginTop: 8 }}>
        {t('A set left at 0 rest uses the exercise’s rest.')}
      </div>
      {!bw && (
        <div className="small dim" style={{ marginTop: 4 }}>
          {t('A set left at 0 weight starts from that set’s weight last time.')}
        </div>
      )}
    </div>
  )
}
