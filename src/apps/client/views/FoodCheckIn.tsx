// The weekly check-in (nutrition's check-in page): what you
// really burn, worked out on the server from what you ate and how your weight moved (adaptive
// expenditure), why the number is what it is, your lifts next to the diet, the pace and the soft
// landing before the goal weight, and new targets to accept, edit or skip. Nothing changes until
// you say so. The weigh-ins, the workouts and the goal weight are the gym's own records.
import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { patchSettings, useFoodPrefs } from '../store/useFood.ts'
import { t, tn } from '@forklift/core/i18n'
import { exerciseNameText, fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { EXIDX, canonicalExId } from '@forklift/core/exercises'
import { kgToUnit, perWeekText, weightUnitOf, type WeightUnit } from '../lib/food-body.ts'
import { PACES, confidenceLevel, nextCheckIn, paceNow, slowerPace, switchPaceUnit } from '../lib/food-targets.ts'
import { checkInAnswered, foodUser, targetsChanged, useFoodUser } from '../lib/food-queries.ts'
import { queryClient, trpc } from '../lib/query.ts'
import type { ApiError } from '../lib/api.ts'
import { trpcClient } from '../lib/trpc.ts'
import LineChart from '../components/LineChart.tsx'
import { Button, NumberField, Row, Section, Segmented, SelectRow, Switch } from '../components/ui.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import type { CheckInRow, CheckInSettings, CheckInState, LiftTrend, Macros } from '@forklift/contract/food/types'
import { energyIn, foodPrefs, kcalFrom } from '@forklift/core/food-prefs'
import { energyNum, energyText, energyUnitLabel } from '../lib/food-labels.ts'
import { noonOf } from '@forklift/core/time'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)
const MACROS = ['energy', 'protein', 'carbohydrate', 'fat'] as const
const macroName = (k: (typeof MACROS)[number]) =>
  ({ energy: t('Energy'), protein: t('Protein'), carbohydrate: t('Carbs'), fat: t('Fat') })[k]
const kcal = (v: number | null | undefined) => (v == null ? '–' : energyText(v))
const grams = (v: number | null | undefined) => (v == null ? '–' : `${fmtNum(Math.round(v))} g`)

function liftName(l: LiftTrend): string {
  const ex = (EXIDX as Record<string, unknown>)[canonicalExId(l.id)]
  return ex ? exerciseNameText(ex) : (l.name ?? l.id)
}

/** The gym's lifts next to the diet: is strength holding on this cut? Only lifts trained in both windows. */
function Strength({
  training,
  pace,
  unit,
  onSlow,
  paceText
}: {
  training: NonNullable<CheckInState['training']>
  pace: number
  unit: WeightUnit
  onSlow: (p: number) => void
  paceText: (p: number) => string
}) {
  const cutting = pace < 0
  const v = training.verdict
  const line =
    v === 'slipping'
      ? cutting
        ? t('Your lifts are slipping. On a cut a slower pace often keeps them.')
        : t('Your lifts are slipping. Sleep, stress or a hard block can do that too.')
      : v === 'climbing'
        ? t('Your lifts are climbing.')
        : cutting
          ? t('Your lifts are holding on this cut.')
          : t('Your lifts are holding.')
  const slower = slowerPace(v, pace)
  return (
    <Section
      title={t('Strength on this diet')}
      footer={t("Each lift's best estimated one-rep max in the last two weeks against the three weeks before.")}
    >
      {training.trends.map(l => (
        <Row
          key={l.id}
          title={liftName(l)}
          subtitle={t(
            '{0} then, {1} now',
            `${fmtNum(kgToUnit(l.before, unit))} ${unit}`,
            `${fmtNum(kgToUnit(l.now, unit))} ${unit}`
          )}
          value={
            <span className={l.pct <= -1 ? 'food-down' : l.pct >= 1 ? 'food-up' : ''}>
              {(l.pct > 0 ? '+' : l.pct < 0 ? '−' : '±') + fmtNum(Math.abs(l.pct))} %
            </span>
          }
        />
      ))}
      <Row icon={v === 'slipping' ? 'info' : 'dumbbell'} title={line} />
      {slower !== null && (
        <div className="lrow">
          <Button size="sm" onClick={() => onSlow(slower)}>
            {t('Slow down to {0}', paceText(slower))}
          </Button>
        </div>
      )}
    </Section>
  )
}

