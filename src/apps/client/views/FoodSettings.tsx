// Settings → Food: the meals of a food day and their names,
// kcal or kJ, metric or imperial amounts, the hour a food day starts, and the food export. Ported
// from nutrition's settings pages (Meals, General, Data). The settings live on nutrition's user
// (`food.me.update`), so every device gets them; the food screens follow them through
// core/food-prefs.ts.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { patchMe, useFoodPrefs } from '../store/useFood.ts'
import { userQuery } from '../lib/food-queries.ts'
import { useUI } from '../store/useUI.ts'
import { useStore } from '../store/useStore.ts'
import type { State } from '@forklift/core/model'
import { t } from '@forklift/core/i18n'
import { apiBlob } from '../lib/api.ts'
import { MOBILE, shareExport } from '../lib/mobile.ts'
import { exportPath } from '../lib/backup-food.ts'
import { mealLabel } from '../lib/food-labels.ts'
import {
  DAY_START_HOURS,
  MAX_MEALS,
  MEAL_NAME_MAX,
  foodToday,
  isProteinMeal,
  mealsChanged,
  mealsToSave,
  newMealId,
  type EnergyUnit,
  type MealSlot,
  type UnitSystem
} from '@forklift/core/food-prefs'
import Icon from '../components/Icon.tsx'
import { Button, Row, Section, Segmented, SelectRow, Switch, TextField } from '../components/ui.tsx'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)
const errText = (e: unknown) => (e as Error).message

/** "Midnight", "04:00". */
export const dayStartText = (h: number): string => (h === 0 ? t('Midnight') : `${String(h).padStart(2, '0')}:00`)

