import { useMemo, useState } from 'react'
import { effortOf } from '@forklift/core/history'
import { fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import LineChart, { type ChartPoint } from '../../components/LineChart.tsx'
import { StackBar, type StackPart } from '../../components/StatBars.tsx'
import {
  displayScale,
  scaleName,
  toScale,
  effortSummary,
  effortWeeks,
  effortHistogram,
  HARD_RIR,
  rirOf,
  readsRatingsOnly
} from '../../lib/effort.ts'
import { anchorsByWorkout, resolveSetRir } from '../../lib/recovery.ts'
import { Segmented } from '../../components/ui.tsx'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'
import { profileBodyweightKg } from './common.ts'

/** What the card reads: the average, its weeks and its spread, from the ratings or an estimate. */
function useEffort(S: State, win: number) {
  // Every set without a logged rating is estimated (the same precedence fatigue scoring uses:
  // logged effort first, Epley-inverse estimate against the 90-day anchor second), so the
  // average always speaks for the whole training, not just the rated subset. Estimates never
  // override a real rating, so a fully rated window still reads exactly its logged numbers.
  // The bodyweight is null when none is known, as lib/recovery.ts reads it.
  const opts = useMemo(
    () => ({ unit: S.unit, bodyweightKg: profileBodyweightKg(S) }) as { unit?: string; bodyweightKg?: number },
    [S.unit, S.bodyweight]
  )
  const anchors = useMemo(() => anchorsByWorkout(S.workouts, opts), [S.workouts, opts])
  // The summary, the weekly curve and the histogram each walk the same sets; a set's reading
  // depends only on the anchors and options, so it is worked out once per set, not three times.
  const resolve = useMemo(() => {
    const seen = new WeakMap()
    return (s: SetRow, w: Workout, e: Entry) => {
      if (seen.has(s)) return seen.get(s)
      const r = resolveSetRir(s, s, e, w, anchors.get(w), opts)
      seen.set(s, r)
      return r
    }
  }, [anchors, opts])
  // With enough real ratings in the period the card is those ratings alone; the estimate only
  // stands in for a history with too few, and says what it is (lib/effort.ts readsRatingsOnly).
  const enoughRated = readsRatingsOnly(S, win)
  // lib/effort.ts passes the set, its workout and its entry; rirOf reads the set alone.
  const read = (enoughRated ? rirOf : resolve) as typeof rirOf
  const sum = effortSummary(S, win, read)
  return {
    estimated: !enoughRated && sum.est > 0,
    sum,
    weeks: effortWeeks(S, win, read),
    hist: effortHistogram(S, win, read)
  }
}
type Reading = ReturnType<typeof useEffort>
type Scale = ReturnType<typeof displayScale>

// The bins of the stacked bar, hardest first, as one ordered ramp of the effort colour: the
// harder the set, the more ink (dataviz: ordered categories take one hue, light to dark). Steps of
// opacity on the one ink, so the ramp needs no colour-mix fallback. Sets past the hard line are
// grey, as their bars were.
const EFFORT_RAMP = [1, 0.72, 0.5, 0.34]
function binsOf(hist: Reading['hist'], kind: Scale): StackPart[] {
  const hd = scaleName(kind)
  // Bins run hardest-first in both scales: RIR 0 and RPE 10 are the same set.
  const binLabel = (b: { tail?: boolean; rir: number }) =>
    kind === 'rpe' ? (b.tail ? '≤ 6' : String(10 - b.rir)) : b.tail ? b.rir + '+' : String(b.rir)
  return hist.map((b: { rir: number; n: number; pct?: number; tail?: boolean }, i: number) =>
    b.rir <= HARD_RIR
      ? {
          key: String(b.rir),
          label: hd + ' ' + binLabel(b),
          n: b.n,
          share: b.pct || 0,
          color: 'var(--gold-ink)',
          opacity: EFFORT_RAMP[Math.min(i, 3)]
        }
      : { key: String(b.rir), label: hd + ' ' + binLabel(b), n: b.n, share: b.pct || 0, color: 'var(--label-3)' }
  )
}

// One figure leads (the average); the share of hard sets is its sentence, in ink, not a second
// headline in yellow competing with it.
function EffortHead({ sum, estimated, kind }: Pick<Reading, 'sum' | 'estimated'> & { kind: Scale }) {
  const hd = scaleName(kind)
  return (
    <>
      <div className="effort-head">
        <span className="stat-v">{sum.avg == null ? '–' : fmtNum(toScale(kind, sum.avg)) + ' ' + hd}</span>
        <span className="small dim">{t('average effort')}</span>
      </div>
      <div className="small effort-sub">
        {sum.hardPct != null && (
          <>
            <b>{Math.round(sum.hardPct * 100)}%</b> {t('at {0} {1} or harder', hd, fmtNum(toScale(kind, HARD_RIR)))} ·{' '}
          </>
        )}
        <span className="dim">
          {estimated
            ? t('{0} rated · {1} estimated of {2} sets', sum.rated, sum.est, sum.done)
            : t('{0} of {1} finished sets rated', sum.rated, sum.done)}
        </span>
      </div>
      {estimated && (
        <div className="small dim effort-est" data-effort-estimated>
          {t(
            'Estimated from your weights, taking your best set of the last 90 days as all-out. Rate a few sets and this turns into the real thing.'
          )}
        </div>
      )}
    </>
  )
}

function EffortByWeek({ weeks, kind }: Pick<Reading, 'weeks'> & { kind: Scale }) {
  const hd = scaleName(kind)
  // The week's set count rides along in the tooltip, because the pair is the reading:
  // volume up with effort up is fatigue piling up, volume up with effort flat is adaptation.
  const pts = weeks.map(w => ({ t: w.t, y: toScale(kind, w.rir), note: t('{0} sets', w.sets) }))
  if (pts.length <= 1) return null
  return (
    <>
      <h4 className="sec">{t('Week by week')}</h4>
      {/* Harder is up on either scale, and the axis says so in words: an RIR axis counts down
            as the sets get harder, so its 0 sits at the top. */}
      <div className="chart">
        <LineChart
          points={pts as ChartPoint[]}
          h={140}
          unit={hd}
          color="var(--gold-ink)"
          invert={kind === 'rir'}
          yHint={{ hi: t('Harder') }}
          tickPrefix={hd + ' '}
          ariaLabel={t('Week by week')}
        />
      </div>
    </>
  )
}

// How hard the training was: the half of the picture a volume chart cannot show. Everything
// is computed in RIR (lib/effort.ts) and converted to whichever scale this profile reads.
// Every number carries how much of the training it speaks for: rating is optional and off by
// default, so a partly rated history is the normal case, and an average without its
// denominator would quietly speak for sets that were never rated.
export function EffortCard({ S }: { S: State }) {
  const [win, setWin] = useState(90)
  const kind = displayScale(S)
  const { sum, weeks, hist, estimated } = useEffort(S, win)
  return (
    <div className="card effort-card">
      <h2>
        {t('Effort')}{' '}
        <span className="dim">
          · {t('how close to failure')}
          {estimated ? ' · ' + t('estimated') : ''}
        </span>
      </h2>
      <Segmented
        className="seg-range"
        of={t('Effort')}
        value={win}
        onChange={setWin}
        options={[
          { value: 30, label: '30d' },
          { value: 90, label: '90d' },
          { value: 365, label: '1Y' },
          { value: 0, label: t('All') }
        ]}
      />
      {sum.rated === 0 && sum.est === 0 ? (
        <div className="muted small">{t('No rated sets in this period.')}</div>
      ) : (
        <>
          <EffortHead {...{ sum, estimated, kind }} />
          {effortOf(S) === 'none' && (
            <div className="small effort-off">
              {t('Effort per set is off. Turn it on in Settings → Workout to keep rating.')}
            </div>
          )}
          <EffortByWeek {...{ weeks, kind }} />
          <h4 className="sec">{t('Where the sets land')}</h4>
          <StackBar
            parts={binsOf(hist, kind)}
            ariaLabel={t('Where the sets land')}
            fmtValue={p => (p.n ? p.n + ' · ' + Math.round(p.share * 100) + '%' : '–')}
          />
          <div className="small dim effort-foot">
            {t(
              'Most working sets belong close to failure, not at it. Half at the floor and half at the top still average out to a healthy-looking middle.'
            )}
          </div>
        </>
      )}
    </div>
  )
}
