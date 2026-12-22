// The first targets: nutrition's setup survey as one screen. The
// goal, the pace, the body and the activity give suggested targets
// (packages/contract/food/targets.ts), which can be edited before saving. The body answers are the
// gym's own (sex, birth year, height, the latest weigh-in) and go back there; the rest is kept with
// nutrition for the check-in's first guess.
import { useState, type Dispatch, type SetStateAction } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { saveTargets, useFoodPrefs } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { logWeighIn } from '@forklift/core/bodyweight'
import {
  checkInFor,
  goalFits,
  inUnit,
  kgToUnit,
  latestWeightKg,
  perWeekText,
  unitToKg,
  weightUnitOf,
  type WeightUnit
} from '../lib/food-body.ts'
import { PACE_KG_PER_WEEK, suggestTargets } from '@forklift/contract/food/targets'
import { bodyOk, trainingDaysFromLog } from '../lib/food-targets.ts'
import { targetsChanged, useFoodUser } from '../lib/food-queries.ts'
import { Button, NumberField, Row, Section, Segmented } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import type { DayTargets, Everyday, FoodProfile, Goal, Pace, Sex } from '@forklift/contract/food/types'
import type { State } from '@forklift/core/model'
import { cmFrom, energyIn, feetInches, kcalTyped, mlFrom, volumeIn } from '@forklift/core/food-prefs'
import { energyText, energyUnitLabel, volumeUnitLabel } from '../lib/food-labels.ts'
import './food.css'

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

type Setter<T> = (v: T) => void
type Answers = {
  goal: Goal | null
  pace: Pace
  sex: Sex | null
  calcAs: 'avg' | 'male' | 'female'
  birthYear: number | null
  heightCm: number | null
  weightKg: number | null
  everyday: Everyday | null
  trainingDays: number
  resting: number | null
}
/**
 * A weight field: `start` until something is typed, and what was typed in the unit it was typed in. The
 * unit can change under an open form (switched on another device), and the number changes with it.
 */
function useWeightField(start: number | null, unit: WeightUnit): [number | null, Setter<number | null>] {
  const [typed, setTyped] = useState<{ v: number | null; unit: WeightUnit } | null>(null)
  const shown = typed ? (typed.v === null ? null : inUnit(typed.v, typed.unit, unit)) : start
  return [shown, v => setTyped({ v, unit })]
}
type Edits = Partial<Record<keyof DayTargets, number | null>>

// What the answers start at: the ones given before, else what the gym knows.
const startAnswers = (S: State, p: FoodProfile | undefined, fromLog: number | null) => ({
  ...profileAnswers(p, fromLog),
  ...bodyAnswers(S, p)
})
const profileAnswers = (p: FoodProfile | undefined, fromLog: number | null) =>
  ({
    goal: p?.goal ?? null,
    pace: p?.pace ?? 'normal',
    calcAs: p?.calcAs ?? 'avg',
    resting: p?.restingKcal ?? null,
    everyday: p?.everyday ?? null,
    trainingDays: p?.trainingDays ?? fromLog ?? 3
  }) as const
function bodyAnswers(S: State, p: FoodProfile | undefined) {
  const gymSex = S.sex === 'male' || S.sex === 'female' ? S.sex : null
  return {
    sex: gymSex ?? p?.sex ?? null,
    birthYear: num(S.birthYear) ?? p?.birthYear ?? null,
    heightCm: num(S.heightCm) ?? p?.heightCm ?? null
  }
}
function suggestionOf(a: Answers, ok: boolean, year: number) {
  const { goal, pace, sex, calcAs, birthYear, heightCm, weightKg, everyday, trainingDays, resting } = a
  return goal && sex && everyday && ok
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
}
type Suggestion = NonNullable<ReturnType<typeof suggestionOf>>
// The suggestion, with what was typed over it.
const finalOf = (suggestion: Suggestion | null, edits: Edits) =>
  suggestion
    ? (Object.fromEntries(
        RESULT.map(([k]) => [k, k in edits ? edits[k] : suggestion[k as keyof typeof suggestion]])
      ) as Record<keyof DayTargets, number | null>)
    : null
const missingOf = (goal: Goal | null, sex: Sex | null, ok: boolean, everyday: Everyday | null) =>
  !goal
    ? t('Pick a goal.')
    : !sex
      ? t('Pick how to calculate your body.')
      : !ok
        ? t('Fill in your birth year, height and weight.')
        : !everyday
          ? t('Pick how much you move in a day.')
          : null

function PaceSection({
  goal,
  pace,
  setPace,
  unit
}: {
  goal: 'lose' | 'gain'
  pace: Pace
  setPace: Setter<Pace>
  unit: 'kg' | 'lb'
}) {
  return (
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
        <span className="lrow-s">{t('About {0} a week', perWeekText(PACE_KG_PER_WEEK[goal][pace], unit))}</span>
      </div>
    </Section>
  )
}

