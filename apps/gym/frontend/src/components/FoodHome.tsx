// Today's food on Home (FEATURES.md §11, "nutrition on Home"; root docs/WAVE3.md step 3, area 8):
// the diary's energy and macros against the day's targets, water against its goal, and the protein
// meals, read from the same day the Food tab shows (store/useFood.ts). The card opens the Food tab.
// Food lives on the server, so the card stays away in the demo and in the build without a network,
// and says nothing when the diary cannot be read.
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFood, useFoodPrefs, dayState } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { foodToday, volumeIn } from '../lib/food-prefs.ts'
import { DEMO } from '../lib/demo.js'
import { macroLines } from '../lib/food-day.ts'
import { energyNum, energyText, macroLabel, volumeUnitLabel } from '../lib/food-labels.ts'
import { waterProgress } from '../lib/drinks.ts'
import CardHeadJs from './CardHead.jsx'
import { Icon } from './typed.ts'
import { Bar, ProteinMeals } from './FoodTraining.tsx'
import type { JSX, ReactNode } from 'react'
import '../views/food.css'

const CardHead = CardHeadJs as unknown as (p: {
  icon?: string
  tint?: string
  title: ReactNode
  sub?: ReactNode
  action?: ReactNode
  open?: { onClick: () => void }
}) => JSX.Element

/** Whether this build and session can have the card at all. */
export const foodOnHome = (): boolean => !DEMO

export default function FoodHome() {
  const nav = useNavigate()
  // the food day, with the person's day start; energy and water in the units of Settings → Food
  const prefs = useFoodPrefs()
  const today = foodToday()
  const { day, targets } = useFood(dayState(today))
  const load = useFood(s => s.load)
  useEffect(() => {
    load(today)
  }, [today, load])
  // Home must never fall over on an answer it did not expect: then the card stays away.
  if (!day?.totals?.combined || !day.drinks || !Array.isArray(day.meals)) return null
  const lines = macroLines(day.totals.combined, targets)
  const [energy, ...macros] = lines
  const logged = day.totals.combined.count > 0 || day.drinks.ml > 0
  const kcal = energy!.value == null ? null : (energy!.atLeast ? '≥ ' : '') + energyNum(energy!.value)
  const sub = !logged
    ? t('Nothing logged yet')
    : energy!.target != null
      ? t('{0} of {1}', kcal ?? '0', energyText(energy!.target))
      : energyText(energy!.value ?? 0)
  const water = waterProgress(day.drinks.ml, targets?.water)
  return (
    <div className="card tap-host food-home">
      <CardHead
        icon="apple"
        tint="var(--green)"
        title={t('Food today')}
        sub={sub}
        open={{ onClick: () => nav('/food') }}
        action={<Icon name="chevronRight" className="chev" />}
      />
      {energy!.share != null && (
        <Bar share={energy!.share} label={t('Energy')} max={energy!.target!} now={energy!.value ?? 0} />
      )}
      {logged && (
        <div className="food-home-macros">
          {macros.map(l => (
            <div key={l.code} className={'food-home-m food-' + l.code + (l.over ? ' over' : '')}>
              <span className="muted small">{macroLabel(l.code)}</span>
              <b>
                {l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + fmtNum(Math.round(l.value))}
                {l.target != null ? <span className="muted"> / {fmtNum(Math.round(l.target))}</span> : null} g
              </b>
              {l.share != null && <Bar share={l.share} label={macroLabel(l.code)} max={l.target!} now={l.value ?? 0} />}
            </div>
          ))}
        </div>
      )}
      {(water.goal != null || water.ml > 0) && (
        <div className="food-home-water small">
          <Icon name="glass" />
          <span>{t('Water')}</span>
          <span className="muted">
            {fmtNum(volumeIn(water.ml, prefs.unitSystem))}
            {water.goal != null ? ' / ' + fmtNum(volumeIn(water.goal, prefs.unitSystem)) : ''} {volumeUnitLabel()}
          </span>
        </div>
      )}
      <ProteinMeals day={day} targets={targets} compact />
    </div>
  )
}
