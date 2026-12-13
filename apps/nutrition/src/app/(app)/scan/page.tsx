'use client'
// Barcode flow: scan or type -> local catalogue -> Open Food Facts (server side) -> log.
// Missing products lead to name search or the contribution form.
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { defaultMeal } from '@/components/AddSheet'
import { BarcodeScanner } from '@/components/BarcodeScanner'
import { FoodSheet, sheetFoodFromFood, type SheetFood } from '@/components/FoodSheet'
import Icon from '@/components/Icon'
import { Header } from '@/components/ui'
import { api, ApiError } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import { normalizeBarcode, type BarcodeFormat } from '@/lib/barcode'
import type { Food, Supplement } from '@/lib/client/types'

type State =
  | { kind: 'idle' }
  | { kind: 'looking'; code: string }
  | { kind: 'found'; food: SheetFood; origin: string; provider: string | null; code: string }
  | { kind: 'not_found'; code: string; errors: string[]; supplement: Supplement | null }
  | { kind: 'invalid'; code: string }
  | { kind: 'error'; code: string; message: string }

export default function ScanPage() {
  const { t, user } = useApp()
  const params = useSearchParams()
  const date = params.get('date') ?? localISO()
  const meal = params.get('meal') ?? defaultMeal(user.settings.mealSlots)
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [manual, setManual] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [rearm, setRearm] = useState(0)
  const again = () => {
    setState({ kind: 'idle' })
    setRearm((n) => n + 1)
  }
  const busy = useRef(false)

  const lookup = useCallback(
    async (raw: string, format?: BarcodeFormat) => {
      if (busy.current) return
      const n = normalizeBarcode(raw, format)
      if (!n) return setState({ kind: 'invalid', code: raw })
      busy.current = true
      setState({ kind: 'looking', code: n.canonical })
      const ctrl = new AbortController()
      const timeout = setTimeout(() => ctrl.abort(), 15000)
      try {
        const q = format && format !== 'unknown' ? `?format=${format}` : ''
        const r = await api<{ status: string; origin?: string; provider?: string | null; food: Food & { id: string | null } }>(`/api/v1/barcode/${encodeURIComponent(raw.replace(/\s/g, ''))}${q}`, { signal: ctrl.signal })
        const f = r.food
        const sheet = f.id ? sheetFoodFromFood(f as Food) : { ...sheetFoodFromFood({ ...f, id: '' } as Food), foodId: null }
        setState({ kind: 'found', food: sheet, origin: r.origin ?? 'provider', provider: r.provider ?? null, code: n.canonical })
        setSheetOpen(true)
      } catch (e) {
        const err = e as ApiError
        if ((e as Error).name === 'AbortError') setState({ kind: 'error', code: n.canonical, message: t('scan.providerError', { error: 'timeout' }) })
        else if (err.status === 404) {
          const supp = await api<{ supplement: Supplement }>(`/api/v1/supplements/barcode/${n.canonical}`).then((x) => x.supplement).catch(() => null)
          const details = err.details as { providerErrors?: string[] } | undefined
          setState({ kind: 'not_found', code: n.canonical, errors: details?.providerErrors ?? [], supplement: supp })
        } else if (err.status === 400) setState({ kind: 'invalid', code: raw })
        else setState({ kind: 'error', code: n.canonical, message: err.offline ? t('common.offline') : err.message })
      } finally {
        clearTimeout(timeout)
        busy.current = false
      }
    },
    [t],
  )

  const paused = state.kind === 'looking' || sheetOpen || state.kind === 'not_found'

  return (
    <>
      <Header title={t('scan.title')} back={{ label: t('common.back'), to: '/' }} />
      <BarcodeScanner onDetected={lookup} paused={paused} rearm={rearm} />
      <p className="small muted mb-4">{t('scan.permission')}</p>

      <form
        className="flex gap-2 mb-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (manual.trim()) void lookup(manual.trim())
        }}
      >
        <input className="field" inputMode="numeric" autoComplete="off" placeholder={t('scan.manual')} aria-label={t('scan.manual')} value={manual} onChange={(e) => setManual(e.target.value.replace(/[^\d\s]/g, ''))} />
        <button className="btn tinted sm" disabled={!manual.trim() || state.kind === 'looking'}>{t('scan.lookup')}</button>
      </form>

      <div aria-live="polite">
        {state.kind === 'looking' && (
          <div className="card flex items-center gap-3"><span className="skeleton w-6 h-6 rounded-full" /><span>{t('scan.searching', { code: state.code })}</span></div>
        )}
        {state.kind === 'invalid' && <div className="banner bad"><Icon name="warning" /><span>{t('scan.invalid')}</span></div>}
        {state.kind === 'error' && (
          <div className="banner bad">
            <Icon name="warning" />
            <div>
              {state.message}
              <div><button className="btn plain xs !px-0" onClick={() => lookup(state.code)}>{t('common.retry')}</button></div>
            </div>
          </div>
        )}
        {state.kind === 'found' && !sheetOpen && (
          <div className="card">
            <div className="small muted mb-1">{t('scan.found')} · {state.origin === 'local' ? t('scan.fromLocal') : t('scan.fromProvider', { provider: state.provider ?? '' })}</div>
            <div className="font-semibold mb-3">{state.food.name}</div>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn tinted" onClick={() => setSheetOpen(true)}>{t('food.log')}</button>
              <button className="btn" onClick={again}>{t('scan.again')}</button>
            </div>
          </div>
        )}
        {state.kind === 'not_found' && (
          <div className="card">
            <p className="font-semibold mb-1">{t('scan.notFound', { code: state.code })}</p>
            <p className="small muted mb-3">{t('scan.notFoundHint')}</p>
            {state.errors.length > 0 && <p className="small miss mb-3">{t('scan.providerError', { error: state.errors.join('; ') })}</p>}
            {state.supplement && (
              <Link className="btn tinted mb-2" href={`/supplements?product=${state.supplement.id}&log=1&date=${date}`}>
                <Icon name="pill" /> {state.supplement.name}
              </Link>
            )}
            <div className="grid gap-2">
              <Link className="btn tinted" href={`/contribute?barcode=${state.code}&date=${date}&meal=${meal}`}><Icon name="plusCircle" /> {t('add.contribute')}</Link>
              <Link className="btn" href={`/add?date=${date}&meal=${meal}`}><Icon name="magnifier" /> {t('add.tab.search')}</Link>
              <div className="grid grid-cols-2 gap-2">
                {state.errors.length > 0 && <button className="btn" onClick={() => lookup(state.code)}>{t('common.retry')}</button>}
                <button className="btn" onClick={again}>{t('scan.again')}</button>
              </div>
            </div>
          </div>
        )}
      </div>

      <FoodSheet
        open={sheetOpen && state.kind === 'found'}
        onClose={() => setSheetOpen(false)}
        food={state.kind === 'found' ? state.food : null}
        date={date}
        meal={meal}
        sourceKind="barcode"
        onLogged={again}
      />
    </>
  )
}
