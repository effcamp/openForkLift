// The first targets (root docs/WAVE3.md step 3, area 6): nutrition's setup survey as one screen. The
// goal, the pace, the body and the activity give suggested targets (lib/food-targets.ts), which can
// be edited before saving. The body answers are the gym's own (sex, birth year, height, the latest
// weigh-in) and go back there; the rest is kept with nutrition for the check-in's first guess.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useFood } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { logWeighIn } from '../lib/bodyweight.js'
import { kgToUnit, latestWeightKg, unitToKg, weightUnitOf } from '../lib/food-body.ts'
import { PACE_KG_PER_WEEK, bodyOk, suggestTargets, trainingDaysFromLog } from '../lib/food-targets.ts'
import { putTargets } from '../lib/food-api.ts'
import Icon from '../components/Icon.tsx'
import { Button, NumberField, Row, Section, Segmented } from '../components/ui.tsx'
import type { DayTargets, Everyday, FoodProfile, Goal, Pace, Sex } from '../types/food.ts'
import { cmFrom, energyIn, feetInches, foodToday, kcalFrom, mlFrom, volumeIn } from '../lib/food-prefs.ts'
import { energyText, energyUnitLabel, volumeUnitLabel } from '../lib/food-labels.ts'
import './food.css'

type GymBody = { sex?: unknown; birthYear?: unknown; heightCm?: unknown; workouts?: { d?: unknown }[] }
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

const GOALS: { id: Goal; icon: string; title: () => string; sub: () => string }[] = [
  { id: 'lose', icon: 'flame', title: () => t('Lose fat'), sub: () => t('Eat a little less than you burn') },
  { id: 'maintain', icon: 'target', title: () => t('Keep my weight'), sub: () => t('Eat about what you burn') },
  { id: 'gain', icon: 'bolt', title: () => t('Build muscle'), sub: () => t('Eat a little more than you burn') },
  {
    id: 'recomp',
    icon: 'reset',
    title: () => t('Both at once'),
    sub: () => t('Lose fat slowly and keep training hard')
  }
]
const PACE_LABEL: Record<Pace, () => string> = {
  easy: () => t('Easy'),
  normal: () => t('Steady'),
  fast: () => t('Fast')
}
const EVERYDAY: { id: Everyday; label: () => string; sub: () => string }[] = [
  { id: 'sitting', label: () => t('Mostly sitting'), sub: () => t('A desk job, little walking') },
  { id: 'mixed', label: () => t('Some moving'), sub: () => t('On your feet part of the day') },
  { id: 'active', label: () => t('On my feet'), sub: () => t('A physical job, lots of walking') }
]
const RESULT: [keyof DayTargets, string][] = [
  ['energy', 'kcal'],
  ['protein', 'g'],
  ['carbohydrate', 'g'],
  ['fat', 'g'],
  ['fibre', 'g'],
  ['water', 'ml']
]
const resultLabel = (k: keyof DayTargets) =>
  (
    ({
      energy: t('Energy'),
      protein: t('Protein'),
      carbohydrate: t('Carbs'),
      fat: t('Fat'),
      fibre: t('Fibre'),
      water: t('Water')
    }) as Record<string, string>
  )[k] ?? k

