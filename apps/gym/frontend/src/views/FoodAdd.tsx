// Adding a food to the diary: search nutrition's catalogue (its ranking runs on the server), or
// pick from what was eaten lately, which starts at the portion logged last time. A food opens the
// amount sheet; logging it goes back to the day.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.js'
import { useFood, dayState } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { fmtNum, todayISO } from '../lib/format.js'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { basisOf, defaultAmount, nutrientsFor, amountLabel } from '../lib/food-amount.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { recentFoods, searchFoods } from '../lib/food-api.ts'
import { foodAmountSheet } from '../components/FoodAmountSheet.tsx'
import { barcodePath, canScan, scanFoodBarcode } from '../lib/food-scan.ts'
import { EmptyState, Icon, SearchField } from '../components/typed.ts'
import type { Food } from '../types/food.ts'
import './food.css'

// Typing pauses this long before the search goes out.
const SEARCH_DELAY_MS = 250

function FoodRow({ f, onPick }: { f: Food; onPick: (f: Food) => void }) {
  const b = basisOf(f)
  const start = f.last ?? defaultAmount(b)
  const kcal = nutrientsFor(b, start.amount, start.unit)?.energy
  return <button type="button" className="lrow tap food-entry" onClick={() => onPick(f)}>
    <span className="lrow-m">
      <span className="lrow-t">{f.name}</span>
      <span className="lrow-s">{[f.brand, amountLabel(b, start.amount, start.unit, fmtNum)].filter(Boolean).join(' · ')}</span>
    </span>
    <span className="lrow-v">{typeof kcal === 'number' ? fmtNum(Math.round(kcal)) : '–'}</span>
  </button>
}

export default function FoodAdd() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const { day } = useFood(dayState(date))
  const food = useFood()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Food[] | null>(null)
  const [recent, setRecent] = useState<Food[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const asked = useRef(0)
  const back = date === today ? '/food' : `/food?date=${date}`

  useEffect(() => { if (!day) food.load(date) }, [date])   // the meals to log into
  useEffect(() => { recentFoods().then(setRecent, e => setError((e as Error).message)) }, [])
  useEffect(() => {
    const query = q.trim()
    if (!query) { setResults(null); setBusy(false); return }
    const n = ++asked.current
    setBusy(true)
    const timer = setTimeout(() => {
      searchFoods(query).then(r => { if (n === asked.current) { setResults(r.items); setError(null) } },
        e => { if (n === asked.current) setError((e as Error).message) })
        .finally(() => { if (n === asked.current) setBusy(false) })
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [q])

  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const pick = (f: Food) => {
    const b = basisOf(f)
    const start = f.last ?? defaultAmount(b)
    const meal = mealFor(meals, params.get('meal'), new Date().getHours())
    foodAmountSheet({
      name: f.name, brand: f.brand, basis: b, amount: start.amount, unit: start.unit, meal, meals, action: t('Log'),
      onSave: async c => {
        await food.add({ date, mealSlot: c.meal, foodId: f.id, amount: c.amount, unit: c.unit, sourceKind: f.last ? 'recent' : 'search' })
        const m = meals.find(x => x.id === c.meal)
        useUI.getState().toast(m ? t('Added to {0}', mealLabel(m)) : t('Added'))
        nav(back, { replace: true })
      },
    })
  }

  // The barcode: scanned in the app, typed on the web (views/FoodBarcode.tsx).
  const barcode = async () => {
    const ctx = { date: params.get('date'), meal: params.get('meal') }
    if (!canScan()) { nav(barcodePath(null, ctx)); return }
    try {
      const s = await scanFoodBarcode()
      if (s) nav(barcodePath(s.code, { ...ctx, format: s.format }))
    } catch (e) {
      // a scanner that will not start still leaves typing the code
      useUI.getState().toast((e as Error).message)
      nav(barcodePath(null, ctx))
    }
  }

  const list = q.trim() ? results : recent
  return <div className="narrow food">
    <div className="hdr">
      <button type="button" className="iconbtn" data-back={back} onClick={() => nav(back)} aria-label={t('Food')}><Icon name="chevronLeft" /></button>
      <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Add food')}</h1></div>
      <button type="button" className="iconbtn" onClick={barcode} aria-label={t('Scan a barcode')}><Icon name="barcode" /></button>
    </div>
    <SearchField value={q} onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)} onClear={() => setQ('')}
      placeholder={t('Search foods')} aria-label={t('Search foods')} autoFocus enterKeyHint="search" />
    <div style={{ height: 12 }} />
    {error && <div className="muted small food-note">{error}</div>}
    {!q.trim() && !!recent?.length && <h2 className="sect-t">{t('Recent')}</h2>}
    {list && list.length > 0 && <div className="sect-b">{list.map(f => <FoodRow key={f.id} f={f} onPick={pick} />)}</div>}
    {q.trim() && results && results.length === 0 && !busy && <EmptyState icon="magnifier" title={t('No foods found')} text={t('Try fewer or other words.')} />}
    {!q.trim() && recent && recent.length === 0 && <div className="muted small food-note">{t('Search for a food to log it. What you log shows up here next time.')}</div>}
  </div>
}
