'use client'
import Link from 'next/link'
import { useApi } from '@/lib/client/api'
import { PublicShell, useBrowserT } from '../PublicShell'

interface Src {
  id: string
  name: string
  live: boolean
  license: { id: string; name: string; url: string; attribution: string; imageLicense?: string }
}

export default function AboutPage() {
  const t = useBrowserT()
  const r = useApi<{ sources: Src[]; ai: { provider: string; thirdParty: boolean } }>('/api/v1/sources')
  return (
    <PublicShell title={t('about.title')}>
      <p className="mb-4 text-[0.9375rem]">{t('about.text')}</p>
      <div className="sec-t"><span>{t('about.sources')}</span></div>
      <section className="sect-b mb-4">
        {r.data?.sources.map((s) => (
          <div key={s.id} className="lrow">
            <span className="lrow-m">
              <span className="lrow-t">{s.name}{s.live && <span className="tag acc ms-2">{t('about.live')}</span>}</span>
              <span className="lrow-s">{s.license.attribution}</span>
              <span className="lrow-s">
                {t('common.licence')}: {s.license.url ? <a href={s.license.url} target="_blank" rel="noreferrer noopener">{s.license.name}</a> : s.license.name}
                {s.license.imageLicense ? ` · images ${s.license.imageLicense}` : ''}
              </span>
            </span>
          </div>
        ))}
      </section>
      <p className="small muted mb-2">
        Source code: <a href="https://github.com/DuarteSantos8/openNutrition" target="_blank" rel="noreferrer noopener">github.com/DuarteSantos8/openNutrition</a> · AGPL-3.0-or-later
      </p>
      <Link href="/privacy" className="text-acc-ink hit">{t('about.privacy')}</Link>
    </PublicShell>
  )
}