/**
 * The goal weight, asked for when the one there is lies the other way from the goal: the check-in stops
 * at it (packages/food checkin/service.ts wantedPace), and would hold the weight from the first week.
 */
function useGoalWeight(old: number | null, goal: Goal | null, weight: number | null, unit: WeightUnit) {
  const [value, setValue] = useWeightField(old, unit)
  const fits = (target: number | null) => target === null || weight === null || goalFits(goal, weight, target)
  const asks = !fits(old)
  return { old, value, setValue, asks, ok: !asks || fits(value) }
}

/** The goal weight of before does not go with this goal: a new one, or none. */
function GoalWeightSection({
  goal,
  goalWeight: { old, value, setValue },
  unit
}: {
  goal: Goal | null
  goalWeight: ReturnType<typeof useGoalWeight>
  unit: WeightUnit
}) {
  const was = `${fmtNum(old)} ${unit}`
  return (
    <Section
      title={t('Your goal weight')}
      footer={
        goal === 'gain'
          ? t(
              'Your goal weight is {0}, which is not above your weight now. The check-in would aim to hold your weight. Enter a higher one, or leave it empty for none.',
              was
            )
          : t(
              'Your goal weight is {0}, which is not below your weight now. The check-in would aim to hold your weight. Enter a lower one, or leave it empty for none.',
              was
            )
      }
    >
      <label className="lrow food-t-row">
        <span className="lrow-m">
          <span className="lrow-t">{t('Goal weight')}</span>
        </span>
        <NumberField
          className="food-t-in"
          value={value}
          nullable
          onChange={setValue}
          placeholder="–"
          aria-label={`${t('Goal weight')} (${unit})`}
        />
        <span className="food-t-u">{unit}</span>
      </label>
    </Section>
  )
}

// In feet and inches or in cm, as the settings say; kept in cm.
function HeightField({ heightCm, setHeight }: { heightCm: number | null; setHeight: Setter<number | null> }) {
  const imperial = useFoodPrefs().unitSystem === 'imperial'
  const heightFtIn = heightCm ? feetInches(heightCm) : null
  return imperial ? (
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
  )
}

interface BodyProps {
  sex: Sex | null
  setSex: Setter<Sex | null>
  calcAs: 'avg' | 'male' | 'female'
  setCalcAs: Setter<'avg' | 'male' | 'female'>
  birthYear: number | null
  setBirthYear: Setter<number | null>
  heightCm: number | null
  setHeight: Setter<number | null>
  weight: number | null
  setWeight: Setter<number | null>
  resting: number | null
  setResting: Setter<number | null>
  latestKg: number | null
  unit: 'kg' | 'lb'
  year: number
}
function BodySection(b: BodyProps) {
  const { sex, setSex, calcAs, setCalcAs, birthYear, setBirthYear, heightCm, setHeight } = b
  const { weight, setWeight, resting, setResting, latestKg, unit, year } = b
  const prefs = useFoodPrefs()
  return (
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
      <HeightField heightCm={heightCm} setHeight={setHeight} />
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
          onChange={v => setResting(v == null ? null : kcalTyped(v, prefs.energyUnit))}
          placeholder="–"
          aria-label={`${t('Measured resting energy')} (${energyUnitLabel()})`}
        />
        <span className="food-t-u">{energyUnitLabel()}</span>
      </label>
    </Section>
  )
}

