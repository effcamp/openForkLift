// The food targets (nutrition's Settings, Targets; root docs/WAVE3.md step 3, area 6): energy and
// the macros with presets or your own split, protein and fat per kg of body weight (the weekly
// check-in keeps them in step with the weight), from which day they hold, and training days: more
// food when you train, read from the gym's workouts and plan, fixed weekdays, or your own week.
// Saved on nutrition's server; the body weight is the gym's own.
import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useFood } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { DAYN, DAYS, fmtDate, fmtNum, todayISO } from '../lib/format.js'
import { shiftDay } from '../lib/food-day.ts'
import { latestWeightKg, kgToUnit, weightUnitOf } from '../lib/food-body.ts'
import {
  DEFAULT_DAY_TARGETS, MACRO_PRESETS, balanceWeek, gramsPerKg, macroFit, perKgFrom, restDayLess, shareOf, splitGrams, weekBalance,
} from '../lib/food-targets.ts'
import { getTargetsInfo, putTargets } from '../lib/food-api.ts'
import { Button, Icon, NumberField, Row, Section, Segmented, Stepper, Switch } from '../components/typed.ts'
import type { DayTargets, DayTargetsConf, TargetsInfo } from '../types/food.ts'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

type Field = keyof DayTargets
const FIELDS: [Field, string][] = [
  ['energy', 'kcal'], ['protein', 'g'], ['carbohydrate', 'g'], ['fat', 'g'], ['fibre', 'g'], ['sugars', 'g'], ['sodium', 'mg'], ['water', 'ml'],
]
const label = (f: Field): string => ({
  energy: t('Energy'), protein: t('Protein'), carbohydrate: t('Carbs'), fat: t('Fat'), fibre: t('Fibre'), sugars: t('Sugars'), sodium: t('Sodium'), water: t('Water'),
})[f]
const PRESET_NAME: Record<string, () => string> = {
  balanced: () => t('Balanced'), highProtein: () => t('High protein'), lowCarb: () => t('Low carb'), keto: () => t('Keto'),
}
/** The week from Monday, as the chips show it (0 = Sunday). */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

type Vals = Record<Field, number | null>
const valsOf = (t0: DayTargets | null): Vals => Object.fromEntries(FIELDS.map(([k]) => [k, t0?.[k] ?? null])) as Vals

