// A food barcode (nutrition's scan page, root docs/WAVE3.md step 3 area 3): /food/barcode/:code
// looks the code up (nutrition's catalogue, then Open Food Facts, on the server) and shows the
// product with its Nutri-Score and NOVA, ready to log. A code nobody knows can be added from its
// label (OwnFood.tsx, which comes back here to log it). In the app the code comes from the scanner (lib/food-scan.ts); on the
// web, and whenever a scan will not read, it is typed. /food/barcode alone is the typed field.
import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useFood, dayState } from '../store/useFood.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '../lib/i18n.ts'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { canonicalBarcode, digitsOnly, formatOf } from '../lib/food-barcode.ts'
import { barcodePath, canScan, scanFoodBarcode } from '../lib/food-scan.ts'
import { lookupBarcode } from '../lib/food-api.ts'
import { ProductCard, logProduct } from '../components/FoodProductCard.tsx'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import type { BarcodeLookup } from '../types/food.ts'
import { foodToday } from '../lib/food-prefs.ts'
import './food.css'
import './food-barcode.css'

type State =
  | { kind: 'idle' }
  | { kind: 'looking' }
  | { kind: 'invalid' }
  | { kind: 'done'; r: BarcodeLookup }
  | { kind: 'error'; message: string }

export default function FoodBarcode() {
  const nav = useNavigate()
  const { code: raw } = useParams()
  const [params] = useSearchParams()
  const today = foodToday()
  const date = dayFrom(params.get('date'), today)
  const mealParam = params.get('meal')
  const format = formatOf(params.get('format'))
  const { day } = useFood(dayState(date))
  const food = useFood()
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [typed, setTyped] = useState('')
  const [scanning, setScanning] = useState(false)
  const [tries, setTries] = useState(0)
  const code = raw ? canonicalBarcode(raw, format) : null
  const ctx = { date: params.get('date'), meal: mealParam }
  const addPath = '/food/add?' + new URLSearchParams({ date, ...(mealParam ? { meal: mealParam } : {}) }).toString()
  const dayPath = date === today ? '/food' : `/food?date=${date}`

  useEffect(() => {
    if (!day) food.load(date)
  }, [date]) // the meals to log into
  useEffect(() => {
    if (!raw) {
      setState({ kind: 'idle' })
      return
    }
    if (!code) {
      setState({ kind: 'invalid' })
      return
    }
    let live = true
    setState({ kind: 'looking' })
    lookupBarcode(code, format).then(
      r => {
        if (live) setState(r.status === 'invalid' ? { kind: 'invalid' } : { kind: 'done', r })
      },
      e => {
        if (live) setState({ kind: 'error', message: (e as Error).message })
      }
    )
    return () => {
      live = false
    }
  }, [raw, tries])

  const open = (c: string, f?: string) => nav(barcodePath(c, { ...ctx, format: f }), { replace: !!raw })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const d = digitsOnly(typed)
    if (d) {
      setTyped('')
      open(d)
    }
  }
  const scan = async () => {
    setScanning(true)
    try {
      const s = await scanFoodBarcode()
      if (s) open(s.code, s.format)
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    } finally {
      setScanning(false)
    }
  }
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const log = () => {
    if (state.kind !== 'done' || (state.r.status !== 'found' && state.r.status !== 'found_transient')) return
    logProduct(state.r.food, {
      date,
      meal: mealFor(meals, mealParam, new Date().getHours()),
      meals,
      done: () => nav(dayPath, { replace: true })
    })
  }
  const r = state.kind === 'done' ? state.r : null

  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back={addPath}
          onClick={() => nav(addPath)}
          aria-label={t('Add food')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Barcode')}</h1>
          {code && <div className="sub">{code}</div>}
        </div>
      </div>

      {state.kind === 'looking' && (
        <div className="muted food-looking" role="status">
          {t('Looking up {0}', code ?? '')}
        </div>
      )}
      {state.kind === 'invalid' && (
        <div className="muted small food-note" role="alert">
          {t('That is not a valid barcode. Check the digits and try again.')}
        </div>
      )}
      {state.kind === 'error' && (
        <div className="food-note" role="alert">
          <div className="muted small">{state.message}</div>
          <Button size="sm" variant="tinted" onClick={() => setTries(n => n + 1)}>
            {t('Try again')}
          </Button>
        </div>
      )}
      {r && (r.status === 'found' || r.status === 'found_transient') && <ProductCard food={r.food} onLog={log} />}
      {r?.status === 'not_found' && (
        <EmptyState
          icon="barcode"
          title={t('No product has the barcode {0} yet.', r.barcode)}
          text={
            r.providerErrors.length
              ? t('Open Food Facts could not be reached, so it may still know it. Try again, or add it from its label.')
              : t('Add it from its label, and the next scan finds it.')
          }
        >
          <div className="food-bc-acts">
            <Button
              variant="primary"
              icon="plus"
              onClick={() =>
                nav(
                  '/food/foods/new?' +
                    new URLSearchParams({
                      barcode: r.barcode,
                      date,
                      ...(mealParam ? { meal: mealParam } : {})
                    }).toString()
                )
              }
            >
              {t('Add this product')}
            </Button>
            {r.providerErrors.length > 0 && (
              <Button variant="tinted" onClick={() => setTries(n => n + 1)}>
                {t('Try again')}
              </Button>
            )}
            <Button variant="tinted" icon="magnifier" onClick={() => nav(addPath)}>
              {t('Search by name')}
            </Button>
          </div>
        </EmptyState>
      )}

      {state.kind !== 'looking' && (
        <>
          {raw && <h2 className="sect-t food-bc-next">{t('Another barcode')}</h2>}
          {canScan() && (
            <Button
              variant={raw ? 'tinted' : 'primary'}
              icon="barcode"
              disabled={scanning}
              onClick={scan}
              style={{ marginBottom: 12 }}
            >
              {t('Scan a barcode')}
            </Button>
          )}
          <form className="food-bc-form" onSubmit={submit}>
            <input
              className="input"
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="search"
              value={typed}
              autoFocus={!raw && !canScan()}
              onChange={e => setTyped(e.target.value.replace(/[^\d\s-]/g, ''))}
              placeholder={t('Type the barcode')}
              aria-label={t('Type the barcode')}
            />
            <Button type="submit" size="sm" variant="tinted" disabled={!digitsOnly(typed)}>
              {t('Look up')}
            </Button>
          </form>
        </>
      )}
    </div>
  )
}
