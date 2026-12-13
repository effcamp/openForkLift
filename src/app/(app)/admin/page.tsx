'use client'
import { useApp } from '@/components/AppProvider'
import { NutrientRows } from '@/components/NutrientRows'
import { Empty, ErrorBox, Header, Skeleton, toast, errorText } from '@/components/ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import { CORE_CODES } from '@/lib/nutrients/registry'
import type { Food } from '@/lib/client/types'

export default function AdminPage() {
  const { t, fmt, user } = useApp()
  const r = useApi<{ items: Food[] }>(user.role === 'admin' ? '/api/v1/admin/contributions' : null)
  async function review(id: string, decision: 'approve' | 'reject') {
    try {
      await api(`/api/v1/admin/contributions/${id}`, { body: { decision } })
      invalidate('/api/v1/admin/contributions')
      toast(t('common.saved'))
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  return (
    <>
      <Header title={t('admin.title')} back={{ label: t('common.back'), to: '/settings' }} />
      {user.role !== 'admin' && <Empty icon="lock" title={t('common.notFound')} />}
      {r.error && <ErrorBox error={r.error} onRetry={r.reload} t={t} />}
      {r.loading && <Skeleton h={160} />}
      {r.data && !r.data.items.length && <Empty icon="checkCircle" title={t('admin.empty')} />}
      {r.data?.items.map((f) => (
        <section key={f.id} className="card">
          <div className="font-semibold">{f.name}</div>
          <div className="small muted mb-2">{[f.brand, f.barcode, t('admin.by', { date: fmt.date(f.createdAt.slice(0, 10)) })].filter(Boolean).join(' · ')}</div>
          <NutrientRows nutrients={f.nutrients} codes={CORE_CODES} />
          {f.qualityFlags.includes('energy_inconsistent') && <p className="small miss mt-2">{t('food.energyInconsistent')}</p>}
          <div className="grid grid-cols-2 gap-2 mt-3">
            <button className="btn tinted" onClick={() => review(f.id, 'approve')}>{t('admin.approve')}</button>
            <button className="btn danger" onClick={() => review(f.id, 'reject')}>{t('admin.reject')}</button>
          </div>
        </section>
      ))}
    </>
  )
}