function EditSheet({
  start,
  onSave,
  close
}: {
  start: Required<Macros>
  onSave: (m: Required<Macros>) => Promise<void>
  close: () => void
}) {
  // energy is typed in kcal or kJ, as the settings say, and saved in kcal
  const unitE = foodPrefs().energyUnit
  const [m, setM] = useState<Record<string, number | null>>({
    ...start,
    energy: Math.round(energyIn(start.energy, unitE))
  })
  const kcalNow = m.energy ? kcalFrom(m.energy, unitE) : 0
  const [busy, setBusy] = useState(false)
  return (
    <div className="food-amount">
      <h2>{t('Edit the new targets')}</h2>
      {MACROS.map(k => (
        <label key={k} className="lrow food-t-row">
          <span className="lrow-m">
            <span className="lrow-t">{macroName(k)}</span>
          </span>
          <NumberField
            className="food-t-in"
            value={m[k] ?? null}
            decimal={false}
            nullable
            onChange={v => setM(x => ({ ...x, [k]: v }))}
            aria-label={macroName(k)}
          />
          <span className="food-t-u">{k === 'energy' ? energyUnitLabel() : 'g'}</span>
        </label>
      ))}
      <div style={{ height: 12 }} />
      <Button
        variant="primary"
        disabled={busy || kcalNow < 800}
        onClick={async () => {
          setBusy(true)
          try {
            await onSave({
              energy: kcalNow,
              protein: m.protein ?? 0,
              carbohydrate: m.carbohydrate ?? 0,
              fat: m.fat ?? 0
            })
            close()
          } catch (e) {
            toast((e as Error).message)
            // nothing left to send again: today has its answer, and the page behind shows it
            if ((e as ApiError).code === 'already_checked_in') close()
          } finally {
            setBusy(false)
          }
        }}
      >
        {t('Save')}
      </Button>
    </div>
  )
}

function GoalSheet({
  value,
  unit,
  onSave,
  close
}: {
  value: number | null
  unit: WeightUnit
  onSave: (v: number | null) => void
  close: () => void
}) {
  const [v, setV] = useState<number | null>(value)
  return (
    <div className="food-amount">
      <h2>{t('Goal weight')}</h2>
      <p className="muted small">{t('The same goal as on your body weight card.')}</p>
      <label className="lrow food-t-row">
        <span className="lrow-m">
          <span className="lrow-t">{t('Goal weight')}</span>
        </span>
        <NumberField
          className="food-t-in"
          value={v}
          nullable
          onChange={setV}
          aria-label={`${t('Goal weight')} (${unit})`}
        />
        <span className="food-t-u">{unit}</span>
      </label>
      <div style={{ height: 12 }} />
      <Button
        variant="primary"
        onClick={() => {
          onSave(v && v > 0 ? v : null)
          close()
        }}
      >
        {t('Save')}
      </Button>
      {value !== null && (
        <Button
          variant="plain"
          onClick={() => {
            onSave(null)
            close()
          }}
        >
          {t('No goal weight')}
        </Button>
      )}
    </div>
  )
}

type CheckIn = CheckInState
type Basis = NonNullable<CheckIn['estimate']['basis']>