function Meals({ saved }: { saved: MealSlot[] }) {
  const [slots, setSlots] = useState<MealSlot[]>(() => saved.map(s => ({ ...s, name: mealLabel(s) })))
  const [busy, setBusy] = useState(false)
  const next = mealsToSave(slots, saved, mealLabel)
  const changed = mealsChanged(slots, saved, mealLabel)
  const rename = (i: number, name: string) => setSlots(x => x.map((s, j) => (j === i ? { ...s, name } : s)))
  const move = (i: number, by: number) =>
    setSlots(x => {
      const out = [...x]
      const [s] = out.splice(i, 1)
      out.splice(i + by, 0, s!)
      return out
    })
  const save = async () => {
    if (!next) return
    setBusy(true)
    try {
      const user = await patchMe({ settings: { mealSlots: next } })
      setSlots((user.settings.mealSlots ?? next).map(s => ({ ...s, name: mealLabel(s) })))
      toast(t('Saved'))
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section
      title={t('Meals')}
      footer={t(
        'The meals of a food day, in this order. Removing one keeps what was logged in it: those days still show it.'
      )}
    >
      {slots.map((s, i) => (
        <div key={s.id} className="lrow food-slot">
          <TextField
            className="food-slot-in"
            value={s.name}
            maxLength={MEAL_NAME_MAX}
            onChange={e => rename(i, e.target.value)}
            aria-label={t('Name of meal {0}', i + 1)}
          />
          <button
            type="button"
            className="iconbtn"
            disabled={i === 0}
            aria-label={t('Move {0} up', s.name)}
            onClick={() => move(i, -1)}
          >
            <Icon name="chevronUp" />
          </button>
          <button
            type="button"
            className="iconbtn"
            disabled={i === slots.length - 1}
            aria-label={t('Move {0} down', s.name)}
            onClick={() => move(i, 1)}
          >
            <Icon name="chevronDown" />
          </button>
          <button
            type="button"
            className="iconbtn food-danger"
            disabled={slots.length <= 1}
            aria-label={t('Remove {0}', s.name)}
            onClick={() => setSlots(x => x.filter((_, j) => j !== i))}
          >
            <Icon name="trash" />
          </button>
        </div>
      ))}
      {slots.length < MAX_MEALS && (
        <Row
          icon="plus"
          iconTint="var(--acc)"
          title={t('Add a meal')}
          onClick={() => setSlots(x => [...x, { id: newMealId(x), name: '' }])}
        />
      )}
      {changed && (
        <div className="lrow food-slot-save">
          <Button size="sm" variant="primary" disabled={busy || !next} onClick={() => void save()}>
            {t('Save meals')}
          </Button>
          <Button
            size="sm"
            variant="plain"
            disabled={busy}
            onClick={() => setSlots(saved.map(s => ({ ...s, name: mealLabel(s) })))}
          >
            {t('Cancel')}
          </Button>
        </div>
      )}
    </Section>
  )
}

/** Which meals make up the protein meals goal (lib/food-training.ts), saved at once. */
function ProteinMealChoices({ saved }: { saved: MealSlot[] }) {
  const [busy, setBusy] = useState(false)
  const choose = async (id: string, on: boolean) => {
    setBusy(true)
    try {
      // only this meal's choice is sent: the server keeps the others as they are
      await patchMe({
        settings: {
          mealSlots: saved.map(s => ({ id: s.id, name: s.name, ...(s.id === id ? { proteinMeal: on } : {}) }))
        }
      })
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section
      title={t('Counts as a protein meal')}
      footer={t(
        'The protein meals goal is the number of meals switched on, at most four. A meal that is off still fills a dot when it has enough protein.'
      )}
    >
      {saved.map(s => (
        <Row key={s.id} title={mealLabel(s)}>
          <Switch
            aria-label={t('{0} counts as a protein meal', mealLabel(s))}
            checked={isProteinMeal(s)}
            disabled={busy}
            onChange={v => void choose(s.id, v)}
          />
        </Row>
      ))}
    </Section>
  )
}

/** Downloads an export: the share sheet on the phone, a download in the browser. */
async function saveExport(kind: 'json' | 'diary' | 'intakes'): Promise<void> {
  const day = foodToday()
  const name =
    kind === 'json'
      ? `forklift-food-${day}.json`
      : `forklift-food-${kind === 'diary' ? 'diary' : 'supplements'}-${day}.csv`
  const blob = await apiBlob(exportPath(kind))
  if (MOBILE) {
    await shareExport(await blob.text(), name)
    return
  }
  const typed = new Blob([blob], { type: kind === 'json' ? 'application/json' : 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(typed)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

export default function FoodSettings() {
  const { data: user, error, refetch } = useQuery({ ...userQuery(), staleTime: 0 })
  const prefs = useFoodPrefs()
  const showWater = useStore(s => s.S.showWater !== false)
  const showFits = useStore(s => s.S.showFits !== false)
  const foldMeals = useStore(s => s.S.foldMeals !== false)
  const [exporting, setExporting] = useState<string | null>(null)
  const patch = async (body: Parameters<typeof patchMe>[0]) => {
    try {
      await patchMe(body)
    } catch (e) {
      toast(errText(e))
    }
  }
  const download = async (kind: 'json' | 'diary' | 'intakes') => {
    setExporting(kind)
    try {
      await saveExport(kind)
    } catch (e) {
      toast(errText(e))
    } finally {
      setExporting(null)
    }
  }

  if (!user)
    return error ? (
      <Section>
        <Row icon="info" iconTint="var(--grey)" title={error.message} />
        <div className="lrow">
          <Button size="sm" icon="reset" onClick={() => void refetch()}>
            {t('Try again')}
          </Button>
        </div>
      </Section>
    ) : (
      <div className="muted food-loading">{t('Loading…')}</div>
    )
  const slots = user.settings.mealSlots ?? []

  return (
    <>
      {/* the key leaves the protein choice out, so switching one keeps names being edited */}
      <Meals key={JSON.stringify(slots.map(s => [s.id, s.name]))} saved={slots} />
      <ProteinMealChoices saved={slots} />

      <Section title={t('Units')} footer={t('Body weight follows the weight unit in Settings, Units.')}>
        <Row icon="flame" iconTint="var(--orange)" title={t('Energy')}>
          <Segmented<EnergyUnit>
            options={[
              { value: 'kcal', label: 'kcal' },
              { value: 'kj', label: 'kJ' }
            ]}
            value={prefs.energyUnit}
            onChange={v => void patch({ energyUnit: v })}
          />
        </Row>
        <Row
          icon="scale"
          iconTint="var(--teal)"
          title={t('Food amounts')}
          subtitle={
            prefs.unitSystem === 'imperial'
              ? t('oz, fl oz, cups and spoons; height in feet and inches')
              : t('Grams and millilitres; height in cm')
          }
        >
          <Segmented<UnitSystem>
            options={[
              { value: 'metric', label: t('Metric') },
              { value: 'imperial', label: t('Imperial') }
            ]}
            value={prefs.unitSystem}
            onChange={v => void patch({ unitSystem: v })}
          />
        </Row>
      </Section>

      <Section
        footer={t(
          'With 04:00, a snack at 01:30 still counts for the evening before. Handy for late dinners and night shifts.'
        )}
      >
        <SelectRow<number>
          icon="moon"
          iconTint="var(--indigo)"
          title={t('A new food day starts at')}
          value={prefs.dayStartHour}
          options={DAY_START_HOURS.map(h => ({ value: h, label: dayStartText(h) }))}
          onChange={h => void patch({ settings: { dayStartHour: h } })}
        />
      </Section>

      {/* Water tracking can be put away: off hides the water card on Food and the water line on
        Home's food card. Drinks already logged and the water goal stay, so switching it back on
        shows them again. */}
      <Section footer={t('Off hides the water card on Food and the water line on Home. What you logged stays.')}>
        <Row icon="glass" iconTint="var(--blue)" title={t('Water tracking')}>
          <Switch
            aria-label={t('Water tracking')}
            checked={showWater}
            onChange={v =>
              useStore.getState().update((s: State) => {
                s.showWater = v
              })
            }
          />
        </Row>
      </Section>

      <Section
        footer={t(
          'Once you log a later meal, the ones before it collapse to one line on the diary, with the number of foods, the macros and the energy. Tap one to open it.'
        )}
      >
        <Row icon="list" iconTint="var(--orange)" title={t('Collapse earlier meals')}>
          <Switch
            aria-label={t('Collapse earlier meals')}
            checked={foldMeals}
            onChange={v =>
              useStore.getState().update((s: State) => {
                s.foldMeals = v
              })
            }
          />
        </Row>
      </Section>

      <Section
        footer={t(
          "Foods you often eat that fit what is left of today's calories and protein, at the end of the diary. One tap logs one."
        )}
      >
        <Row icon="sparkles" iconTint="var(--acc)" title={t('What fits now')}>
          <Switch
            aria-label={t('What fits now')}
            checked={showFits}
            onChange={v =>
              useStore.getState().update((s: State) => {
                s.showFits = v
              })
            }
          />
        </Row>
      </Section>

      <Section
        title={t('Export')}
        footer={t(
          'Your food data as a file: everything as JSON, or the diary and the supplements taken as a spreadsheet. Weigh-ins and measurements are in the backup under Data & backup.'
        )}
      >
        <Row
          icon="download"
          iconTint="var(--blue)"
          title={t('Everything (JSON)')}
          onClick={() => void download('json')}
          value={exporting === 'json' ? t('Loading…') : null}
        />
        <Row
          icon="download"
          iconTint="var(--green)"
          title={t('Diary (CSV)')}
          onClick={() => void download('diary')}
          value={exporting === 'diary' ? t('Loading…') : null}
        />
        <Row
          icon="download"
          iconTint="var(--green)"
          title={t('Supplements taken (CSV)')}
          onClick={() => void download('intakes')}
          value={exporting === 'intakes' ? t('Loading…') : null}
        />
      </Section>
    </>
  )
}