export default function FoodSetup() {
  const nav = useNavigate()
  const food = useFood()
  const S = useStore(s => s.S) as GymBody
  const today = foodToday()
  const year = new Date().getFullYear()
  const unit = weightUnitOf(S)
  const p = food.user?.settings.profile
  const latestKg = latestWeightKg(S)
  const prefs = food.prefs
  const imperial = prefs.unitSystem === 'imperial'

  const [goal, setGoal] = useState<Goal | null>(p?.goal ?? null)
  const [pace, setPace] = useState<Pace>(p?.pace ?? 'normal')
  const gymSex = S.sex === 'male' || S.sex === 'female' ? S.sex : null
  const [sex, setSex] = useState<Sex | null>(gymSex ?? p?.sex ?? null)
  const [calcAs, setCalcAs] = useState<'avg' | 'male' | 'female'>(p?.calcAs ?? 'avg')
  const [birthYear, setBirthYear] = useState<number | null>(num(S.birthYear) ?? p?.birthYear ?? null)
  const [heightCm, setHeight] = useState<number | null>(num(S.heightCm) ?? p?.heightCm ?? null)
  const heightFtIn = heightCm ? feetInches(heightCm) : null
  const [weight, setWeight] = useState<number | null>(latestKg ? kgToUnit(latestKg, unit) : null)
  const [resting, setResting] = useState<number | null>(p?.restingKcal ?? null)
  const [everyday, setEveryday] = useState<Everyday | null>(p?.everyday ?? null)
  const fromLog = trainingDaysFromLog(
    (S.workouts ?? []).map(w => (typeof w?.d === 'string' ? w.d : '')),
    today
  )
  const [trainingDays, setTrainingDays] = useState<number>(p?.trainingDays ?? fromLog ?? 3)
  const [edits, setEdits] = useState<Partial<Record<keyof DayTargets, number | null>>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!food.user) food.loadUser().catch(() => {})
  }, [])

  const weightKg = weight === null ? null : unitToKg(weight, unit)
  const ok = bodyOk({ birthYear, heightCm, weightKg, restingKcal: resting }, year)
  const suggestion =
    goal && sex && everyday && ok
      ? suggestTargets(
          {
            goal,
            pace,
            sex,
            calcAs: sex === 'other' && calcAs !== 'avg' ? calcAs : undefined,
            birthYear: birthYear!,
            heightCm: heightCm!,
            weightKg: weightKg!,
            everyday,
            trainingDays,
            restingKcal: resting ?? undefined
          },
          year
        )
      : null
  const final = suggestion
    ? (Object.fromEntries(
        RESULT.map(([k]) => [k, k in edits ? edits[k] : suggestion[k as keyof typeof suggestion]])
      ) as Record<keyof DayTargets, number | null>)
    : null
  const missing = !goal
    ? t('Pick a goal.')
    : !sex
      ? t('Pick how to calculate your body.')
      : !ok
        ? t('Fill in your birth year, height and weight.')
        : !everyday
          ? t('Pick how much you move in a day.')
          : null

  async function save() {
    if (!final || !goal || !sex || !everyday || !birthYear || !heightCm) return
    setBusy(true)
    try {
      const targets: DayTargets = {}
      for (const [k] of RESULT) {
        const v = final[k]
        if (v != null) targets[k] = v
      }
      await putTargets(today, targets)
      const profile: FoodProfile = {
        goal,
        ...(goal === 'lose' || goal === 'gain' ? { pace } : {}),
        sex,
        ...(sex === 'other' && calcAs !== 'avg' ? { calcAs } : {}),
        birthYear,
        heightCm: Math.round(heightCm),
        everyday,
        trainingDays,
        ...(resting ? { restingKcal: Math.round(resting) } : {})
      }
      await food.patchSettings({ profile })
      // the body answers are the gym's: one sex, birth year and height, and a new weight is a weigh-in
      const typedNew = weight !== null && (latestKg === null || Math.abs(kgToUnit(latestKg, unit) - weight) >= 0.1)
      useStore.getState().update((s: Record<string, unknown>) => {
        if (sex !== 'other') s.sex = sex
        s.birthYear = birthYear
        s.heightCm = Math.round(heightCm * 10) / 10
        if (typedNew) logWeighIn(s, weight)
      })
      await food.targetsChanged()
      useUI.getState().toast(t('Saved'))
      nav('/food/targets', { replace: true })
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back="/food/targets"
          onClick={() => nav('/food/targets')}
          aria-label={t('Targets')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Your targets')}</h1>
          <div className="sub">{t('A few questions, and targets to start from')}</div>
        </div>
      </div>

      <Section title={t('Your goal')}>
        {GOALS.map(g => (
          <Row
            key={g.id}
            icon={g.icon}
            title={g.title()}
            subtitle={g.sub()}
            accessory={goal === g.id ? 'check' : 'none'}
            onClick={() => setGoal(g.id)}
          />
        ))}
      </Section>

      {(goal === 'lose' || goal === 'gain') && (
        <Section
          title={t('How fast')}
          footer={t('Faster costs more: hunger, and on a cut some strength. The weekly check-in steers it.')}
        >
          <div className="lrow food-seg">
            <Segmented
              value={pace}
              onChange={setPace}
              options={(['easy', 'normal', 'fast'] as const).map(x => ({ value: x, label: PACE_LABEL[x]() }))}
            />
          </div>
          <div className="lrow">
            <span className="lrow-s">
              {t('About {0} a week', `${fmtNum(kgToUnit(PACE_KG_PER_WEEK[goal][pace], unit))} ${unit}`)}
            </span>
          </div>
        </Section>
      )}

      <Section
        title={t('Your body')}
        footer={t(
          'Saved in your profile, where the strength levels read them too. A new weight is logged as a weigh-in.'
        )}
      >
        <div className="lrow food-seg">
          <Segmented
            value={sex}
            onChange={setSex}
            options={[
              { value: 'male' as Sex, label: t('Male') },
              { value: 'female' as Sex, label: t('Female') },
              { value: 'other' as Sex, label: t('Other') }
            ]}
          />
        </div>
        {sex === 'other' && (
          <div className="lrow food-seg">
            <Segmented
              value={calcAs}
              onChange={setCalcAs}
              options={[
                { value: 'avg' as const, label: t('Average') },
                { value: 'male' as const, label: t('Like male') },
                { value: 'female' as const, label: t('Like female') }
              ]}
            />
          </div>
        )}
        <label className="lrow food-t-row">
          <span className="lrow-m">
            <span className="lrow-t">{t('Birth year')}</span>
          </span>
          <NumberField
            className="food-t-in"
            value={birthYear}
            decimal={false}
            nullable
            onChange={setBirthYear}
            placeholder={String(year - 30)}
            aria-label={t('Birth year')}
          />
          <span className="food-t-u" />
        </label>
        {imperial ? (
          <div className="lrow food-t-row">
            <span className="lrow-m">
              <span className="lrow-t">{t('Height')}</span>
            </span>
            <NumberField
              className="food-t-in food-t-ft"
              value={heightFtIn ? heightFtIn.ft : null}
              decimal={false}
              nullable
              placeholder="5"
              aria-label={t('Height') + ' (ft)'}
              onChange={v => setHeight(v == null && !heightFtIn?.inch ? null : cmFrom(v ?? 0, heightFtIn?.inch ?? 0))}
            />
            <span className="food-t-u">ft</span>
            <NumberField
              className="food-t-in food-t-ft"
              value={heightFtIn ? heightFtIn.inch : null}
              decimal={false}
              nullable
              placeholder="10"
              aria-label={t('Height') + ' (in)'}
              onChange={v =>
                setHeight(v == null && !heightFtIn?.ft ? null : cmFrom(heightFtIn?.ft ?? 0, Math.min(11, v ?? 0)))
              }
            />
            <span className="food-t-u">in</span>
          </div>
        ) : (
          <label className="lrow food-t-row">
            <span className="lrow-m">
              <span className="lrow-t">{t('Height')}</span>
            </span>
            <NumberField
              className="food-t-in"
              value={heightCm}
              nullable
              onChange={setHeight}
              placeholder="178"
              aria-label={t('Height') + ' (cm)'}
            />
            <span className="food-t-u">cm</span>
          </label>
        )}
        <label className="lrow food-t-row">
          <span className="lrow-m">
            <span className="lrow-t">{t('Weight')}</span>
            {latestKg !== null && <span className="lrow-s">{t('From your latest weigh-in')}</span>}
          </span>
          <NumberField
            className="food-t-in"
            value={weight}
            nullable
            onChange={setWeight}
            placeholder={unit === 'lb' ? '170' : '78'}
            aria-label={`${t('Weight')} (${unit})`}
          />
          <span className="food-t-u">{unit}</span>
        </label>
        <label className="lrow food-t-row">
          <span className="lrow-m">
            <span className="lrow-t">{t('Measured resting energy')}</span>
            <span className="lrow-s">{t('Only if you had it measured. Leave it empty to use the formula.')}</span>
          </span>
          <NumberField
            className="food-t-in"
            value={resting == null ? null : Math.round(energyIn(resting, prefs.energyUnit))}
            decimal={false}
            nullable
            onChange={v => setResting(v == null ? null : kcalFrom(v, prefs.energyUnit))}
            placeholder="–"
            aria-label={`${t('Measured resting energy')} (${energyUnitLabel()})`}
          />
          <span className="food-t-u">{energyUnitLabel()}</span>
        </label>
      </Section>

      <Section title={t('Your day')}>
        {EVERYDAY.map(e => (
          <Row
            key={e.id}
            title={e.label()}
            subtitle={e.sub()}
            accessory={everyday === e.id ? 'check' : 'none'}
            onClick={() => setEveryday(e.id)}
          />
        ))}
      </Section>
      <Section
        title={t('Training days a week')}
        footer={fromLog !== null && !p ? t('From your workouts of the last four weeks.') : undefined}
      >
        <div className="lrow food-seg">
          <Segmented
            value={trainingDays}
            onChange={setTrainingDays}
            options={[0, 1, 2, 3, 4, 5, 6, 7].map(n => ({ value: n, label: String(n) }))}
          />
        </div>
      </Section>

      {suggestion && final ? (
        <Section
          title={t('Your targets')}
          footer={t(
            'Resting {0}, a normal day {1}, {2} a day for your goal. A starting point: the weekly check-in adjusts it to what you really burn.',
            energyText(suggestion.bmr),
            energyText(suggestion.tdee),
            (suggestion.adjustment > 0 ? '+' : '') + energyText(suggestion.adjustment)
          )}
        >
          {RESULT.map(([k, u0]) => {
            // energy and water are typed in the units the settings say, and kept in kcal and ml
            const u = k === 'energy' ? energyUnitLabel() : k === 'water' ? volumeUnitLabel() : u0
            const v0 = final[k] ?? null
            const shown =
              v0 == null
                ? null
                : k === 'energy'
                  ? Math.round(energyIn(v0, prefs.energyUnit))
                  : k === 'water'
                    ? volumeIn(v0, prefs.unitSystem)
                    : v0
            const keep = (v: number | null) =>
              v == null
                ? null
                : k === 'energy'
                  ? kcalFrom(v, prefs.energyUnit)
                  : k === 'water'
                    ? mlFrom(v, prefs.unitSystem)
                    : v
            return (
              <label key={k} className="lrow food-t-row">
                <span className="lrow-m">
                  <span className="lrow-t">{resultLabel(k)}</span>
                </span>
                <NumberField
                  className="food-t-in"
                  value={shown}
                  decimal={false}
                  nullable
                  onChange={v => setEdits(e => ({ ...e, [k]: keep(v) }))}
                  aria-label={`${resultLabel(k)} (${u})`}
                />
                <span className="food-t-u">{u}</span>
              </label>
            )
          })}
          {suggestion.floored && (
            <div className="lrow">
              <span className="lrow-s">{t('Raised to a safe minimum.')}</span>
            </div>
          )}
        </Section>
      ) : (
        <p className="muted small food-note">{missing}</p>
      )}

      <Button variant="primary" className="food-save" disabled={busy || !final || !final.energy} onClick={save}>
        {t('Save these targets')}
      </Button>
    </div>
  )
}