function NotReady({ s }: { s: CheckIn }) {
  return (
    <div className="card food-first">
      <b>{t('Not enough data yet')}</b>
      {!!s.missing && s.missing.completeDays + s.missing.weighIns > 0 && (
        <p className="muted small">
          {t(
            'Still needed in the last three weeks: {0} fully logged days and {1} weigh-ins.',
            s.missing?.completeDays ?? 0,
            s.missing?.weighIns ?? 0
          )}
        </p>
      )}
      {s.missing?.days !== undefined && (
        <p className="small">
          {tn(
            'Log everything and weigh in each day, and it is ready in about {0} day.',
            'Log everything and weigh in each day, and it is ready in about {0} days.',
            s.missing.days
          )}
        </p>
      )}
      <p className="muted small">
        {t(
          'The check-in works out what you really burn from what you eat and how your weight moves. Log your days fully and weigh in a few times a week.'
        )}
      </p>
    </div>
  )
}

// What you burn, how sure it is, and how it moved.
function BurnCard({ s, confText }: { s: CheckIn; confText: string }) {
  const prefs = useFoodPrefs()
  return (
    <div className="card">
      <div className="muted small">{t('You burn about')}</div>
      <div className="food-big">
        <b>{energyNum(s.estimate.tdee)}</b>{' '}
        <span className="muted">
          {energyUnitLabel()} {t('a day')}
        </span>
      </div>
      <p className="muted small">
        {t('Confidence: {0}. It started from {1}, the estimate from your answers.', confText, kcal(s.estimate.prior))}
      </p>
      {s.estimate.points.length > 1 && (
        <div className="chart">
          <LineChart
            h={130}
            unit={energyUnitLabel()}
            color="var(--orange)"
            ariaLabel={t('What you burn')}
            points={s.estimate.points.map(p => ({
              t: noonOf(p.date),
              y: Math.round(energyIn(p.tdee, prefs.energyUnit)),
              d: p.date
            }))}
          />
        </div>
      )}
    </div>
  )
}

// Why: what you ate and what your weight did.
function WhySection({ s, b, unit }: { s: CheckIn; b: Basis; unit: WeightUnit }) {
  const nav = useNavigate()
  return (
    <Section
      title={t('Why')}
      footer={t('What you ate, minus what your weight says was stored or lost (7700 kcal per kg), is what you burned.')}
    >
      <Row
        title={t('You ate')}
        subtitle={t('{0} of {1} days fully logged', b.completeDays, b.days)}
        value={kcal(b.meanIntake)}
      />
      <Row
        title={t('Trend weight')}
        subtitle={t('{0} weigh-ins', b.weighIns)}
        value={
          b.trendChangeKg === null
            ? '–'
            : `${b.trendChangeKg > 0 ? '+' : ''}${fmtNum(kgToUnit(b.trendChangeKg, unit))} ${unit}`
        }
      />
      {b.observed !== undefined && Math.abs(b.observed - s.estimate.tdee) > 0.05 * s.estimate.tdee && (
        <Row
          title={t('These weeks alone say')}
          subtitle={t('The estimate moves there step by step from {0}.', kcal(s.estimate.prior))}
          value={kcal(b.observed)}
        />
      )}
      {s.training && s.training.sessions > 0 && (
        <Row
          title={t('Training')}
          subtitle={t(
            '{0} sessions, roughly {1}, already inside what you burn',
            s.training.sessions,
            kcal(s.training.kcal)
          )}
        />
      )}
      <Row title={t('You burn')} value={<b>{kcal(s.estimate.tdee)}</b>} />
      <Row
        icon="scale"
        title={t('Food and weight')}
        subtitle={t('Week by week, and whether they match')}
        accessory="chevron"
        onClick={() => void nav('/stats/food-weight?from=checkin')}
      />
    </Section>
  )
}

