'use client'
// Stats: what stands out in the last eight weeks, in plain sentences.
import { useApp } from './AppProvider'
import Icon from './Icon'
import { useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import type { Pattern } from '@/lib/patterns'

const ICON: Record<Pattern['id'], string> = { weekend: 'calendar', proteinMeal: 'egg', overDay: 'target', topFoods: 'chart', fibre: 'leaf' }
const TINT: Record<Pattern['id'], string> = { weekend: 'var(--orange)', proteinMeal: 'var(--protein)', overDay: 'var(--yellow)', topFoods: 'var(--blue)', fibre: 'var(--green)' }

export function PatternsCard() {
  const { t, fmt, user } = useApp()
  const r = useApi<{ ready: boolean; days: number; patterns: Pattern[] }>(`/api/v1/analytics/patterns?date=${localISO()}`)
  if (!r.data) return null
  // 2026-10-18 was a Sunday: day 0 of the week like Date.getDay()
  const dayName = (w: number) => fmt.date(`2026-10-${String(18 + w).padStart(2, '0')}`, { weekday: 'long' })
  const slot = (id: string) => user.settings.mealSlots.find((s) => s.id === id)?.name ?? id
  const pct = (x: number) => `${Math.round(x * 100)} %`
  const kcal = (v: number) => `${fmt.energyNum(Math.abs(v))} ${fmt.energyUnit}`

  const text = (p: Pattern): [string, string] => {
    switch (p.id) {
      case 'weekend':
        return p.diff > 0
          ? [t('pattern.weekendMore', { v: kcal(p.diff) }), t('pattern.weekendSub', { we: kcal(p.weekend), wd: kcal(p.weekday) })]
          : [t('pattern.weekendLess', { v: kcal(p.diff) }), t('pattern.weekendSub', { we: kcal(p.weekend), wd: kcal(p.weekday) })]
      case 'proteinMeal':
        return [t('pattern.protein', { meal: slot(p.slot), pct: pct(p.share) }), t('pattern.proteinSub')]
      case 'overDay':
        // "lunes es el día…": a weekday that opens the sentence gets a capital
        return [t('pattern.overDay', { day: t('pattern.overDay').startsWith('{day}') ? dayName(p.weekday).replace(/^./, (c) => c.toUpperCase()) : dayName(p.weekday) }), t('pattern.overDaySub', { n: p.times })]
      case 'topFoods':
        return [t('pattern.top', { name: p.items[0].name, pct: pct(p.items[0].share) }), p.items.length > 1 ? t('pattern.topSub', { rest: p.items.slice(1).map((i) => `${i.name} ${pct(i.share)}`).join(', ') }) : t('pattern.topSubOne')]
      case 'fibre':
        return [t('pattern.fibre', { g: p.avg }), t('pattern.fibreSub')]
    }
  }

  return (
    <section className="card" aria-labelledby="pat-h">
      <h2 id="pat-h" className="h-ic"><Icon name="sparkles" />{t('pattern.title')}</h2>
      {!r.data.ready && <p className="small muted">{t('pattern.notYet', { n: r.data.days })}</p>}
      {r.data.ready && !r.data.patterns.length && <p className="small muted">{t('pattern.none')}</p>}
      {r.data.patterns.length > 0 && (
        <div className="sect-b">
          {r.data.patterns.map((p) => {
            const [title, sub] = text(p)
            return (
              <div key={p.id} className="lrow">
                <span className="lrow-i" style={{ '--tint': TINT[p.id] } as React.CSSProperties}><Icon name={ICON[p.id]} /></span>
                <span className="lrow-m"><span className="lrow-t">{title}</span><span className="lrow-s">{sub}</span></span>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