function ResultRow({
  k,
  u0,
  v0,
  setEdits
}: {
  k: keyof DayTargets
  u0: string
  v0: number | null
  setEdits: Dispatch<SetStateAction<Edits>>
}) {
  const prefs = useFoodPrefs()
  // energy and water are typed in the units the settings say, and kept in kcal and ml
  const u = k === 'energy' ? energyUnitLabel() : k === 'water' ? volumeUnitLabel() : u0
  const shown =
    v0 == null
      ? null
      : k === 'energy'
        ? Math.round(energyIn(v0, prefs.energyUnit))
        : k === 'water'
          ? volumeIn(v0, prefs.unitSystem)
          : v0
  const keep = (v: number | null) =>
    v == null ? null : k === 'energy' ? kcalTyped(v, prefs.energyUnit) : k === 'water' ? mlFrom(v, prefs.unitSystem) : v
  return (
    <label className="lrow food-t-row">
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
}

function ResultSection({
  suggestion,
  final,
  setEdits
}: {
  suggestion: Suggestion
  final: Record<keyof DayTargets, number | null>
  setEdits: Dispatch<SetStateAction<Edits>>
}) {
  return (
    <Section
      title={t('Your targets')}
      footer={t(
        'Resting {0}, a normal day {1}, {2} a day for your goal. A starting point: the weekly check-in adjusts it to what you really burn.',
        energyText(suggestion.bmr),
        energyText(suggestion.tdee),
        (suggestion.adjustment > 0 ? '+' : '') + energyText(suggestion.adjustment)
      )}
    >
      {RESULT.map(([k, u0]) => (
        <ResultRow key={k} k={k} u0={u0} v0={final[k] ?? null} setEdits={setEdits} />
      ))}
      {suggestion.floored && (
        <div className="lrow">
          <span className="lrow-s">{t('Raised to a safe minimum.')}</span>
        </div>
      )}
    </Section>
  )
}

export default function FoodSetup() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const today = todayISO()
  const year = new Date().getFullYear()
  const unit = weightUnitOf(S)
  const settings = useFoodUser()?.settings
  const p = settings?.profile
  const latestKg = latestWeightKg(S)

  const fromLog = trainingDaysFromLog(
    (S.workouts ?? []).map(w => (typeof w?.d === 'string' ? w.d : '')),
    today
  )
  const init = startAnswers(S, p, fromLog)
  const [goal, setGoal] = useState<Goal | null>(init.goal)
  const [pace, setPace] = useState<Pace>(init.pace)
  const [sex, setSex] = useState<Sex | null>(init.sex)
  const [calcAs, setCalcAs] = useState<'avg' | 'male' | 'female'>(init.calcAs)
  const [birthYear, setBirthYear] = useState<number | null>(init.birthYear)
  const [heightCm, setHeight] = useState<number | null>(init.heightCm)
  const [weight, setWeight] = useWeightField(latestKg === null ? null : kgToUnit(latestKg, unit), unit)
  const [resting, setResting] = useState<number | null>(init.resting)
  const [everyday, setEveryday] = useState<Everyday | null>(init.everyday)
  const [trainingDays, setTrainingDays] = useState<number>(init.trainingDays)
  const [edits, setEdits] = useState<Partial<Record<keyof DayTargets, number | null>>>({})
  const [busy, setBusy] = useState(false)

  const weightKg = weight === null ? null : unitToKg(weight, unit)
  const ok = bodyOk({ birthYear, heightCm, weightKg, restingKcal: resting }, year)
  const suggestion = suggestionOf(
    { goal, pace, sex, calcAs, birthYear, heightCm, weightKg, everyday, trainingDays, resting },
    ok,
    year
  )
  const final = finalOf(suggestion, edits)
  const missing = missingOf(goal, sex, ok, everyday)
  const goalWeight = useGoalWeight(num(S.targetW), goal, weight, unit)

  async function save() {
    if (!final || !goal || !sex || !everyday || !birthYear || !heightCm) return
    setBusy(true)
    try {
      const targets: DayTargets = {}
      for (const [k] of RESULT) {
        const v = final[k]
        if (v != null) targets[k] = k === 'energy' ? Math.round(v) : v
      }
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
      const checkIn = checkInFor(goal, settings?.checkIn)
      await saveTargets(today, targets, { profile, ...(checkIn !== settings?.checkIn ? { checkIn } : {}) })
      // the body answers are the gym's: one sex, birth year and height, and a new weight is a weigh-in
      const typedNew = weight !== null && (latestKg === null || Math.abs(kgToUnit(latestKg, unit) - weight) >= 0.1)
      useStore.getState().update((s: Record<string, unknown>) => {
        if (sex !== 'other') s.sex = sex
        s.birthYear = birthYear
        s.heightCm = Math.round(heightCm * 10) / 10
        const now = weightUnitOf(s)
        if (typedNew) logWeighIn(s, inUnit(weight, unit, now))
        if (goalWeight.asks) s.targetW = goalWeight.value === null ? null : inUnit(goalWeight.value, unit, now)
      })
      // the server reads the goal weight from the profile: it goes first
      if (goalWeight.asks)
        await useStore
          .getState()
          .syncNow()
          .catch(() => {})
      await targetsChanged()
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
      <PageHeader
        back="/food/targets"
        from={t('Targets')}
        title={t('Your targets')}
        sub={t('A few questions, and targets to start from')}
      />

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

      {(goal === 'lose' || goal === 'gain') && <PaceSection goal={goal} pace={pace} setPace={setPace} unit={unit} />}

      <BodySection
        sex={sex}
        setSex={setSex}
        calcAs={calcAs}
        setCalcAs={setCalcAs}
        birthYear={birthYear}
        setBirthYear={setBirthYear}
        heightCm={heightCm}
        setHeight={setHeight}
        weight={weight}
        setWeight={setWeight}
        resting={resting}
        setResting={setResting}
        latestKg={latestKg}
        unit={unit}
        year={year}
      />

      {/* below the weight it is about: it comes and goes while that is typed */}
      {goalWeight.asks && <GoalWeightSection goal={goal} goalWeight={goalWeight} unit={unit} />}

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
        <ResultSection suggestion={suggestion} final={final} setEdits={setEdits} />
      ) : (
        <p className="muted small food-note">{missing}</p>
      )}

      {!goalWeight.ok && (
        <p className="muted small food-note">{t('Change your goal weight first, or leave it empty.')}</p>
      )}
      <Button
        variant="primary"
        className="food-save"
        disabled={busy || !final || !final.energy || !goalWeight.ok}
        onClick={save}
      >
        {t('Save these targets')}
      </Button>
    </div>
  )
}
