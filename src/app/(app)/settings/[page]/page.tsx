'use client'
import { notFound, useParams } from 'next/navigation'
import { useApp } from '@/components/AppProvider'
import { Header } from '@/components/ui'
import { PAGES, SettingsPageBody, type PageId } from '../sections'

export default function SettingsSubPage() {
  const { t } = useApp()
  const { page } = useParams<{ page: string }>()
  if (!(page in PAGES)) notFound()
  const id = page as PageId
  const up = 'parent' in PAGES[id] ? (PAGES[id] as { parent: string }).parent : null
  const parent = up && up in PAGES ? (up as PageId) : null
  return (
    <div key={id}>
      <Header title={t(PAGES[id].title)} back={parent ? { label: t(PAGES[parent].title), to: `/settings/${parent}` } : { label: t('settings.title'), to: '/settings' }} />
      <SettingsPageBody page={id} />
    </div>
  )
}
