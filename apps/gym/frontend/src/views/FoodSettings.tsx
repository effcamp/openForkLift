// Settings → Food (root docs/WAVE3.md step 3, area 9): the meals of a food day and their names,
// kcal or kJ, metric or imperial amounts, the hour a food day starts, and the food export. Ported
// from nutrition's settings pages (Meals, General, Data). The settings live on nutrition's user
// (PATCH /api/nutrition/v1/me), so every device gets them; the food screens follow them through
// lib/food-prefs.ts.
import { useEffect, useState } from 'react'
import { useFood, useFoodPrefs } from '../store/useFood.ts'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.ts'
import { apiBlob } from '../lib/api.ts'
import { MOBILE, shareExport } from '../lib/mobile.ts'
import { exportPath } from '../lib/food-api.ts'
import { mealLabel } from '../lib/food-labels.ts'
import {
  DAY_START_HOURS,
  MAX_MEALS,
  MEAL_NAME_MAX,
  foodToday,
  mealsChanged,
  mealsToSave,
  newMealId,
  type EnergyUnit,
  type MealSlot,
  type UnitSystem
} from '../lib/food-prefs.ts'
import Icon from '../components/Icon.tsx'
import { Button, Row, Section, Segmented, SelectRow, TextField } from '../components/ui.tsx'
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
      const user = await useFood.getState().patchMe({ settings: { mealSlots: next } })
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
  const user = useFood(s => s.user)
  const prefs = useFoodPrefs()
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState<string | null>(null)
  useEffect(() => {
    useFood
      .getState()
      .loadUser()
      .then(
        () => setError(null),
        e => setError(errText(e))
      )
  }, [])
  const patch = async (body: Parameters<ReturnType<typeof useFood.getState>['patchMe']>[0]) => {
    try {
      await useFood.getState().patchMe(body)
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
        <Row icon="info" iconTint="var(--grey)" title={error} />
        <div className="lrow">
          <Button
            size="sm"
            icon="reset"
            onClick={() => {
              setError(null)
              useFood
                .getState()
                .loadUser()
                .catch(e => setError(errText(e)))
            }}
          >
            {t('Try again')}
          </Button>
        </div>
      </Section>
    ) : (
      <div className="muted food-loading">{t('Loading…')}</div>
    )

  return (
    <>
      <Meals key={JSON.stringify(user.settings.mealSlots ?? [])} saved={user.settings.mealSlots ?? []} />

      <Section title={t('Units')} footer={t('Body weight follows the weight unit in Units & language.')}>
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