function TargetsForm({ base, weightKg, unit, onSaved }: { base: DayTargets | null; weightKg: number | null; unit: 'kg' | 'lb'; onSaved: () => void }) {
  const food = useFood()
  const savedPk = food.user?.settings.macroPerKg ? { protein: food.user.settings.macroPerKg.protein ?? 2, fat: food.user.settings.macroPerKg.fat ?? 0.8 } : null
  const initial = valsOf(base)
  const today = todayISO()
  const [vals, setVals] = useState<Vals>(initial)
  const [pk, setPk] = useState<{ protein: number; fat: number } | null>(savedPk)
  const [own, setOwn] = useState<{ p: number | null; c: number | null; f: number | null } | null>(null)
  const [from, setFrom] = useState(today)
  const [busy, setBusy] = useState(false)
  const kcal = vals.energy
  const dirty = JSON.stringify(vals) !== JSON.stringify(initial) || from !== today || JSON.stringify(pk) !== JSON.stringify(savedPk)
  const ownSum = own ? (own.p ?? 0) + (own.c ?? 0) + (own.f ?? 0) : 0
  const fit = macroFit(kcal, vals.protein, vals.carbohydrate, vals.fat)
  const proteinPerKg = weightKg && vals.protein ? vals.protein / weightKg : null

  const split = (p: number, c: number, f: number) => { if (kcal) setVals(v => ({ ...v, ...splitGrams(kcal, p, c, f) })) }
  const togglePk = (on: boolean) => {
    if (!on) { setPk(null); return }
    if (!weightKg) return
    const next = perKgFrom({ protein: vals.protein, fat: vals.fat }, weightKg)
    setPk(next)
    setVals(v => ({ ...v, ...gramsPerKg(next, weightKg, kcal) }))
  }
  const setPkField = (k: 'protein' | 'fat', v: number | null) => {
    if (!pk || v === null) return
    const next = { ...pk, [k]: Math.min(k === 'protein' ? 4 : 2.5, v) }
    setPk(next)
    if (weightKg && next[k] >= (k === 'protein' ? 0.5 : 0.3)) setVals(s => ({ ...s, ...gramsPerKg(next, weightKg, kcal) }))
  }
  const setField = (k: Field, v: number | null) => setVals(s => {
    const out = { ...s, [k]: v }
    // with per-kg macros a new energy target moves the carbs; protein and fat stay
    if (pk && weightKg && k === 'energy' && v) Object.assign(out, gramsPerKg(pk, weightKg, v))
    return out
  })

  async function save() {
    const targets: DayTargets = {}
    for (const [k] of FIELDS) { const v = vals[k]; if (v !== null) targets[k] = v }
    setBusy(true)
    try {
      await putTargets(from, targets)
      if (JSON.stringify(pk) !== JSON.stringify(savedPk)) await food.patchSettings({ macroPerKg: pk })
      toast(t('Saved'))
      onSaved()
    } catch (e) { toast((e as Error).message) }
    finally { setBusy(false) }
  }

  return <>
    <Section footer={pk ? t('Protein and fat follow your weight: the weekly check-in works out the grams again.')
      : proteinPerKg ? t('That is {0} g of protein per kg of body weight.', fmtNum(Math.round(proteinPerKg * 10) / 10)) : undefined}>
      {FIELDS.map(([k, u]) => <Fragment key={k}>
        {k === 'protein' && <Row title={t('Protein and fat per kg')} subtitle={weightKg ? t('From your latest weigh-in, {0}', `${fmtNum(kgToUnit(weightKg, unit))} ${unit}`) : t('Log a weigh-in first.')}>
          <Switch checked={!!pk} onChange={togglePk} disabled={!weightKg && !pk} />
        </Row>}
        {k === 'protein' && !!kcal && !pk && <div className="lrow food-presets">
          <span className="lrow-s">{t('Split the energy')}</span>
          <div className="chips">
            {MACRO_PRESETS.map(p => <button key={p.id} type="button" className="chip" onClick={() => split(p.p, p.c, p.f)}>
              {PRESET_NAME[p.id]!()} <span className="muted">{p.p}/{p.c}/{p.f}</span>
            </button>)}
            <button type="button" className={'chip' + (own ? ' on' : '')} aria-expanded={!!own} onClick={() => setOwn(own ? null : { p: 30, c: 40, f: 30 })}>{t('Your own')}</button>
          </div>
          {own && <div className="food-own">
            {(['p', 'c', 'f'] as const).map(x => <label key={x} className="food-own-f">
              <NumberField className="food-t-in" value={own[x]} decimal={false} nullable onChange={v => setOwn(o => (o ? { ...o, [x]: v } : o))} />
              <span className="muted">% {x === 'p' ? t('Protein') : x === 'c' ? t('Carbs') : t('Fat')}</span>
            </label>)}
            <Button size="sm" variant="tinted" disabled={ownSum !== 100} onClick={() => own && split(own.p ?? 0, own.c ?? 0, own.f ?? 0)}>
              {ownSum === 100 ? t('Apply') : t('Adds up to {0} %', ownSum)}
            </Button>
          </div>}
        </div>}
        <label className="lrow food-t-row">
          <span className="lrow-m"><span className="lrow-t">{label(k)}</span></span>
          {pk && (k === 'protein' || k === 'fat') ? <>
            <NumberField className="food-t-in" value={pk[k]} nullable onChange={v => setPkField(k, v)} aria-label={`${label(k)} (g/kg)`} />
            <span className="food-t-u">g/kg</span>
            <span className="food-t-pct">{vals[k] !== null ? `${fmtNum(vals[k]!)} g` : ''}</span>
          </> : <>
            <NumberField className="food-t-in" value={vals[k]} nullable decimal={false} onChange={v => setField(k, v)} placeholder="–" aria-label={`${label(k)} (${u})`} />
            <span className="food-t-u">{u}</span>
            <span className="food-t-pct">{k === 'protein' || k === 'carbohydrate' ? pct(shareOf(kcal, vals[k], 4)) : k === 'fat' ? pct(shareOf(kcal, vals[k], 9)) : ''}</span>
          </>}
        </label>
      </Fragment>)}
    </Section>
    {fit && <p className={'sect-f food-fit' + (fit.fits ? '' : ' off')}>
      {fit.fits ? t('Protein, carbs and fat add up to {0} kcal.', fmtNum(fit.sum))
        : fit.off > 0 ? t('Protein, carbs and fat add up to {0} kcal more than the energy.', fmtNum(Math.abs(fit.off)))
          : t('Protein, carbs and fat add up to {0} kcal less than the energy.', fmtNum(Math.abs(fit.off)))}
    </p>}
    <Section footer={from < today ? t('Days from then on use these targets, the days before keep theirs.') : t('Earlier days keep the targets they had.')}>
      <label className="lrow food-t-row">
        <span className="lrow-m"><span className="lrow-t">{t('From')}</span></span>
        <input type="date" className="food-date" value={from} max={shiftDay(today, 365)} aria-label={t('From')} onChange={e => e.target.value && setFrom(e.target.value)} />
      </label>
    </Section>
    <Button variant="primary" className="food-save" disabled={busy || !dirty} onClick={save}>{t('Save')}</Button>
  </>
}

