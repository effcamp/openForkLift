// The weekly rate under the body-weight chart (#759), on Home and in Stats: how fast the weight moves, in the profile's
// unit and in percent of body weight, and, with a corridor set, whether it is on pace. Without a real change it says that
// instead, in the words of the scale's page (core/weight-rate.ts, #592). Tapping it sets the corridor. Without one and
// without enough weigh-ins it stays out of the way.
import { useMemo, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t, dateLocale } from '@forklift/core/i18n'
import {
  CHANGE_DAYS,
  RATE_DAYS,
  weightRate,
  rateCorridor,
  rateStatus,
  type RateCorridor,
  type RateGoal,
  type WeightRate as Rate
} from '@forklift/core/weight-rate'
import { changeText } from '../lib/scale-course.ts'
import { weightUnitOf } from '../lib/food-body.ts'
import { useToday } from '../lib/today.ts'
import Icon from './Icon.tsx'
import { Button, NumberField, Segmented } from './ui.tsx'
import type { State, WeightUnit } from '@forklift/core/model'

// Two decimals, signed: a lean bulk is +0.2 kg a week, and one decimal would round half of it away.
const signed = (v: number) =>
  new Intl.NumberFormat(dateLocale(), { maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(
    Math.round(v * 100) / 100 + 0
  )
const size = (v: number) => new Intl.NumberFormat(dateLocale(), { maximumFractionDigits: 2 }).format(v)

type RateDir = RateCorridor['dir']
const corridorOf = (goal: unknown) => rateCorridor(goal as RateGoal | null | undefined)

const STATUS: Record<string, { text: (dir?: RateDir) => string; color: string } | undefined> = {
  in: { text: () => t('On pace'), color: 'var(--acc-ink)' },
  slow: { text: () => t('Slower than planned'), color: 'var(--gold-ink)' },
  fast: {
    text: (dir?: RateDir) => t(dir === 'gain' ? 'Gaining faster than planned' : 'Losing faster than planned'),
    color: 'var(--gold-ink)'
  },
  off: { text: () => t('Outside your range'), color: 'var(--gold-ink)' }
}

/** What the line says, and the sheet behind it. */
function rateText({ change, weekly }: Rate, unit: WeightUnit): string {
  if (weekly) return t('Trend {0} a week ({1})', signed(weekly.perWeek) + ' ' + unit, signed(weekly.pct) + ' %')
  return typeof change?.beyond === 'boolean'
    ? (changeText('weight', change, unit, true) ?? '')
    : t('Not enough to tell yet. It takes a few more weigh-ins, spread over the next days.')
}

function useRate({ bodyweight, ...S }: State) {
  const unit = weightUnitOf(S)
  const today = useToday()
  return { unit, rate: useMemo(() => weightRate({ bodyweight, unit }, today), [bodyweight, unit, today]) }
}

export default function WeightRate({ S }: { S: State }) {
  const { rate, unit } = useRate(S)
  const corridor = corridorOf(S.rateGoal)
  if (typeof rate.change?.beyond !== 'boolean' && !corridor) return null
  const status = rateStatus(rate, S.rateGoal as RateGoal | undefined)
  const shown = status ? STATUS[status] : undefined
  return (
    <button type="button" className="bw-rate small" onClick={rateGoalSheet} aria-label={t('Weekly rate')}>
      <Icon name="chartLine" style={{ fontSize: 'var(--fs-footnote)' }} />
      <span className="bw-rate-t">{rateText(rate, unit)}</span>
      {shown && <b style={{ color: shown.color }}>{shown.text(corridor?.dir)}</b>}
      <Icon name="chevronRight" className="dim" style={{ fontSize: 'var(--fs-caption2)', marginInlineStart: 'auto' }} />
    </button>
  )
}

function RateGoalSheet({ close }: { close: () => void }) {
  const S: State = useStore(s => s.S)
  const { rate, unit: weightUnit } = useRate(S)
  const had = corridorOf(S.rateGoal)
  const [dir, setDir] = useState<RateDir>(had?.dir || 'lose')
  const [by, setBy] = useState<'%' | 'w'>(had?.by || '%')
  const [lo, setLo] = useState(had ? Math.abs(had.dir === 'gain' ? had.min : had.max) : 0.5)
  const [hi, setHi] = useState(had ? Math.abs(had.dir === 'gain' ? had.max : had.min) : 1)
  const unit = by === 'w' ? S.unit : '%'
  const save = () => {
    const goal = dir === 'hold' ? { dir, by, lo: 0, hi: hi || 0 } : { dir, by, lo: lo || 0, hi: hi || 0 }
    if (!corridorOf(goal)) {
      useUI.getState().toast(t('Enter a range first'))
      return
    }
    useStore.getState().update((s: State) => {
      s.rateGoal = goal
    })
    close()
  }
  return (
    <>
      <h3>{t('Weekly rate')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t(
          'How fast your weight moves: the line through your weigh-ins of the last {0} days, so one salty dinner does not move it. There is a number only when those are enough weigh-ins, and your weight has changed over the last {1} days by more than they scatter anyway. Give it a range and the card tells you whether you are on pace.',
          RATE_DAYS,
          CHANGE_DAYS
        )}
      </div>
      <div className="small" style={{ marginBottom: 12 }}>
        <b>{rateText(rate, weightUnit)}</b>
      </div>
      <Segmented
        value={dir}
        onChange={setDir}
        options={[
          { value: 'lose', label: t('Lose') },
          { value: 'gain', label: t('Gain') },
          { value: 'hold', label: t('Hold') }
        ]}
      />
      <div style={{ height: 10 }} />
      <Segmented
        value={by}
        onChange={setBy}
        options={[
          { value: '%', label: t('% of body weight') },
          { value: 'w', label: S.unit }
        ]}
      />
      <div className="rate-range">
        {dir === 'hold' ? (
          <label className="measure-field">
            <span>{t('Within ±')}</span>
            <span className="measure-input">
              <NumberField value={hi} onChange={setHi} aria-label={t('Within ±')} />
              <i>{unit}</i>
            </span>
          </label>
        ) : (
          <>
            <label className="measure-field">
              <span>{t('From')}</span>
              <span className="measure-input">
                <NumberField value={lo} onChange={setLo} aria-label={t('From')} />
                <i>{unit}</i>
              </span>
            </label>
            <label className="measure-field">
              <span>{t('To')}</span>
              <span className="measure-input">
                <NumberField value={hi} onChange={setHi} aria-label={t('To')} />
                <i>{unit}</i>
              </span>
            </label>
          </>
        )}
      </div>
      <div className="small dim" style={{ marginBottom: 14 }}>
        {dir === 'hold'
          ? t('Hold within ±{0} a week.', size(hi || 0) + ' ' + unit)
          : t(
              dir === 'lose' ? 'Lose {0} to {1} a week.' : 'Gain {0} to {1} a week.',
              size(Math.min(lo || 0, hi || 0)),
              size(Math.max(lo || 0, hi || 0)) + ' ' + unit
            )}{' '}
        {t('A cut is often 0.5 to 1 % a week, a lean bulk 0.25 to 0.5 %.')}
      </div>
      <Button variant="primary" onClick={save}>
        {t('Save')}
      </Button>
      {had && (
        <>
          <div style={{ height: 8 }} />
          <Button
            variant="danger"
            onClick={() => {
              useStore.getState().update((s: State) => {
                s.rateGoal = null
              })
              close()
            }}
          >
            {t('Remove range')}
          </Button>
        </>
      )}
      <div style={{ height: 8 }} />
      <Button variant="ghost" className="dim" onClick={close}>
        {t('Cancel')}
      </Button>
    </>
  )
}

export const rateGoalSheet = () => useUI.getState().openSheet((close: () => void) => <RateGoalSheet close={close} />)
