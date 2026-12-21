// Stats → Overview → Daily form (v1.4.5, gm-insights): the vitals the phone's health store has
// (lib/vitals.ts: last night's sleep, resting heart rate, HRV, today's steps, each next to your own
// usual), and what your check-ins and sleep say about how the workouts went (lib/form-insights.ts).
// Patterns only once there is enough to compare, with the counts on both sides and a plain word on
// how sure it is. Shown with the Health module on, once there is a check-in or a vital to show.
// Home shows it too (#241), `compact`: today's verdict and vitals only, a tap opening Stats.
import { useEffect, useMemo, useState } from 'react'
import { t, tn } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { MOBILE } from '../lib/mobile.ts'
import { loadHealth, onHealthChange, type HealthFile } from '../lib/health-sync.ts'
import { vitalsSummary } from '../lib/vitals.ts'
import { formDays, formScore, isRough, offerCheckin, type DayForm } from '../lib/daily-form.ts'
import { useStore } from '../store/useStore.ts'
import { Button } from './ui.tsx'
import {
  formInsights,
  insightProgress,
  workoutPerformance,
  type Insight,
  type Performance
} from '../lib/form-insights.ts'
import { displayScale } from '../lib/effort.ts'
import CardHead from './CardHead.tsx'
import Icon from './Icon.tsx'
import type { State } from '@forklift/core/model'
import { addDays } from '@forklift/core/time'

export type { Insight }

// The good side of each factor, as the row's title.
const FACTOR_LABEL: Record<string, (() => string) | undefined> = {
  sleepHours: () => t('After 7 hours of sleep or more'),
  sleep: () => t('When you rate your sleep Great'),
  energy: () => t('When your energy is High'),
  fresh: () => t('When your muscles are Fresh'),
  calm: () => t('When your mind is Calm'),
  form: () => t('On your good-form days')
}
const METRIC_LABEL: Record<string, (() => string) | undefined> = {
  strength: () => t('Estimated strength'),
  volume: () => t('Volume'),
  effort: () => t('Reps in reserve')
}
const SURE: Record<string, (() => string) | undefined> = {
  chance: () => t('Could easily be chance'),
  maybe: () => t('Leaning that way'),
  consistent: () => t('Pretty consistent so far')
}

const signed = (n: number, digits = 0) =>
  (n > 0 ? '+' : n < 0 ? '−' : '±') + fmtNum(Math.abs(Math.round(n * 10 ** digits) / 10 ** digits))

/** The words of one insight row: { title, value, sub }. */
export function insightWords(x: Insight, S: State) {
  const value = x.flat
    ? t('About the same')
    : x.metric === 'effort'
      ? displayScale(S) === 'rpe'
        ? t('{0} RPE', signed(-x.diff, 1))
        : t('{0} RIR', signed(x.diff, 1))
      : signed(x.diff) + ' %'
  const sub = [
    METRIC_LABEL[x.metric]?.() ?? x.metric,
    t('{0} vs {1} workouts', fmtNum(x.good.n), fmtNum(x.other.n)),
    SURE[x.confidence]?.() ?? x.confidence
  ].join(' · ')
  return { title: FACTOR_LABEL[x.factor]?.() ?? x.factor, value, sub }
}

function Vital({ label, value, unit, usual }: { label: string; value: string; unit?: string; usual?: string | null }) {
  return (
    <div className="dfc-vital">
      <span className="dfc-vital-k">{label}</span>
      <b>
        {value}
        {unit && <i> {unit}</i>}
      </b>
      <span className="dfc-vital-s">{usual || ' '}</span>
    </div>
  )
}

// One computation per workout list (the store keeps the same array until a workout changes), so
// coming back to Stats does not walk the whole history again.
let perfCache: { key: unknown[]; perf: Performance[] } | null = null
export function cachedPerformance(S: State): Performance[] {
  // Everything workoutPerformance reads: the 1RM formula and what counts towards volume too.
  const key = [S.workouts, S.unit, S.oneRmFormula, S.volumeWarmups, S.volumeBodyweight, S.bodyweight]
  if (perfCache?.key.every((k, i) => k === key[i])) return perfCache.perf
  const perf = workoutPerformance(S)
  perfCache = { key, perf }
  return perf
}

