// The meal plan (nutrition's Settings, Meals, Meal plan; root docs/WAVE3.md step 3, area 7): saved
// meals on certain weekdays. Each waits in its meal on the Food tab on its days until it is eaten,
// and one tap on its circle logs it. Every change is saved at once, in nutrition's mealPlan setting.
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { patchSettings, useDiaryDay } from '../store/useFood.ts'
import { useSavedMeals, userQuery } from '../lib/food-queries.ts'
import { t } from '@forklift/core/i18n'
import { DAYS, fmtNum } from '@forklift/core/format'
import { energyText, mealLabel } from '../lib/food-labels.ts'
import { MAX_PLAN, newPlanId, sameDays } from '../lib/food-plan.ts'
import { DayChips, WEEK } from '../components/FoodPlan.tsx'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, MenuButton, Section } from '../components/ui.tsx'
import type { MealPlanItem } from '@forklift/contract/food/types'
import { foodToday } from '@forklift/core/food-prefs'
import './food.css'
import './food-numbers.css'

const toast = (msg: string) => useUI.getState().toast(msg)

/** "every day", "Monday to Friday", "weekends", or the days: "Mo, We, Fr". */
function daysText(d: number[]): string {
  if (d.length === 7) return t('every day')
  if (sameDays(d, [1, 2, 3, 4, 5])) return t('Monday to Friday')
  if (sameDays(d, [0, 6])) return t('weekends')
  return WEEK.filter(x => d.includes(x))
    .map(x => t(DAYS[x]))
    .join(', ')
}

/** A choice with its name in front: "Meal  Breakfast ⌄". */
function Pick({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fnum-pick">
      <span className="muted small">{label}</span>
      {children}
    </div>
  )
}

export default function FoodMealPlan() {
  const nav = useNavigate()
  const today = foodToday()
  const day = useDiaryDay(today)
  const userQ = useQuery(userQuery())
  const savedQ = useSavedMeals()
  const user = userQ.data
  const saved = savedQ.data
  const error = (!user && userQ.error) || (!saved && savedQ.error)
  const [mealId, setMealId] = useState('')
  const [slot, setSlot] = useState('')
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const plan = user?.settings.mealPlan ?? []
  const slots = (day?.meals ?? []).map(m => ({ value: m.id, label: mealLabel(m) }))
  const slotName = (id: string) => slots.find(s => s.value === id)?.label ?? id
  const pick = mealId || saved?.[0]?.id || ''
  const into = slot || slots[0]?.value || ''
  const save = async (next: MealPlanItem[]) => {
    try {
      await patchSettings({ mealPlan: next })
    } catch (e) {
      toast((e as Error).message)
    }
  }
  const set = (id: string, change: Partial<MealPlanItem>) =>
    void save(plan.map(p => (p.id === id ? { ...p, ...change } : p)))
  // lines whose saved meal is gone (deleted from the add screen) are left out
  const lines = plan.flatMap(p => {
    const m = saved?.find(x => x.id === p.mealId)
    return m || !saved ? [{ p, m }] : []
  })

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back="/food" onClick={() => nav('/food')} aria-label={t('Food')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Meal plan')}</h1>
        </div>
      </div>
      {error && <div className="card food-error">{error.message}</div>}
      {(!user || !saved) && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {user && saved && (
        <>
          {lines.length > 0 && (
            <Section
              footer={t(
                'Each meal waits in its place on the Food tab on its days. Eaten it? Tap the circle and it is logged.'
              )}
            >
              {lines.map(({ p, m }) => (
                <div key={p.id} className="lrow fnum-plan-line">
                  <div className="fnum-plan-top">
                    <span className="lrow-m">
                      <span className="lrow-t">{m?.name ?? '…'}</span>
                      <span className="lrow-s">
                        {[
                          slotName(p.slot),
                          daysText(p.days),
                          typeof m?.totals.totals.energy === 'number' ? energyText(m.totals.totals.energy) : null
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="iconbtn"
                      aria-label={t('Remove {0} from the plan', m?.name ?? '')}
                      onClick={() => void save(plan.filter(x => x.id !== p.id))}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                  {slots.length > 0 && (
                    <Pick label={t('Meal')}>
                      <MenuButton
                        title={t('Meal')}
                        value={p.slot}
                        options={slots}
                        onChange={v => set(p.id, { slot: v })}
                      />
                    </Pick>
                  )}
                  <DayChips days={p.days} onChange={d => set(p.id, { days: d })} label={t('Days')} />
                </div>
              ))}
            </Section>
          )}

          <Section title={t('Add to the plan')}>
            {!saved.length ? (
              <EmptyState
                icon="calendar"
                title={t('No saved meals yet')}
                text={t('On the Food tab, open a meal with ⋯ and plan it from there.')}
              />
            ) : (
              <div className="lrow fnum-plan-line">
                <Pick label={t('Saved meal')}>
                  <MenuButton
                    title={t('Saved meal')}
                    value={pick}
                    options={saved.map(m => ({ value: m.id, label: m.name }))}
                    onChange={setMealId}
                  />
                </Pick>
                {slots.length > 0 && (
                  <Pick label={t('Meal')}>
                    <MenuButton title={t('Meal')} value={into} options={slots} onChange={setSlot} />
                  </Pick>
                )}
                <DayChips days={days} onChange={setDays} label={t('Days')} />
                <Button
                  variant="tinted"
                  icon="plus"
                  disabled={!pick || !into || plan.length >= MAX_PLAN}
                  onClick={() => void save([...plan, { id: newPlanId(), mealId: pick, slot: into, days }])}
                >
                  {t('Add for {0}', daysText(days))}
                </Button>
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  )
}