const pct = (v: number | null) => (v === null ? '' : `${v} %`)

/** Training days get more (mostly carbs), rest days a little less; the week stays the same. */
function DayTargetsSection({ base }: { base: DayTargets | null }) {
  const food = useFood()
  const S = useStore(s => s.S) as { week?: Record<string, unknown> }
  const c: DayTargetsConf = { ...DEFAULT_DAY_TARGETS, ...food.user?.settings.dayTargets }
  // the link between the two apps is gone: its days now come from the gym's own records
  const source = c.source === 'opengym' ? 'gym' : c.source
  const set = async (next: Partial<DayTargetsConf>) => {
    try {
      await food.patchSettings({ dayTargets: { ...c, source, ...next } })
      await food.targetsChanged()
    } catch (e) { toast((e as Error).message) }
  }
  const custom = source === 'custom'
  const perDay = Array.from({ length: 7 }, (_, i) => c.perDay?.[i] ?? 0)
  const off = weekBalance(perDay)
  // the gym's weekly plan says how many days a week; without one the setup's answer, else three
  const planned = Object.values(S.week ?? {}).filter(v => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v !== 'rest')).length
  const perWeek = source === 'weekdays' ? c.weekdays.length : planned || food.user?.settings.profile?.trainingDays || 3
  const footer = !base?.energy ? t('Set an energy target first.')
    : !c.enabled ? t('Off: every day has the same targets.')
      : custom ? (off === 0 ? t('Your week adds up to seven normal days.') : t(off > 0 ? 'Your week has {0} kcal more than seven normal days.' : 'Your week has {0} kcal less than seven normal days.', fmtNum(Math.abs(off))))
        : t('{0} kcal more on a training day, {1} kcal less on a rest day ({2} training days a week), so the week stays the same.', fmtNum(c.extraKcal), fmtNum(restDayLess(c.extraKcal, perWeek)), perWeek)
  return <Section title={t('Training days')} footer={footer}>
    <Row icon="dumbbell" title={t('More on training days')} subtitle={t('Mostly carbs, and a little less on rest days.')}>
      <Switch checked={c.enabled} onChange={v => void set({ enabled: v })} disabled={!base?.energy} />
    </Row>
    {c.enabled && <>
      <div className="lrow food-seg">
        <Segmented value={source} onChange={v => void set({ source: v })}
          options={[{ value: 'gym' as const, label: t('Your workouts') }, { value: 'weekdays' as const, label: t('Weekdays') }, { value: 'custom' as const, label: t('Your own week') }] as { value: DayTargetsConf['source']; label: string }[]} />
      </div>
      {source === 'gym' && <div className="lrow"><span className="lrow-s">{t('A day with a workout done or planned counts as a training day.')}</span></div>}
      {source === 'weekdays' && <div className="lrow food-presets">
        <div className="chips">{WEEK.map(d => <button key={d} type="button" className={'chip' + (c.weekdays.includes(d) ? ' on' : '')} aria-pressed={c.weekdays.includes(d)}
          aria-label={t(DAYN[d])} onClick={() => void set({ weekdays: c.weekdays.includes(d) ? c.weekdays.filter(x => x !== d) : [...c.weekdays, d] })}>{t(DAYS[d])}</button>)}</div>
      </div>}
      {!custom && <Row title={t('Extra on a training day')}>
        <Stepper value={c.extraKcal} step={50} min={50} max={1000} decimal={false} unit="kcal" ariaLabel={t('Extra on a training day')} onChange={v => v && void set({ extraKcal: Math.round(v) })} />
      </Row>}
      {custom && WEEK.map(d => <Row key={d} title={t(DAYN[d])} subtitle={`${fmtNum((base?.energy ?? 0) + perDay[d]!)} kcal`}>
        <Stepper value={perDay[d]!} step={50} min={-1500} max={1500} decimal={false} unit="kcal" ariaLabel={t(DAYN[d])}
          onChange={v => void set({ perDay: perDay.map((x, i) => (i === d ? Math.round(v ?? 0) : x)) })} />
      </Row>)}
      {custom && off !== 0 && <div className="lrow"><Button size="sm" onClick={() => void set({ perDay: balanceWeek(perDay) })}>{t('Even out the other days')}</Button></div>}
    </>}
  </Section>
}

