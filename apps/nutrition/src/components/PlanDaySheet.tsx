'use client'
// "Plan it for me": a day made of meals you already eat, sized onto what is left of your target.
// Preview first, shuffle for another good day, then one tap puts it in the diary.
import { useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { Sheet, Skeleton, errorText, toast } from './ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'

interface Plan {
  left: { energy: number; protein: number }
  reason: 'no_meals' | 'full' | null
  plan: {
    meals: { slot: string; fromDate: string; times: number; items: { name: string; amount: number; unit: string; nutrients: { energy?: number; protein?: number } }[] }[]
    totals: { energy: number; protein: number; carbohydrate: number; fat: number }
    scale: number
    variants: number
  } | null
}

export function PlanDaySheet({ open, onClose, date }: { open: boolean; onClose: () => void; date: string }) {
  const { t, fmt, user } = useApp()
  const [variant, setVariant] = useState(0)
  const [busy, setBusy] = useState(false)
  const r = useApi<Plan>(open ? `/api/v1/diary/autoplan?date=${date}&variant=${variant}&today=${localISO()}` : null)
  const slotName = (id: string) => user.settings.mealSlots.find((s) => s.id === id)?.name ?? id
  const p = r.data?.plan

  async function log() {
    setBusy(true)
    try {
      const r = await api<{ entries: { id: string }[] }>('/api/v1/diary/autoplan', { body: { date, variant, today: localISO() } })
      invalidate('/api/v1/diary', '/api/v1/analytics/')
      toast(t('autoplan.done'), false, {
        label: t('common.undo'),
        run: () =>
          void Promise.all(r.entries.map((e) => api(`/api/v1/diary/entries/${e.id}`, { method: 'DELETE' })))
            .then(() => invalidate('/api/v1/diary', '/api/v1/analytics/'))
            .catch((e) => toast(errorText(e, t), true)),
      })
      onClose()
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('autoplan.title')}>
      {!r.data && !r.error && <><Skeleton h={60} /><Skeleton h={160} /></>}
      {r.error && <p className="small muted">{errorText(r.error, t)}</p>}
      {r.data && !p && <p className="small muted">{r.data.reason === 'full' ? t('autoplan.full') : t('autoplan.noMeals')}</p>}
      {p && (
        <>
          <p className="small muted mb-3">
            {t('autoplan.intro', { kcal: `${fmt.energyNum(r.data!.left.energy)} ${fmt.energyUnit}` })}
            {Math.abs(p.scale - 1) >= 0.05 && ` ${t(p.scale > 1 ? 'autoplan.bigger' : 'autoplan.smaller', { pct: Math.round(Math.abs(p.scale - 1) * 100) })}`}
          </p>
          {p.meals.map((m) => (
            <section key={m.slot} className="sect">
              <span className="sect-t">{slotName(m.slot)} <span className="dim">· {t('autoplan.eaten', { n: m.times, date: fmt.date(m.fromDate, { day: 'numeric', month: 'short' }) })}</span></span>
              <div className="sect-b">
                {m.items.map((i, k) => (
                  <div key={k} className="lrow">
                    <span className="lrow-m">
                      <span className="lrow-t">{i.name}</span>
                      <span className="lrow-s num">{i.unit === 'g' || i.unit === 'ml' ? fmt.grams(i.amount, i.unit) : `${fmt.num(i.amount, 1)} × ${t('common.serving')}`}</span>
                    </span>
                    <span className="lrow-v num">{fmt.energyNum(i.nutrients.energy ?? 0)} <small className="dim">{fmt.energyUnit}</small></span>
                  </div>
                ))}
              </div>
            </section>
          ))}
          <div className="sect-b mb-3">
            <div className="lrow">
              <span className="lrow-m"><span className="lrow-t">{t('autoplan.total')}</span><span className="lrow-s num">{t('autoplan.macros', { p: fmt.num(p.totals.protein), c: fmt.num(p.totals.carbohydrate), f: fmt.num(p.totals.fat) })}</span></span>
              <span className="lrow-v num">{fmt.energyNum(p.totals.energy)} <small className="dim">{fmt.energyUnit}</small></span>
            </div>
          </div>
          <div className={p.variants > 1 ? 'grid grid-cols-2 gap-2' : ''}>
            {p.variants > 1 && <button className="btn" onClick={() => setVariant((v) => (v + 1) % p.variants)}><Icon name="arrowsCycle" /> {t('autoplan.shuffle')}</button>}
            <button className="btn primary" disabled={busy} onClick={log}>{t('autoplan.log')}</button>
          </div>
        </>
      )}
    </Sheet>
  )
}
