// "How your numbers are calculated" (nutrition's how page): every
// formula behind the food targets, filled in with this person's own values, and where each one
// comes from. Nothing here is a setting; it explains the targets and the weekly check-in. The body
// (sex, birth year, height, the weigh-ins) is the gym's own; the measured burn and the pace come
// from the check-in on the server.
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useFoodPrefs } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { latestWeightKg } from '../lib/food-body.ts'
import {
  PROTEIN_PER_KG,
  activityFactor,
  ageIn,
  bodyProfile,
  carbsLeft,
  paceKcalPerDay,
  proteinGrams,
  restingKcal,
  sexTerm
} from '../lib/food-how.ts'
import { targetsQuery, useFoodUser } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import type { AppRouterOutputs } from '../lib/trpc.ts'
import type { State } from '@forklift/core/model'
import { Row, Section } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import './food.css'
import './food-numbers.css'

type Src = 'rest' | 'kcalPerKg' | 'pace' | 'protein' | 'perMeal' | 'fibre' | 'water' | 'refs'
// the papers and tables behind the numbers; citations stay as published
const SOURCES: { what: Src; cite: string; href?: string }[] = [
  {
    what: 'rest',
    cite: 'Mifflin MD, St Jeor ST, et al. A new predictive equation for resting energy expenditure in healthy individuals. Am J Clin Nutr. 1990;51(2):241-247.'
  },
  {
    what: 'kcalPerKg',
    cite: 'Hall KD. What is the required energy deficit per unit weight loss? Int J Obes. 2008;32(3):573-576.'
  },
  {
    what: 'pace',
    cite: 'Garthe I, Raastad T, et al. Effect of two different weight-loss rates on body composition and strength and power-related performance in elite athletes. Int J Sport Nutr Exerc Metab. 2011;21(2):97-104.'
  },
  {
    what: 'pace',
    cite: 'Helms ER, Aragon AA, Fitschen PJ. Evidence-based recommendations for natural bodybuilding contest preparation: nutrition and supplementation. J Int Soc Sports Nutr. 2014;11:20.'
  },
  {
    what: 'protein',
    cite: 'Morton RW, Murphy KT, et al. A systematic review, meta-analysis and meta-regression of the effect of protein supplementation on resistance training-induced gains in muscle mass and strength in healthy adults. Br J Sports Med. 2018;52(6):376-384.'
  },
  {
    what: 'perMeal',
    cite: 'Schoenfeld BJ, Aragon AA. How much protein can the body use in a single meal for muscle-building? J Int Soc Sports Nutr. 2018;15:10.'
  },
  {
    what: 'fibre',
    cite: 'Institute of Medicine. Dietary Reference Intakes for Energy, Carbohydrate, Fiber, Fat, Fatty Acids, Cholesterol, Protein, and Amino Acids. National Academies Press; 2005.'
  },
  {
    what: 'water',
    cite: 'EFSA Panel on Dietetic Products, Nutrition and Allergies. Scientific Opinion on Dietary Reference Values for water. EFSA Journal. 2010;8(3):1459.'
  },
  {
    what: 'refs',
    cite: 'National Institutes of Health, Office of Dietary Supplements. Nutrient Recommendations and Databases (Dietary Reference Intakes).',
    href: 'https://ods.od.nih.gov/HealthInformation/nutrientrecommendations.aspx'
  }
]
const SRC_TITLE: Record<Src, () => string> = {
  rest: () => t('Resting energy'),
  kcalPerKg: () => t('Energy in a kg of body weight'),
  pace: () => t('How fast to lose'),
  protein: () => t('Protein per day'),
  perMeal: () => t('Protein per meal'),
  fibre: () => t('Fibre'),
  water: () => t('Water'),
  refs: () => t('Vitamins and minerals')
}

// The maths is shown in kcal whatever the setting: the formulas and their constants are in kcal.
const kcal = (v: number) => `${fmtNum(Math.round(v))} kcal`
const n1 = (v: number) => fmtNum(Math.round(v * 10) / 10)
/** A minus sign, not a hyphen, in the sums. */
const signed = (v: number) => (v < 0 ? `− ${fmtNum(Math.abs(v))}` : `+ ${fmtNum(v)}`)