export default function FoodTargets() {
  const nav = useNavigate()
  const food = useFood()
  const S = useStore(s => s.S)
  const today = todayISO()
  const [info, setInfo] = useState<TargetsInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const weightKg = latestWeightKg(S)
  const unit = weightUnitOf(S)
  const load = () => Promise.all([getTargetsInfo(today), food.user ? null : food.loadUser()])
    .then(([i]) => { setInfo(i); setError(null) }, e => setError((e as Error).message))
  useEffect(() => { void load() }, [])

  return <div className="narrow food">
    <div className="hdr">
      <button type="button" className="iconbtn" data-back="/food" onClick={() => nav('/food')} aria-label={t('Food')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Targets')}</h1></div>
    </div>
    {error && <div className="card food-error"><div>{error}</div><div style={{ height: 10 }} /><Button size="sm" icon="reset" onClick={() => void load()}>{t('Try again')}</Button></div>}
    {!info && !error && <div className="muted food-loading">{t('Loading…')}</div>}
    {info && food.user && <>
      {!info.base && <div className="card food-first">
        <b>{t('No targets yet')}</b>
        <p className="muted small">{t('Answer a few questions and get targets to start from. You can change every number.')}</p>
        <Button variant="primary" onClick={() => nav('/food/targets/setup')}>{t('Work out my targets')}</Button>
      </div>}
      <TargetsForm key={JSON.stringify(info.base)} base={info.base} weightKg={weightKg} unit={unit} onSaved={() => { void load(); void food.targetsChanged() }} />
      <DayTargetsSection base={info.base} />
      <Section>
        <Row icon="target" title={t('Work out my targets again')} subtitle={t('Your goal, body and activity')} accessory="chevron" onClick={() => nav('/food/targets/setup')} />
        <Row icon="scale" title={t('Weekly check-in')} subtitle={t('What you really burn, and new targets each week')} accessory="chevron" onClick={() => nav('/food/checkin')} />
        <Row icon="calculator" title={t('How your numbers are calculated')} subtitle={t('Every formula with your own values, and where it comes from')} accessory="chevron" onClick={() => nav('/food/how')} />
      </Section>
      {info.history.length > 1 && <Section title={t('Earlier targets')}>
        {[...info.history].reverse().slice(0, 8).map(h => <Row key={h.effectiveFrom} title={t('From {0}', fmtDate(h.effectiveFrom, true, true))}
          subtitle={[h.targets.energy !== undefined ? `${fmtNum(h.targets.energy)} kcal` : null, h.targets.protein !== undefined ? `${fmtNum(h.targets.protein)} g ${t('Protein')}` : null].filter(Boolean).join(' · ') || '–'} />)}
      </Section>}
    </>}
  </div>
}