interface GoalProps {
  s: CheckIn
  pace: number
  pctMode: boolean
  bodyKg: number | null
  paceText: (p: number) => string
  setPace: (v: number) => void
  patch: (next: CheckInSettings) => Promise<void>
  taper: boolean
  unit: WeightUnit
  openGoal: () => void
}
function GoalSection({ s, pace, pctMode, bodyKg, paceText, setPace, patch, taper, unit, openGoal }: GoalProps) {
  return (
    <Section
      title={t('Your goal')}
      footer={s.pace.reached ? t('You reached your goal weight: the check-in now aims to hold it.') : undefined}
    >
      <SelectRow
        icon="target"
        title={t('Pace')}
        value={pace}
        options={PACES.map(p => ({
          value: p,
          label: paceText(p),
          subtitle:
            pctMode && p !== 0 && bodyKg
              ? t('About {0} a week now', perWeekText(Math.abs(p * bodyKg) / 100, unit))
              : undefined
        }))}
        onChange={setPace}
      />
      <Row
        title={t('Pace in')}
        subtitle={
          pctMode
            ? t('A share of your weight slows down as the weight comes off.')
            : t('A fixed amount a week, or a share of your body weight.')
        }
      >
        <Segmented
          value={pctMode ? 'pct' : 'kg'}
          onChange={v => s && void patch(switchPaceUnit(v, s.pace.kgPerWeek, bodyKg))}
          options={[
            { value: 'kg' as const, label: unit },
            { value: 'pct' as const, label: '%' }
          ]}
        />
      </Row>
      <Row
        icon="scale"
        title={t('Goal weight')}
        value={s.goalKg != null ? `${fmtNum(kgToUnit(s.goalKg, unit))} ${unit}` : t('None')}
        accessory="chevron"
        onClick={openGoal}
      />
      {s.goalKg != null && pace !== 0 && (
        <Row
          title={t('Soft landing')}
          subtitle={
            s.pace.taper !== undefined
              ? t('Easing off near your goal: {0} a week now.', perWeekText(Math.abs(s.pace.kgPerWeek), unit))
              : t('The pace eases off over the last weeks before your goal.')
          }
        >
          <Switch checked={taper} onChange={v => void patch({ taper: v })} />
        </Row>
      )}
      <Row
        title={t('Pause the check-in')}
        subtitle={t('For a holiday or a sick week: no new targets until you switch it back.')}
      >
        <Switch checked={s.paused} onChange={v => void patch({ paused: v })} />
      </Row>
    </Section>
  )
}

const statusText = (c: CheckInRow) =>
  c.status === 'skipped' ? t('Skipped') : c.status === 'edited' ? t('Edited') : t('Accepted')
// The server takes targets once a day (decideCheckIn in packages/food/modules/checkin/service.ts). A
// day that was skipped can still take them.
const answerToday = (s: CheckIn) => (s.last?.date === s.today && s.last.status !== 'skipped' ? s.last : null)