function Block({ formula, children }: { formula?: ReactNode; children?: ReactNode }) {
  return (
    <div className="lrow fnum-how">
      {formula && <p className="fnum-how-f">{formula}</p>}
      {children}
    </div>
  )
}

// Back to where it was opened from.
const backFrom = (from: string | null) =>
  from === 'nutrients'
    ? '/food/nutrients'
    : from === 'checkin'
      ? '/food/checkin'
      : from === 'weight'
        ? '/stats/food-weight'
        : '/food/targets'
type CheckIn = AppRouterOutputs['food']['checkIn']['get'] | undefined
type TargetsInfo = AppRouterOutputs['food']['targets']['get'] | undefined
type Profile = ReturnType<typeof bodyProfile>
type Pace = NonNullable<CheckIn>['pace']
// Resting energy, the activity factor and the sex term, once the profile says them.
function formulaOf(p: Profile, kg: number | null, year: number) {
  const bmr = p && kg ? (p.restingKcal ? p.restingKcal : restingKcal(p, kg, year)) : null
  const factor = p ? activityFactor(p.everyday, p.trainingDays) : null
  const term = p ? sexTerm(p.sex, p.calcAs) : -78
  return { bmr, factor, term }
}
// Your own numbers for the formulas, where they are known.
function numbersOf(user: ReturnType<typeof useFoodUser>, S: State, ci: CheckIn, tg: TargetsInfo, year: number) {
  const p = bodyProfile(user?.settings.profile, S)
  const kg = ci?.trendKg ?? latestWeightKg(S)
  const perKg = user?.settings.macroPerKg ?? null
  const { bmr, factor, term } = formulaOf(p, kg, year)
  const pace = ci?.pace
  const measured = ci?.ready ? ci.estimate : null
  const targets = tg?.base ?? tg?.current ?? null
  const proteinPerKg = perKg ? (perKg.protein ?? null) : p ? PROTEIN_PER_KG[p.goal] : null
  return { p, kg, perKg, bmr, factor, term, pace, measured, targets, proteinPerKg }
}
type Numbers = ReturnType<typeof numbersOf>

function RestingSection({
  p,
  kg,
  bmr,
  term,
  year
}: {
  p: Profile
  kg: Numbers['kg']
  bmr: number | null
  term: number
  year: number
}) {
  return (
    <Section
      title={t('Resting energy')}
      footer={
        p?.restingKcal
          ? t(
              'The resting energy you had measured, from the targets questions. Empty it there to go back to the formula.'
            )
          : t('What your body burns lying still for a day: the Mifflin-St Jeor equation, with your trend weight.')
      }
    >
      {p?.restingKcal ? (
        <Block>
          <p className="fnum-how-v">
            <b>{kcal(p.restingKcal)}</b>
          </p>
        </Block>
      ) : (
        <Block formula={`10 × kg + 6.25 × cm − 5 × ${t('age')} ${signed(term)}`}>
          {p && kg && bmr ? (
            <p className="fnum-how-v">
              10 × {n1(kg)} + 6.25 × {fmtNum(p.heightCm)} − 5 × {ageIn(p.birthYear, year)} {signed(term)} ={' '}
              <b>{kcal(bmr)}</b>
            </p>
          ) : (
            <p className="muted small">
              {t('Answer the targets questions and log a weigh-in to see this with your numbers.')}
            </p>
          )}
        </Block>
      )}
    </Section>
  )
}

