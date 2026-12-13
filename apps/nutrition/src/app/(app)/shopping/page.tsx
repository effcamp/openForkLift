'use client'
// The shopping list for the planned days ahead: tick things off in the shop, copy it to a note.
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Empty, ErrorBox, Header, Segmented, Skeleton, toast } from '@/components/ui'
import { useApi } from '@/lib/client/api'
import { addDays, localISO, PLAN_DAYS } from '@/lib/client/format'

interface Item {
  name: string
  foodId: string | null
  unit: 'g' | 'ml' | null
  quantity: number | null
  times: number
}

export default function ShoppingPage() {
  const { t, fmt } = useApp()
  const [range, setRange] = useState<'3' | '7'>('7')
  const today = localISO()
  const from = addDays(today, 1)
  const to = addDays(today, Math.min(PLAN_DAYS, Number(range)))
  const r = useApi<{ items: Item[] }>(`/api/v1/diary/shopping?from=${from}&to=${to}`)
  const [done, setDone] = useState<Set<string>>(new Set())
  const amount = (i: Item) => (i.quantity !== null && i.unit ? fmt.grams(i.quantity, i.unit) : `${i.times} ×`)
  async function copy() {
    const text = (r.data?.items ?? []).map((i) => `- ${i.name}: ${amount(i)}`).join('\n')
    try {
      await navigator.clipboard.writeText(text)
      toast(t('plan.copied'))
    } catch {
      toast(text)
    }
  }
  return (
    <>
      <Header title={t('plan.shopping')} back={{ label: t('common.back'), to: '/' }} right={r.data?.items.length ? <button className="btn tinted xs" onClick={() => void copy()}><Icon name="copy" /> {t('common.copy')}</button> : undefined} />
      <div className="seg-range mb-3">
        <Segmented value={range} onChange={setRange} options={[{ value: '3', label: t('plan.next3') }, { value: '7', label: t('plan.next7') }]} />
      </div>
      {r.error && <ErrorBox error={r.error} onRetry={r.reload} t={t} />}
      {!r.data && !r.error && <Skeleton h={200} />}
      {r.data && !r.data.items.length && <Empty icon="calendar" title={t('plan.empty')}>{t('plan.emptyHint')}</Empty>}
      {r.data && r.data.items.length > 0 && (
        <section className="sect-b mb-3">
          {r.data.items.map((i) => {
            const key = `${i.name}|${i.unit}`
            const on = done.has(key)
            return (
              <button key={key} className="lrow tap" aria-pressed={on} onClick={() => setDone((s) => { const n = new Set(s); if (on) n.delete(key); else n.add(key); return n })}>
                <span className={'pick-box' + (on ? ' on' : '')} aria-hidden="true">{on && <Icon name="check" />}</span>
                <span className="lrow-m"><span className={'lrow-t' + (on ? ' line-through muted' : '')}>{i.name}</span></span>
                <span className="lrow-v num">{amount(i)}</span>
              </button>
            )
          })}
        </section>
      )}
      <p className="small muted px-1">{t('plan.hint')}</p>
    </>
  )
}
