// The Food tab's Targets (nutrition's Settings, Targets): the week so far, energy and the macros with presets or your own split, protein and fat per kg of body weight (the weekly
// check-in keeps them in step with the weight), from which day they hold, and training days: more
// food when you train, read from the gym's workouts and plan, fixed weekdays, or your own week.
// Saved on nutrition's server; the body weight is the gym's own. The check-in, and vitamins and
// minerals, open from here.
import { Fragment, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { patchSettings, saveTargets, useFoodPrefs } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { DAYN, DAYS, fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { latestWeightKg, kgToUnit, weightUnitOf } from '../lib/food-body.ts'
import {
  DEFAULT_DAY_TARGETS,
  MACRO_PRESETS,
  balanceWeek,
  gramsPerKg,
  macroFit,
  perKgFrom,
  restDayLess,
  shareOf,
  splitGrams,
  weekBalance,
  type PerKg
} from '../lib/food-targets.ts'
import { targetsQuery, userQuery, useFoodUser } from '../lib/food-queries.ts'
import { Button, NumberField, Row, Section, Segmented, Stepper, Switch } from '../components/ui.tsx'
import { WeekSoFar } from '../components/FoodPlan.tsx'
import FoodTop from '../components/FoodTop.tsx'
import { LoadError } from '../components/PageHeader.tsx'
import type { DayTargets, DayTargetsConf } from '@forklift/contract/food/types'
import type { State } from '@forklift/core/model'
import { energyIn, energyStep, kcalFrom, kcalTyped, mlFrom, volumeIn } from '@forklift/core/food-prefs'
import { energyText, energyUnitLabel, volumeUnitLabel } from '../lib/food-labels.ts'
import { runningLoopIds } from '@forklift/core/queue'
import { addDays } from '@forklift/core/time'
import { weekTargetOf } from '@forklift/core/week-left'
import { leave, useUnsaved } from '../lib/unsaved.ts'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

type Field = keyof DayTargets
const FIELDS: [Field, string][] = [
  ['energy', 'kcal'],
  ['protein', 'g'],
  ['carbohydrate', 'g'],
  ['fat', 'g'],
  ['fibre', 'g'],
  ['sugars', 'g'],
  ['sodium', 'mg'],
  ['water', 'ml']
]
const label = (f: Field): string =>
  ({
    energy: t('Energy'),
    protein: t('Protein'),
    carbohydrate: t('Carbs'),
    fat: t('Fat'),
    fibre: t('Fibre'),
    sugars: t('Sugars'),
    sodium: t('Sodium'),
    water: t('Water')
  })[f]
const PRESET_NAME: Record<string, () => string> = {
  balanced: () => t('Balanced'),
  highProtein: () => t('High protein'),
  lowCarb: () => t('Low carb'),
  keto: () => t('Keto')
}
/** The week from Monday, as the chips show it (0 = Sunday). */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

type Vals = Record<Field, number | null>
const valsOf = (t0: DayTargets | null): Vals => Object.fromEntries(FIELDS.map(([k]) => [k, t0?.[k] ?? null])) as Vals

type Prefs = ReturnType<typeof useFoodPrefs>
type Own = { p: number | null; c: number | null; f: number | null } | null
// energy and water are kept in kcal and ml, and typed in the units the settings say
const shownIn = (prefs: Prefs, k: Field, v: number | null): number | null =>
  v == null
    ? null
    : k === 'energy'
      ? Math.round(energyIn(v, prefs.energyUnit))
      : k === 'water'
        ? volumeIn(v, prefs.unitSystem)
        : v
const storedIn = (prefs: Prefs, k: Field, v: number | null): number | null =>
  v == null ? null : k === 'energy' ? kcalTyped(v, prefs.energyUnit) : k === 'water' ? mlFrom(v, prefs.unitSystem) : v
const unitIn = (prefs: Prefs, k: Field, u: string): string =>
  k === 'energy' ? energyUnitLabel(prefs) : k === 'water' ? volumeUnitLabel(prefs) : u
const savedPkOf = (user: ReturnType<typeof useFoodUser>): PerKg | null =>
  user?.settings.macroPerKg
    ? { protein: user.settings.macroPerKg.protein ?? null, fat: user.settings.macroPerKg.fat ?? null }
    : null
/** As it is saved: an emptied one is left out, and with both empty nothing follows the weight. */
const macroPerKgOf = (pk: PerKg | null) =>
  pk && (pk.protein !== null || pk.fat !== null)
    ? { ...(pk.protein === null ? {} : { protein: pk.protein }), ...(pk.fat === null ? {} : { fat: pk.fat }) }
    : null
const formFooter = (pk: PerKg | null, proteinPerKg: number | null) =>
  pk && (pk.protein !== null || pk.fat !== null)
    ? pk.protein === null || pk.fat === null
      ? t(
          '{0} follows your weight: the weekly check-in works out the grams again.',
          pk.protein === null ? t('Fat') : t('Protein')
        )
      : t('Protein and fat follow your weight: the weekly check-in works out the grams again.')
    : proteinPerKg
      ? t('That is {0} g of protein per kg of body weight.', fmtNum(Math.round(proteinPerKg * 10) / 10))
      : undefined
function fitText(fit: NonNullable<ReturnType<typeof macroFit>>) {
  if (fit.fits) return t('Protein, carbs and fat add up to {0}.', energyText(fit.sum))
  return fit.off > 0
    ? t('Protein, carbs and fat add up to {0} more than the energy.', energyText(Math.abs(fit.off)))
    : t('Protein, carbs and fat add up to {0} less than the energy.', energyText(Math.abs(fit.off)))
}
// A macro's share of the energy.
const shareText = (k: Field, kcal: number | null, v: number | null) =>
  k === 'protein' || k === 'carbohydrate' ? pct(shareOf(kcal, v, 4)) : k === 'fat' ? pct(shareOf(kcal, v, 9)) : ''

function PerKgRow({
  weightKg,
  unit,
  on,
  toggle
}: {
  weightKg: number | null
  unit: 'kg' | 'lb'
  on: boolean
  toggle: (on: boolean) => void
}) {
  return (
    <Row
      title={t('Protein and fat per kg')}
      subtitle={
        weightKg
          ? t('From your latest weigh-in, {0}', `${fmtNum(kgToUnit(weightKg, unit))} ${unit}`)
          : t('Log a weigh-in first.')
      }
    >
      <Switch checked={on} onChange={toggle} disabled={!weightKg && !on} />
    </Row>
  )
}

// The energy split into protein, carbs and fat by a preset, or by shares of your own.
function SplitPresets({
  own,
  setOwn,
  split
}: {
  own: Own
  setOwn: Dispatch<SetStateAction<Own>>
  split: (p: number, c: number, f: number) => void
}) {
  const ownSum = own ? (own.p ?? 0) + (own.c ?? 0) + (own.f ?? 0) : 0
  return (
    <div className="lrow food-presets">
      <span className="lrow-s">{t('Split the energy')}</span>
      <div className="chips">
        {MACRO_PRESETS.map(p => (
          <button key={p.id} type="button" className="chip" onClick={() => split(p.p, p.c, p.f)}>
            {PRESET_NAME[p.id]!()}{' '}
            <span className="muted">
              {p.p}/{p.c}/{p.f}
            </span>
          </button>
        ))}
        <button
          type="button"
          className={'chip' + (own ? ' on' : '')}
          aria-expanded={!!own}
          onClick={() => setOwn(own ? null : { p: 30, c: 40, f: 30 })}
        >
          {t('Your own')}
        </button>
      </div>
      {own && (
        <div className="food-own">
          {(['p', 'c', 'f'] as const).map(x => (
            <label key={x} className="food-own-f">
              <NumberField
                className="food-t-in"
                value={own[x]}
                decimal={false}
                nullable
                onChange={v => setOwn(o => (o ? { ...o, [x]: v } : o))}
              />
              <span className="muted">% {x === 'p' ? t('Protein') : x === 'c' ? t('Carbs') : t('Fat')}</span>
            </label>
          ))}
          <Button
            size="sm"
            variant="tinted"
            disabled={ownSum !== 100}
            onClick={() => own && split(own.p ?? 0, own.c ?? 0, own.f ?? 0)}
          >
            {ownSum === 100 ? t('Apply') : t('Adds up to {0} %', ownSum)}
          </Button>
        </div>
      )}
    </div>
  )
}

// One target's row: grams per kg while protein and fat follow the weight, else the amount.
function FieldRow({
  k,
  u,
  pk,
  vals,
  kcal,
  setPkField,
  setField
}: {
  k: Field
  u: string
  pk: PerKg | null
  vals: Vals
  kcal: number | null
  setPkField: (k: 'protein' | 'fat', v: number | null) => void
  setField: (k: Field, v: number | null) => void
}) {
  const prefs = useFoodPrefs()
  return (
    <label className="lrow food-t-row">
      <span className="lrow-m">
        <span className="lrow-t">{label(k)}</span>
      </span>
      {pk && (k === 'protein' || k === 'fat') ? (
        <>
          <NumberField
            className="food-t-in"
            value={pk[k]}
            nullable
            onChange={v => setPkField(k, v)}
            placeholder="–"
            aria-label={`${label(k)} (g/kg)`}
          />
          <span className="food-t-u">g/kg</span>
          <span className="food-t-pct">{vals[k] !== null ? `${fmtNum(vals[k]!)} g` : ''}</span>
        </>
      ) : (
        <>
          <NumberField
            className="food-t-in"
            value={shownIn(prefs, k, vals[k])}
            nullable
            decimal={false}
            onChange={v => setField(k, storedIn(prefs, k, v))}
            placeholder="–"
            aria-label={`${label(k)} (${unitIn(prefs, k, u)})`}
          />
          <span className="food-t-u">{unitIn(prefs, k, u)}</span>
          <span className="food-t-pct">{shareText(k, kcal, vals[k])}</span>
        </>
      )}
    </label>
  )
}

function TargetsForm({
  base,
  weightKg,
  unit
}: {
  base: DayTargets | null
  weightKg: number | null
  unit: 'kg' | 'lb'
}) {
  const user = useFoodUser()
  const savedPk = savedPkOf(user)
  const initial = valsOf(base)
  const today = todayISO()
  // What is saved until something is typed: an answer that comes in later never undoes typing.
  const [typed, setTyped] = useState<Vals | null>(null)
  const vals = typed ?? initial
  const setVals = (change: (v: Vals) => Vals) => setTyped(v => change(v ?? initial))
  const [pkSet, setPk] = useState<PerKg | null | undefined>(undefined)
  const pk = pkSet === undefined ? savedPk : pkSet
  const [own, setOwn] = useState<{ p: number | null; c: number | null; f: number | null } | null>(null)
  // today until another day is picked, so a screen left open past midnight does not start yesterday
  const [fromSet, setFrom] = useState<string | null>(null)
  const from = fromSet ?? today
  const [busy, setBusy] = useState(false)
  const kcal = vals.energy
  const dirty =
    JSON.stringify(vals) !== JSON.stringify(initial) || from !== today || JSON.stringify(pk) !== JSON.stringify(savedPk)
  // targets for a later day stay as typed once they are saved: they are not lost by leaving
  const now = JSON.stringify([vals, from, pk])
  const [kept, setKept] = useState('')
  useUnsaved(dirty && now !== kept)
  const fit = macroFit(kcal, vals.protein, vals.carbohydrate, vals.fat)
  const proteinPerKg = weightKg && vals.protein ? vals.protein / weightKg : null

  const split = (p: number, c: number, f: number) => {
    if (kcal) setVals(v => ({ ...v, ...splitGrams(kcal, p, c, f) }))
  }
  const togglePk = (on: boolean) => {
    if (!on) {
      setPk(null)
      return
    }
    if (!weightKg) return
    const next = perKgFrom({ protein: vals.protein, fat: vals.fat }, weightKg)
    setPk(next)
    setVals(v => ({ ...v, ...gramsPerKg(next, weightKg, kcal, v) }))
  }
  const setPkField = (k: 'protein' | 'fat', v: number | null) => {
    if (!pk) return
    if (v === null) {
      // it no longer follows the weight; its grams stay, as they do when the switch is turned off
      setPk({ ...pk, [k]: null })
      return
    }
    const next = { ...pk, [k]: Math.min(k === 'protein' ? 4 : 2.5, v) }
    setPk(next)
    if (weightKg && v >= (k === 'protein' ? 0.5 : 0.3)) setVals(s => ({ ...s, ...gramsPerKg(next, weightKg, kcal, s) }))
  }
  const setField = (k: Field, v: number | null) =>
    setVals(s => {
      const out = { ...s, [k]: v }
      // with per-kg macros a new energy target moves the carbs; protein and fat stay
      if (pk && weightKg && k === 'energy' && v) Object.assign(out, gramsPerKg(pk, weightKg, v, s))
      return out
    })

  async function save() {
    const targets: DayTargets = {}
    for (const [k] of FIELDS) {
      const v = vals[k]
      if (v !== null) targets[k] = k === 'energy' ? Math.round(v) : v
    }
    setBusy(true)
    try {
      const pkChanged = JSON.stringify(pk) !== JSON.stringify(savedPk)
      await saveTargets(from, targets, pkChanged ? { macroPerKg: macroPerKgOf(pk) } : undefined)
      setKept(now)
      // what holds today is on screen again; targets for a later day stay as typed
      if (from <= today) {
        setTyped(null)
        setPk(undefined)
        setFrom(null)
      }
      toast(t('Saved'))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Section footer={formFooter(pk, proteinPerKg)}>
        {FIELDS.map(([k, u]) => (
          <Fragment key={k}>
            {k === 'protein' && <PerKgRow weightKg={weightKg} unit={unit} on={!!pk} toggle={togglePk} />}
            {k === 'protein' && !!kcal && !pk && <SplitPresets own={own} setOwn={setOwn} split={split} />}
            <FieldRow k={k} u={u} pk={pk} vals={vals} kcal={kcal} setPkField={setPkField} setField={setField} />
          </Fragment>
        ))}
      </Section>
      {fit && <p className={'sect-f food-fit' + (fit.fits ? '' : ' off')}>{fitText(fit)}</p>}
      <Section
        footer={
          from < today
            ? t('Days from then on use these targets, the days before keep theirs.')
            : t('Earlier days keep the targets they had.')
        }
      >
        <label className="lrow food-t-row">
          <span className="lrow-m">
            <span className="lrow-t">{t('From')}</span>
          </span>
          <input
            type="date"
            className="food-date"
            value={from}
            max={addDays(today, 365)}
            aria-label={t('From')}
            onChange={e => e.target.value && setFrom(e.target.value)}
          />
        </label>
      </Section>
      <Button variant="primary" className="food-save" disabled={busy || !dirty} onClick={save}>
        {t('Save')}
      </Button>
    </>
  )
}

const DEFAULT_TRAINING_DAYS = 3

const pct = (v: number | null) => (v === null ? '' : `${v} %`)

// How many training days a week, as the server has it (packages/food/lib/dayTargets.ts). A loop has no weekdays, so it
// goes by the workouts a week that are set, else the food setup's answer, else three. Without a loop the weekly plan says it.
function perWeekOf(
  S: State,
  c: DayTargetsConf,
  source: DayTargetsConf['source'],
  user: ReturnType<typeof useFoodUser>
) {
  if (source === 'gym' && runningLoopIds(S).size)
    return weekTargetOf(S) ?? user?.settings.profile?.trainingDays ?? DEFAULT_TRAINING_DAYS
  const planned = Object.values(S.week ?? {}).filter(v =>
    Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v !== 'rest'
  ).length
  return source === 'weekdays'
    ? c.weekdays.length
    : planned || user?.settings.profile?.trainingDays || DEFAULT_TRAINING_DAYS
}
function dayTargetsFooter(
  base: DayTargets | null,
  c: DayTargetsConf,
  source: DayTargetsConf['source'],
  off: number,
  perWeek: number
) {
  const custom = source === 'custom'
  return !base?.energy
    ? t('Set an energy target first.')
    : !c.enabled
      ? t('Off: every day has the same targets.')
      : custom
        ? off === 0
          ? t('Your week adds up to seven normal days.')
          : t(
              off > 0
                ? 'Your week has {0} more than seven normal days.'
                : 'Your week has {0} less than seven normal days.',
              energyText(Math.abs(off))
            )
        : perWeek <= 0 || perWeek >= 7
          ? t('With {0} training days a week, every day has the same targets.', perWeek)
          : t(
              '{0} more on a training day, {1} less on a rest day ({2} training days a week), so the week stays the same.',
              energyText(c.extraKcal),
              energyText(restDayLess(c.extraKcal, perWeek)),
              perWeek
            )
}

/** kcal in the unit shown, on a stepper. A number is saved as typed once it is within the limits, and else when the field is left. */
function EnergyStepper({
  kcal,
  min,
  max,
  ariaLabel,
  onChange
}: {
  kcal: number
  min: number
  max: number
  ariaLabel: string
  onChange: (kcal: number) => void
}) {
  const eu = useFoodPrefs().energyUnit
  // what is in the field while someone types in it: "3", on the way to 350, is not a value to save
  const [typed, setTyped] = useState<number | null>(null)
  // left empty, a field that cannot be 0 keeps what it had, and is not raised to the least there is
  const emptied = useRef(false)
  const inUnit = (v: number) => Math.round(energyIn(v, eu))
  const [lo, hi] = [inUnit(min), inUnit(max)]
  return (
    <div
      style={{ display: 'contents' }}
      onFocus={e => e.target instanceof HTMLInputElement && setTyped(inUnit(kcal))}
      onBlurCapture={() => {
        emptied.current = typed === 0 && min > 0
      }}
      onBlur={() => {
        emptied.current = false
        setTyped(null)
      }}
    >
      <Stepper
        value={typed ?? inUnit(kcal)}
        step={energyStep(eu)}
        min={lo}
        max={hi}
        decimal={false}
        unit={energyUnitLabel()}
        ariaLabel={ariaLabel}
        onChange={v => {
          if (emptied.current) return
          if (typed !== null) setTyped(v)
          // whole kcal within nutrition's limits, which the rounding to kJ and back can miss by one
          if (v >= lo && v <= hi) onChange(Math.min(max, Math.max(min, kcalFrom(v, eu))))
        }}
      />
    </div>
  )
}

/** Training days get more (mostly carbs), rest days a little less; the week stays the same. */
function DayTargetsSection({ base }: { base: DayTargets | null }) {
  const user = useFoodUser()
  const S = useStore(s => s.S)
  // What was changed and is still on its way: the next change goes on from there, not from the last
  // answer, which does not have it yet. They are sent one at a time, so the newest is saved last,
  // and one that a newer change took over meanwhile is not sent: the newer has it too.
  const [sending, setSending] = useState<DayTargetsConf | null>(null)
  const last = useRef<{ conf: DayTargetsConf | null; done: Promise<void> }>({ conf: null, done: Promise.resolve() })
  const c: DayTargetsConf = sending ?? { ...DEFAULT_DAY_TARGETS, ...user?.settings.dayTargets }
  // the link between the two apps is gone: its days now come from the gym's own records
  const source = c.source === 'opengym' ? 'gym' : c.source
  const set = (next: Partial<DayTargetsConf>) => {
    const conf = { ...c, source, ...next }
    setSending(conf)
    const send = async () => {
      if (last.current.conf !== conf) return
      try {
        await patchSettings({ dayTargets: conf })
      } catch (e) {
        toast((e as Error).message)
      }
      if (last.current.conf === conf) setSending(null)
    }
    last.current = { conf, done: last.current.done.then(send) }
  }
  const custom = source === 'custom'
  const perDay = Array.from({ length: 7 }, (_, i) => c.perDay?.[i] ?? 0)
  const off = weekBalance(perDay)
  const footer = dayTargetsFooter(base, c, source, off, perWeekOf(S, c, source, user))
  return (
    <Section title={t('Training days')} footer={footer}>
      <Row
        icon="dumbbell"
        title={t('More on training days')}
        subtitle={t('Mostly carbs, and a little less on rest days.')}
      >
        <Switch checked={c.enabled} onChange={v => set({ enabled: v })} disabled={!base?.energy} />
      </Row>
      {c.enabled && (
        <>
          <div className="lrow food-seg">
            <Segmented
              value={source}
              onChange={v => set({ source: v })}
              options={
                [
                  { value: 'gym' as const, label: t('Your workouts') },
                  { value: 'weekdays' as const, label: t('Weekdays') },
                  { value: 'custom' as const, label: t('Your own week') }
                ] as { value: DayTargetsConf['source']; label: string }[]
              }
            />
          </div>
          {source === 'gym' && (
            <div className="lrow">
              <span className="lrow-s">
                {runningLoopIds(S).size
                  ? t(
                      'A loop has no fixed days. A day you planned counts as a training day, any other day once a workout is done on it.'
                    )
                  : t('A day with a workout done or planned counts as a training day.')}
              </span>
            </div>
          )}
          {source === 'weekdays' && (
            <div className="lrow food-presets">
              <div className="chips">
                {WEEK.map(d => (
                  <button
                    key={d}
                    type="button"
                    className={'chip' + (c.weekdays.includes(d) ? ' on' : '')}
                    aria-pressed={c.weekdays.includes(d)}
                    aria-label={t(DAYN[d] ?? '')}
                    onClick={() =>
                      set({
                        weekdays: c.weekdays.includes(d) ? c.weekdays.filter(x => x !== d) : [...c.weekdays, d]
                      })
                    }
                  >
                    {t(DAYS[d] ?? '')}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!custom && (
            <Row title={t('Extra on a training day')}>
              <EnergyStepper
                kcal={c.extraKcal}
                min={50}
                max={1000}
                ariaLabel={t('Extra on a training day')}
                onChange={v => set({ extraKcal: v })}
              />
            </Row>
          )}
          {custom &&
            WEEK.map(d => (
              <Row key={d} title={t(DAYN[d] ?? '')} subtitle={energyText((base?.energy ?? 0) + perDay[d]!)}>
                <EnergyStepper
                  kcal={perDay[d]!}
                  min={-1500}
                  max={1500}
                  ariaLabel={t(DAYN[d] ?? '')}
                  onChange={v => set({ perDay: perDay.map((x, i) => (i === d ? v : x)) })}
                />
              </Row>
            ))}
          {custom && off !== 0 && (
            <div className="lrow">
              <Button size="sm" onClick={() => set({ perDay: balanceWeek(perDay) })}>
                {t('Even out the other days')}
              </Button>
            </div>
          )}
        </>
      )}
    </Section>
  )
}

export default function FoodTargets() {
  const nav = useNavigate()
  const go = (to: string) => leave(() => void nav(to))
  const S = useStore(s => s.S)
  const today = todayISO()
  const targetsQ = useQuery(targetsQuery(today))
  const userQ = useQuery(userQuery())
  // At midnight the last answer stays until the new day's is read, however long that takes, so the
  // form is not taken away with what was typed in it.
  const [last, setLast] = useState(targetsQ.data)
  if (targetsQ.data && targetsQ.data !== last) setLast(targetsQ.data)
  const info = targetsQ.data ?? last
  const error = (!info && targetsQ.error) || (!userQ.data && userQ.error)
  const weightKg = latestWeightKg(S)
  const unit = weightUnitOf(S)

  return (
    <div className="narrow food">
      <FoodTop tab="targets" sub={<div className="sub">{t('What you aim for each day')}</div>} />
      <WeekSoFar today={today} />
      {error && (
        <LoadError
          error={error}
          retry={() => {
            void targetsQ.refetch()
            void userQ.refetch()
          }}
        />
      )}
      {!info && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {info && userQ.data && (
        <>
          {!info.base && (
            <div className="card food-first">
              <b>{t('No targets yet')}</b>
              <p className="muted small">
                {t('Answer a few questions and get targets to start from. You can change every number.')}
              </p>
              <Button variant="primary" onClick={() => go('/food/targets/setup')}>
                {t('Work out my targets')}
              </Button>
            </div>
          )}
          <TargetsForm base={info.base} weightKg={weightKg} unit={unit} />
          <DayTargetsSection base={info.base} />
          <Section>
            <Row
              icon="target"
              title={t('Work out my targets again')}
              subtitle={t('Your goal, body and activity')}
              accessory="chevron"
              onClick={() => go('/food/targets/setup')}
            />
            <Row
              icon="scale"
              title={t('Weekly check-in')}
              subtitle={t('What you really burn, and new targets each week')}
              accessory="chevron"
              onClick={() => go('/food/checkin?from=targets')}
            />
            <Row
              icon="chart"
              title={t('Vitamins and minerals')}
              subtitle={t('What you get enough of, and what you do not')}
              accessory="chevron"
              onClick={() => go('/food/nutrients')}
            />
            <Row
              icon="calculator"
              title={t('How your numbers are calculated')}
              subtitle={t('Every formula with your own values, and where it comes from')}
              accessory="chevron"
              onClick={() => go('/food/how')}
            />
          </Section>
          {info.history.length > 1 && (
            <Section title={t('Earlier targets')}>
              {[...info.history]
                .reverse()
                .slice(0, 8)
                .map(h => (
                  <Row
                    key={h.effectiveFrom}
                    title={t('From {0}', fmtDate(h.effectiveFrom, true, true))}
                    subtitle={
                      [
                        h.targets.energy !== undefined ? energyText(h.targets.energy) : null,
                        h.targets.protein !== undefined ? `${fmtNum(h.targets.protein)} g ${t('Protein')}` : null
                      ]
                        .filter(Boolean)
                        .join(' · ') || '–'
                    }
                  />
                ))}
            </Section>
          )}
        </>
      )}
    </div>
  )
}