function NormalDaySection({
  bmr,
  factor,
  measured
}: {
  bmr: number | null
  factor: number | null
  measured: Numbers['measured']
}) {
  return (
    <Section
      title={t('A normal day')}
      footer={t('The formula is only the first guess. The measured value replaces it as soon as there is enough data.')}
    >
      <Block
        formula={t(
          'Resting energy times an activity factor: 1.25 mostly sitting, 1.4 some moving, 1.6 on your feet, plus 0.05 for each training day a week.'
        )}
      >
        {bmr && factor && (
          <p className="fnum-how-v">
            {kcal(bmr)} × {Math.round(factor * 100) / 100} = <b>{kcal(bmr * factor)}</b>
          </p>
        )}
      </Block>
      <Block
        formula={t(
          'After about two weeks of logging and a few weigh-ins the app measures instead: what you ate, minus the energy your trend weight gained or lost. Workouts, steps and a fast metabolism are all inside that number already.'
        )}
      >
        <p className="fnum-how-v">
          {measured ? (
            <>
              {t('Measured right now:')} <b>{kcal(measured.tdee)}</b> ·{' '}
              {t('{0} % sure', Math.round(measured.confidence * 100))}
            </>
          ) : (
            <span className="muted">{t('Not measured yet. Keep logging and weighing in.')}</span>
          )}
        </p>
      </Block>
    </Section>
  )
}

function GoalSection({ pace }: { pace: Pace | undefined }) {
  return (
    <Section
      title={t('Your goal')}
      footer={t(
        'The target never goes under a safe floor (1,200 to 1,500 kcal), and each check-in moves only halfway to the new number, so one odd week cannot swing it.'
      )}
    >
      <Block
        formula={t(
          'Your pace in kg a week times 7,700 kcal (roughly one kg of body weight), spread over seven days. A pace in % of body weight is turned into kg with your trend weight first.'
        )}
      >
        {pace && pace.kgPerWeek !== 0 && (
          <p className="fnum-how-v">
            {Math.round(Math.abs(pace.kgPerWeek) * 100) / 100} kg × 7,700 ÷ 7 ={' '}
            <b>
              {pace.kgPerWeek > 0 ? '+' : '−'}
              {kcal(Math.abs(paceKcalPerDay(pace.kgPerWeek)))}
            </b>{' '}
            {t('a day')}
          </p>
        )}
        {pace?.reached && <p className="fnum-how-v">{t('You have reached your goal weight.')}</p>}
      </Block>
      <Block
        formula={t(
          'Soft landing: over the last stretch before your goal weight (four weeks at your pace, at least 1 kg) the pace fades with the distance left, down to a quarter. No cliff at the end.'
        )}
      >
        {pace?.taper !== undefined && pace.fullKgPerWeek !== undefined && (
          <p className="fnum-how-v">
            {t(
              'You are in that stretch: {0} kg a week instead of {1}.',
              Math.round(Math.abs(pace.kgPerWeek) * 100) / 100,
              Math.round(Math.abs(pace.fullKgPerWeek) * 100) / 100
            )}
          </p>
        )}
      </Block>
    </Section>
  )
}

function MacroSection({
  perKg,
  kg,
  proteinPerKg,
  targets
}: {
  perKg: Numbers['perKg']
  kg: Numbers['kg']
  proteinPerKg: number | null
  targets: Numbers['targets']
}) {
  return (
    <Section
      title={t('Protein, fat and carbs')}
      footer={t('Protein counts 4 kcal per gram, carbs 4, fat 9, alcohol 7.')}
    >
      <Block
        formula={
          perKg
            ? perKg.protein && perKg.fat
              ? t(
                  'You set protein and fat per kg yourself. At each check-in the grams are worked out again from your trend weight, and carbs take what is left.'
                )
              : t(
                  'You set {0} per kg yourself. At each check-in its grams are worked out again from your trend weight, and carbs take what is left.',
                  perKg.protein ? t('protein') : t('fat')
                )
            : t(
                'Protein per kg of body weight: 2.0 g when losing or doing both, 1.8 g when building, 1.6 g when keeping. Fat is a quarter of your energy and at least 0.6 g per kg. Carbs take what is left.'
              )
        }
      >
        {kg && proteinPerKg !== null && (
          <p className="fnum-how-v">
            {t('Protein')}: {n1(proteinPerKg)} g × {n1(kg)} kg = <b>{fmtNum(proteinGrams(proteinPerKg, kg))} g</b>
          </p>
        )}
        {targets?.energy !== undefined && targets.protein !== undefined && targets.fat !== undefined && (
          <p className="fnum-how-v">
            {t('Carbs')}: ({fmtNum(targets.energy)} kcal − {fmtNum(targets.protein)} × 4 − {fmtNum(targets.fat)} × 9) ÷
            4 = <b>{fmtNum(carbsLeft(targets.energy, targets.protein, targets.fat))} g</b>
          </p>
        )}
      </Block>
      <Block
        formula={t(
          'Fibre: 14 g per 1,000 kcal, at least 25 g. Water: 35 ml per kg of body weight, a bit more with many training days, between 1.5 and 4 litres.'
        )}
      />
    </Section>
  )
}