// The targets the check-in proposes, against the ones you have now. Answered today, they are only a
// look ahead: changing the targets again is for the Targets screen.
function ProposalCard({
  s,
  proposal,
  busy,
  decide,
  openEdit
}: {
  s: CheckIn
  proposal: NonNullable<CheckIn['proposal']>
  busy: boolean
  decide: (action: 'accept' | 'skip') => Promise<void>
  openEdit: () => void
}) {
  const answer = answerToday(s)
  return (
    <div className="card">
      <b>{s.due ? t('New targets for this week') : t('A preview of next week')}</b>
      <p className="muted small">
        {proposal.steady
          ? t('Your targets fit what you burn: nothing to change.')
          : t(
              'The maths asks for {0}; the targets move halfway there each week, so big changes come over two or three check-ins.',
              kcal(proposal.raw)
            )}
      </p>
      <table className="food-ci">
        <thead>
          <tr>
            <th />
            <th>{t('Now')}</th>
            <th>{t('New')}</th>
          </tr>
        </thead>
        <tbody>
          {MACROS.map(k => (
            <tr key={k}>
              <th scope="row">{macroName(k)}</th>
              <td className="muted">{k === 'energy' ? kcal(s.current.energy) : grams(s.current[k])}</td>
              <td>
                <b>{k === 'energy' ? kcal(proposal.energy) : grams(s.proposal![k])}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {answer && <p className="small">{t("Today's check-in: {0}.", statusText(answer))}</p>}
      {!s.due && s.last && (
        <p className="muted small">{t('The next check-in is due on {0}.', fmtDate(nextCheckIn(s.last.date), true))}</p>
      )}
      {!answer && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="primary" disabled={busy} onClick={() => void decide('accept')}>
            {proposal.steady ? t('Keep my targets') : t('Use the new targets')}
          </Button>
          <div className="food-ci-btns">
            <Button disabled={busy} onClick={openEdit}>
              {t('Edit')}
            </Button>
            <Button variant="plain" disabled={busy} onClick={() => void decide('skip')}>
              {t('Skip this week')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

function History({ s }: { s: CheckIn }) {
  return (
    <Section title={t('Earlier check-ins')}>
      {s.history.map(h => (
        <Row
          key={h.id}
          title={fmtDate(h.date, true, true)}
          subtitle={`${statusText(h)} · ${t('burned {0}', kcal(h.tdee))}`}
          value={h.applied?.energy ? kcal(h.applied.energy) : '–'}
        />
      ))}
    </Section>
  )
}

const paceTextOf = (p: number, pctMode: boolean, unit: WeightUnit) =>
  p === 0
    ? t('Hold my weight')
    : pctMode
      ? t(p < 0 ? 'Lose {0} % a week' : 'Gain {0} % a week', Math.abs(p))
      : t(p < 0 ? 'Lose {0} a week' : 'Gain {0} a week', perWeekText(Math.abs(p), unit))
// The pace is kept in the unit it is shown in, and the other one cleared.
const paceSetting = (pctMode: boolean, v: number): CheckInSettings =>
  pctMode ? { pctPerWeek: v, kgPerWeek: undefined } : { kgPerWeek: v, pctPerWeek: undefined }
function confTextOf(s: CheckIn | undefined) {
  const conf = s ? confidenceLevel(s.estimate.confidence) : 'low'
  return conf === 'high' ? t('high') : conf === 'mid' ? t('medium') : t('low')
}
const backTo = (fromTargets: boolean) =>
  fromTargets ? { back: '/food/targets', from: t('Targets') } : { back: '/food', from: t('Food') }

function openGoalSheet(s: CheckIn | undefined, unit: WeightUnit, setGoal: (v: number | null) => Promise<void>) {
  return useUI
    .getState()
    .openSheet((close: () => void) => (
      <GoalSheet
        value={s?.goalKg != null ? kgToUnit(s.goalKg, unit) : null}
        unit={unit}
        onSave={v => void setGoal(v)}
        close={close}
      />
    ))
}

// `save` throws when it fails: the sheet says so and stays, with what was typed.
function openEditSheet(s: CheckIn | undefined, save: (m: Required<Macros>) => Promise<void>) {
  return (
    s?.proposal &&
    useUI.getState().openSheet((close: () => void) => (
      <EditSheet
        start={{
          energy: s.proposal!.energy,
          protein: s.proposal!.protein,
          carbohydrate: s.proposal!.carbohydrate,
          fat: s.proposal!.fat
        }}
        onSave={save}
        close={close}
      />
    ))
  )
}

// The check-in once it has enough to go on: what you burn and why, your goal, and new targets.
function Ready({
  s,
  confText,
  unit,
  goal,
  busy,
  decide,
  openEdit
}: {
  s: CheckIn
  confText: string
  unit: WeightUnit
  goal: Omit<GoalProps, 's' | 'unit'>
  busy: boolean
  decide: (action: 'accept' | 'skip') => Promise<void>
  openEdit: () => void
}) {
  const b = s.estimate.basis
  return (
    <>
      <BurnCard s={s} confText={confText} />

      {b && <WhySection s={s} b={b} unit={unit} />}

      {s.training && s.training.trends.length > 0 && (
        <Strength training={s.training} pace={goal.pace} unit={unit} onSlow={goal.setPace} paceText={goal.paceText} />
      )}

      <GoalSection s={s} unit={unit} {...goal} />

      {s.proposal && <ProposalCard s={s} proposal={s.proposal} busy={busy} decide={decide} openEdit={openEdit} />}
    </>
  )
}

export default function FoodCheckIn() {
  const nav = useNavigate()
  const fromTargets = useSearchParams()[0].get('from') === 'targets'
  const S = useStore(s => s.S)
  const unit = weightUnitOf(S)
  const today = todayISO()
  const { data: s, error, refetch } = useQuery(trpc.food.checkIn.get.queryOptions({ date: today }))
  const [busy, setBusy] = useState(false)

  const set: CheckInSettings = useFoodUser()?.settings.checkIn ?? {}
  // What is sent takes the place of all of them, so each change goes on from the answer to the one
  // before, and from the server's when they were not read yet.
  const patching = useRef(Promise.resolve())
  const patch = (next: CheckInSettings) => {
    const before = patching.current
    const run = async () => {
      await before
      try {
        await patchSettings({ checkIn: { ...(await foodUser()).settings.checkIn, ...next } })
      } catch (e) {
        toast((e as Error).message)
      }
    }
    patching.current = run()
    return patching.current
  }
  const send = async (action: 'accept' | 'edit' | 'skip', targets?: Required<Macros>) => {
    try {
      // the server lets a skip take the place of any answer, so one given on another device is looked for first
      if (action === 'skip') {
        const now = trpc.food.checkIn.get.queryOptions({ date: today }, { staleTime: 0, retry: false })
        if (answerToday(await queryClient.query(now))) throw new Error(t('You already checked in today.'))
      }
      const { checkIn } = await trpcClient.food.checkIn.decide.mutate({
        date: today,
        action,
        ...(targets ? { targets } : {})
      })
      checkInAnswered(today, checkIn)
    } catch (e) {
      // answered on another device, or taken though its answer got lost: the server says which
      void targetsChanged()
      throw e
    }
    toast(action === 'skip' ? t('Skipped. Your targets stay as they are.') : t('New targets saved.'))
    await targetsChanged()
  }
  const decide = async (action: 'accept' | 'skip') => {
    setBusy(true)
    try {
      await send(action)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const setGoal = async (v: number | null) => {
    useStore.getState().update((st: Record<string, unknown>) => {
      st.targetW = v
    })
    // the server reads the goal from the records: they go first
    try {
      await useStore.getState().syncNow()
    } catch {
      /* the check-in shows what the server has */
    }
    await refetch()
  }

  const pctMode = set.pctPerWeek !== undefined
  const bodyKg = s?.trendKg ?? null
  const paceText = (p: number) => paceTextOf(p, pctMode, unit)
  const pace = s ? paceNow(s.pace, set) : 0
  const setPace = (v: number) => void patch(paceSetting(pctMode, v))
  const confText = confTextOf(s)
  const openGoal = () => openGoalSheet(s, unit, setGoal)
  const openEdit = () => openEditSheet(s, m => send('edit', m))
  return (
    <div className="narrow food">
      <PageHeader {...backTo(fromTargets)} title={t('Weekly check-in')} />
      {error && !s && <LoadError error={error} retry={() => void refetch()} />}
      {!s && !error && <div className="muted food-loading">{t('Loading…')}</div>}

      {s && !s.ready && <NotReady s={s} />}

      {s && s.ready && (
        <Ready
          s={s}
          confText={confText}
          unit={unit}
          goal={{ pace, pctMode, bodyKg, paceText, setPace, patch, taper: set.taper !== false, openGoal }}
          busy={busy}
          decide={decide}
          openEdit={openEdit}
        />
      )}

      {s && s.history.length > 0 && <History s={s} />}
      {s && (
        <Section>
          <Row
            icon="calculator"
            title={t('How your numbers are calculated')}
            accessory="chevron"
            onClick={() => nav('/food/how?from=checkin')}
          />
        </Section>
      )}
    </div>
  )
}
