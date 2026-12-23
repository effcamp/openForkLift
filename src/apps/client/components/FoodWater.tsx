// Water on the diary day (nutrition's water card and DrinkSheet): progress toward the water target
// set on the targets screen, a glass or a bottle of water in one tap, any other drink from the
// sheet. A drink is a diary entry in the Drinks slot (lib/drinks.ts), so the day's Drinks list
// shows it and a tap there changes or deletes it.
import { useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { diary, useFoodPrefs } from '../store/useFood.ts'
import { glassesMl, mlFrom, volumeIn } from '@forklift/core/food-prefs'
import { energyNum, energyUnitLabel, volumeText, volumeUnitLabel } from '../lib/food-labels.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import {
  DRINKS,
  QUICK_WATER,
  drinkEntry,
  drinkNutrients,
  isPlain,
  sizeFor,
  thirdOf,
  waterProgress,
  type DrinkKind
} from '../lib/drinks.ts'
import { drinkName } from '../lib/supplement-labels.ts'
import Icon from './Icon.tsx'
import { Button, NumberField } from './ui.tsx'
import type { DiaryDay, DiaryEntry } from '@forklift/contract/food/types'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

/** Logs a drink and says so, with Undo. */
async function logDrink(d: DrinkKind, ml: number, date: string): Promise<void> {
  const name = drinkName(d.id)
  const entry: DiaryEntry = await diary.add(drinkEntry(d, ml, date, name, t('Typical values per 100 ml, an estimate')))
  toast(t('{0}: {1} logged', name, volumeText(ml)), {
    action: t('Undo'),
    onAction: () => {
      diary.remove(entry).catch(err => toast((err as Error).message))
    }
  })
}

function DrinkSheet({ date, close }: { date: string; close: () => void }) {
  const [kind, setKind] = useState<DrinkKind>(DRINKS[0]!)
  // kept in ml; typed in ml or fl oz, as the settings say
  const system = useFoodPrefs().unitSystem
  const [ml, setMl] = useState<number | null>(glassesMl(system)[0])
  const [busy, setBusy] = useState(false)
  const n = ml ? drinkNutrients(kind, ml) : {}
  const third = thirdOf(kind)
  const log = async () => {
    if (!ml) return
    setBusy(true)
    try {
      await logDrink(kind, ml, date)
      close()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const num = (v: number | undefined, d = 0) => (v == null ? '0' : fmtNum(d ? Math.round(v * 10) / 10 : Math.round(v)))
  return (
    <div className="food-drink">
      <h3>{t('Add a drink')}</h3>
      <div className="chips food-chips" role="radiogroup" aria-label={t('Drink')}>
        {DRINKS.map(d => (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={d.id === kind.id}
            className={'chip nocap' + (d.id === kind.id ? ' on' : '')}
            onClick={() => {
              setKind(d)
              setMl(sizeFor(d, ml))
            }}
          >
            {drinkName(d.id)}
          </button>
        ))}
      </div>
      <div className="muted small food-amount-h">{t('How much')}</div>
      <div className="chips food-chips" role="group" aria-label={t('How much')}>
        {kind.sizes.map(s => (
          <button
            key={s}
            type="button"
            className={'chip nocap' + (ml === s ? ' on' : '')}
            aria-pressed={ml === s}
            onClick={() => setMl(s)}
          >
            {volumeText(s)}
          </button>
        ))}
      </div>
      <div className="food-amount-row">
        <NumberField
          className="food-amount-n"
          value={ml == null ? null : volumeIn(ml, system)}
          nullable
          onChange={v => setMl(v == null ? null : Math.max(0, mlFrom(v, system)))}
          aria-label={t('Amount')}
        />
        <span>{volumeUnitLabel()}</span>
      </div>
      {!isPlain(kind) && (
        <>
          <div className="food-amount-macros food-drink-macros">
            <div>
              <b>{n.energy == null ? '0' : energyNum(n.energy)}</b>
              <span className="muted small">{energyUnitLabel()}</span>
            </div>
            <div>
              <b>{num(n.sugars, 1)} g</b>
              <span className="muted small">{t('Sugars')}</span>
            </div>
            {third && (
              <div>
                <b>
                  {num(n[third], 1)} {third === 'caffeine' ? 'mg' : 'g'}
                </b>
                <span className="muted small">{third === 'caffeine' ? t('Caffeine') : t('Alcohol')}</span>
              </div>
            )}
          </div>
          <p className="muted small">
            {t('Typical values, logged as an estimate. For exact ones, search for the product.')}
          </p>
        </>
      )}
      <div style={{ height: 12 }} />
      <Button variant="primary" icon="glass" onClick={log} disabled={busy || !ml}>
        {t('Log {0}', volumeText(ml ?? 0))}
      </Button>
    </div>
  )
}

export function drinkSheet(date: string): void {
  useUI.getState().openSheet((close: () => void) => <DrinkSheet date={date} close={close} />)
}

interface WaterCardProps {
  day: DiaryDay
  date: string
  goal: number | null | undefined
  /** False on a day the server never answered for: this is only what waits here, so nothing is "to go". */
  read?: boolean
}
/** Water today: progress toward the goal, a glass or a bottle in one tap, any other drink in the sheet. */
export function WaterCard({ day, date, goal, read = true }: WaterCardProps) {
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)
  const system = useFoodPrefs().unitSystem
  const p = waterProgress(day.drinks.ml, goal)
  const v = (ml: number) => fmtNum(volumeIn(ml, system))
  const quick = async (ml: number) => {
    setBusy(true)
    try {
      await logDrink(DRINKS[0]!, ml, date)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card food-water" aria-labelledby="food-water-h">
      <div className="pbar-t">
        <span id="food-water-h" className="food-water-t">
          <Icon name="glass" />
          {t('Water')}
        </span>
        <span className="pbar-n">
          {v(p.ml)}
          {p.goal != null ? ' / ' + v(p.goal) : ''} {volumeUnitLabel()}
        </span>
      </div>
      {p.share != null && (
        <span
          className="pbar"
          role="progressbar"
          aria-label={t('Water')}
          aria-valuemin={0}
          aria-valuemax={p.goal!}
          aria-valuenow={Math.min(p.ml, p.goal!)}
        >
          <i style={{ '--p': p.share } as CSSProperties} />
        </span>
      )}
      <div className="muted small food-note">
        {!read
          ? t('Only what waits here to be sent. The rest shows once the server answers.')
          : p.goal == null
            ? t('No water goal yet.')
            : p.done
              ? t('Goal reached')
              : t('{0} to go', volumeText(p.left!))}
        {day.drinks.mealMl > 0 && <> {t('{0} of it with meals.', volumeText(day.drinks.mealMl))}</>}
      </div>
      <div className="food-actions">
        {(system === 'imperial' ? glassesMl(system) : QUICK_WATER).map(ml => (
          <Button key={ml} size="sm" variant="tinted" icon="plus" disabled={busy} onClick={() => quick(ml)}>
            {volumeText(ml)}
          </Button>
        ))}
        <Button size="sm" icon="glass" onClick={() => drinkSheet(date)}>
          {t('Other drink')}
        </Button>
      </div>
      {read && p.goal == null && (
        <Button size="sm" variant="ghost" icon="target" onClick={() => nav('/food/targets')}>
          {t('Set a water goal')}
        </Button>
      )}
    </section>
  )
}