function SourcesSection() {
  return (
    <Section
      title={t('Sources')}
      footer={t('Starting points from published research, not medical advice. You can change every target by hand.')}
    >
      {SOURCES.map((s, i) => (
        <div key={i} className="lrow fnum-how">
          <p className="muted small">{SRC_TITLE[s.what]()}</p>
          <p className="small">
            {s.href ? (
              <a href={s.href} target="_blank" rel="noreferrer noopener">
                {s.cite}
              </a>
            ) : (
              s.cite
            )}
          </p>
        </div>
      ))}
    </Section>
  )
}

export default function FoodHow() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const back = backFrom(params.get('from'))
  const prefs = useFoodPrefs()
  const user = useFoodUser()
  const S = useStore(s => s.S)
  const today = todayISO()
  const year = Number(today.slice(0, 4))
  const ci = useQuery(trpc.food.checkIn.get.queryOptions({ date: today })).data
  const tg = useQuery(targetsQuery(today)).data

  const { p, kg, perKg, bmr, factor, term, pace, measured, targets, proteinPerKg } = numbersOf(user, S, ci, tg, year)

  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Back')} title={t('How your numbers are calculated')} />
      <p className="muted fnum-intro">
        {t('No black box. These are the rules behind your targets, filled in with your own numbers.')}
      </p>
      {prefs.energyUnit === 'kj' && (
        <p className="muted small fnum-intro">
          {t('The maths is in kcal, as the formulas are. One kcal is 4.184 kJ.')}
        </p>
      )}

      <RestingSection p={p} kg={kg} bmr={bmr} term={term} year={year} />

      <NormalDaySection bmr={bmr} factor={factor} measured={measured} />

      <Section title={t('Food and weight')}>
        <Block
          formula={t(
            'Once a week what you ate is held against what your weight did: eaten minus burned, over seven days, divided by 7,700 kcal, is the change the scale should show. Your burn is taken from before those weeks, or it would always seem to fit.'
          )}
        />
        <Block
          formula={t(
            'The trend follows a tenth of the way to each weigh-in, so water does not move it much. A day counts when nothing is missing from it, and a week with four such days and two weigh-ins. The answer looks at the last four weeks: within 0.15 kg a week is a match, more than 0.3 kg is not.'
          )}
        />
        <Row
          icon="scale"
          title={t('Food and weight')}
          accessory="chevron"
          onClick={() => void nav('/stats/food-weight')}
        />
      </Section>

      <GoalSection pace={pace} />

      <MacroSection perKg={perKg} kg={kg} proteinPerKg={proteinPerKg} targets={targets} />

      <Section title={t('Training')}>
        <Block
          formula={t(
            'Workout calories are never added to your target. Your measured burn already contains them, so eating them back would count them twice. Training days can get more and rest days less; the week stays the same.'
          )}
        />
      </Section>

      <Section title={t('Vitamins and minerals')}>
        <Block
          formula={t(
            'Compared with the reference intakes for your sex and age (14 to 18, 19 to 50, 51 to 70, over 70). Under 70 % counts as low, and when too few of your foods state a nutrient the report says so instead of calling it low. You can set your own reference for any of them.'
          )}
        />
        <Row
          icon="chart"
          title={t('Vitamins and minerals')}
          accessory="chevron"
          onClick={() => nav('/food/nutrients')}
        />
      </Section>

      <SourcesSection />
    </div>
  )
}