// The health store's file, read once and followed while the card is up (phone only).
function useHealthFile(): HealthFile | null {
  const [h, setH] = useState<HealthFile | null>(null)
  useEffect(() => {
    if (!MOBILE) return undefined
    let gone = false
    loadHealth()
      .then(f => {
        if (!gone) setH(f)
        return undefined
      })
      .catch(() => {})
    const off = onHealthChange(f => {
      if (!gone) setH(f)
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  return h
}

// The one-time question that switches the check-in on.
function OfferCard({ setOn }: { setOn: (v: boolean) => void }) {
  return (
    <div className="card dform-card" data-daily-form="offer">
      <CardHead
        icon="moon"
        tint="var(--indigo)"
        eyebrow={t('Daily form')}
        title={t('Check in before workouts?')}
        sub={t(
          'Four taps on sleep, energy, muscles and mind. On a rough day ForkLift offers to go lighter, and after a few weeks you see what your good days have in common.'
        )}
      />
      <div className="card-head-indent row" style={{ gap: 8, marginTop: 10 }}>
        <Button size="sm" variant="tinted" icon="check" onClick={() => setOn(true)}>
          {t('Turn it on')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOn(false)}>
          {t('Not for me')}
        </Button>
      </div>
    </div>
  )
}

// A take-it-easy day is one the check-in offered to go lighter on.
function dayTitle(today: DayForm | undefined): string {
  if (!today) return t('How your days and your workouts line up')
  if (isRough(today)) return t('Today is a take-it-easy day')
  return (formScore(today) ?? 0) >= 3.5 ? t('Today looks like a good one') : t('Today is a middling sort of day')
}

const hm = (m: number): string => {
  const hh = Math.floor(m / 60),
    mm = Math.round(m % 60)
  return mm ? t('{0} h {1} min', fmtNum(hh), fmtNum(mm)) : t('{0} h', fmtNum(hh))
}
const usual = (u: number | null | undefined, f: (v: number) => string) => (u ? t('Usually {0}', f(u)) : null)

type VitalsSummary = NonNullable<ReturnType<typeof vitalsSummary>>

// Last night's sleep, resting heart rate, HRV and steps, each by your usual.
function VitalRows({ vs, today, compact }: { vs: VitalsSummary | null; today: string; compact: boolean }) {
  return (
    <>
      <div className="dfc-vitals">
        {vs?.sleep && <Vital label={t('Sleep')} value={hm(vs.sleep.v)} usual={usual(vs.sleep.usual, hm)} />}
        {vs?.rhr && (
          <Vital
            label={t('Resting heart rate')}
            value={fmtNum(vs.rhr.v)}
            unit="bpm"
            usual={usual(vs.rhr.usual, v => fmtNum(v))}
          />
        )}
        {vs?.hrv && (
          <Vital
            label={t('HRV (RMSSD)')}
            value={fmtNum(vs.hrv.v)}
            unit="ms"
            usual={usual(vs.hrv.usual, v => fmtNum(v))}
          />
        )}
        {vs?.steps && (
          <Vital
            label={vs.steps.d === today ? t('Steps today') : t('Steps')}
            value={fmtNum(vs.steps.v)}
            usual={usual(vs.steps.usual, v => fmtNum(v))}
          />
        )}
      </div>
      {!compact && <div className="small dim dfc-src">{t('From Health Connect, read-only, on this phone only.')}</div>}
    </>
  )
}

// The patterns worth saying, at most three.
function InsightRows({ shown, S }: { shown: Insight[]; S: State }) {
  return (
    <div className="dfc-ins" data-insights>
      {shown.map(x => {
        const w = insightWords(x, S)
        return (
          <div className="dfc-in" key={x.factor + x.metric}>
            <div className="dfc-in-m">
              <span className="dfc-in-t">{w.title}</span>
              <span className="dfc-in-s">{w.sub}</span>
            </div>
            <span className={'dfc-in-v' + (x.diff > 0 ? ' up' : ' down')}>{w.value}</span>
          </div>
        )
      })}
    </div>
  )
}

// Which card, if any: none, the one-time offer, or the card itself.
function cardShows({
  checkins,
  anyVital,
  on,
  offer,
  compact
}: {
  checkins: boolean
  anyVital: boolean
  on: boolean
  offer: boolean
  compact: boolean
}): 'none' | 'offer' | 'card' {
  if (!checkins && !anyVital && !on && !offer) return 'none'
  // Home has nothing to say until there is a check-in or a vital; the offer is Stats' to make.
  if (compact && !checkins && !anyVital) return 'none'
  return offer && !checkins && !anyVital ? 'offer' : 'card'
}

// What the check-ins say about the workouts, or how far there is to go before they say anything.
function Findings({
  insights,
  progress,
  S
}: {
  insights: Insight[]
  progress: ReturnType<typeof insightProgress> | null
  S: State
}) {
  const shown = insights.filter(x => !x.flat).slice(0, 3)
  const flatOnes = insights.filter(x => x.flat)
  return (
    <>
      {shown.length > 0 && <InsightRows shown={shown} S={S} />}
      {!shown.length && flatOnes.length > 0 && (
        <div className="small muted dfc-note">
          {t('So far your good and rough days end in about the same workouts. Nice and steady.')}
        </div>
      )}
      {progress && (
        <div className="small muted dfc-note">
          {t(
            'Insights show up once there is enough to compare: {0} of {1} workouts so far.',
            fmtNum(Math.min(progress.have, progress.need)),
            fmtNum(progress.need)
          )}
        </div>
      )}
      {insights.length > 0 && (
        <div className="small dim dfc-note">
          {t('Patterns, not proof. Sleep is rarely the only thing that changed that day.')}
        </div>
      )}
    </>
  )
}

export default function DailyFormCard({
  S,
  compact = false,
  onOpen
}: {
  S: State
  /** Home's card: no insights (they read every workout) and no switch-on offer, tap to open. */
  compact?: boolean
  onOpen?: () => void
}) {
  const h = useHealthFile()
  const vitals = h?.readVitals ? (h.vitals ?? null) : null
  const today = todayISO()
  const days = formDays(S)
  const vs = vitals ? vitalsSummary(vitals, today) : null
  const anyVital = vs && Object.values(vs).some(Boolean)
  const offer = offerCheckin(S)
  // The comparison reads every workout (about 120 ms over 2,000 of them), so only for the card that
  // shows it: not for the one-time offer, not when the card is not there at all.
  const needPerf = !compact && (days.length > 0 || !!anyVital || S.dailyForm === true)
  // Only the parts of S each one reads.
  /* oxlint-disable react-hooks/exhaustive-deps, react/memo-dependencies */
  const perf = useMemo(
    () => (needPerf ? cachedPerformance(S) : []),
    [needPerf, S.workouts, S.unit, S.oneRmFormula, S.volumeWarmups, S.volumeBodyweight, S.bodyweight]
  )
  const insights = useMemo(
    () => (needPerf ? formInsights(S, { vitals, perf }) : []),
    [needPerf, perf, S.dayForm, vitals]
  )
  /* oxlint-enable react-hooks/exhaustive-deps, react/memo-dependencies */
  const shows = cardShows({ checkins: days.length > 0, anyVital: !!anyVital, on: S.dailyForm === true, offer, compact })
  if (shows === 'none') return null
  // Asked once, here and never on Start: switched on, the check-in opens before the next workout.
  const setOn = (v: boolean) =>
    useStore.getState().update((s: State) => {
      s.dailyForm = v
    })
  if (shows === 'offer') return <OfferCard setOn={setOn} />

  const recent = days.filter(d => d.d > addDays(today, -14))
  const title = dayTitle(days.find(d => d.d === today))
  const sub = recent.length
    ? tn('{0} check-in in the last two weeks', '{0} check-ins in the last two weeks', recent.length)
    : null

  const progress = !compact && !insights.length ? insightProgress(S, { vitals, perf }) : null

  return (
    <div className={'card dform-card' + (onOpen ? ' tap-host' : '')} data-daily-form>
      <CardHead
        icon="moon"
        tint="var(--indigo)"
        eyebrow={t('Daily form')}
        title={title}
        sub={sub}
        open={onOpen && { onClick: onOpen }}
        action={onOpen && <Icon name="chevronRight" className="chev" />}
      />
      {anyVital && <VitalRows vs={vs} today={today} compact={compact} />}
      <Findings insights={insights} progress={progress} S={S} />
    </div>
  )
}
