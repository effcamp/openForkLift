'use client'
import Link from 'next/link'
import { translator } from '@/i18n'
import { pickLocale } from '@/i18n/locales'

// The 404 page of the on-phone build: no request headers to read, so the phone's language.
export default function NotFound() {
  const t = translator(pickLocale(typeof navigator === 'undefined' ? null : navigator.language))
  return (
    <main className="app">
      <div className="empty" style={{ marginTop: '28vh' }}>
        <h1 className="block text-label font-semibold mb-1" style={{ fontSize: '1.375rem' }}>{t('notFound.title')}</h1>
        <div className="small">{t('notFound.text')}</div>
        <div style={{ marginTop: 16 }}>
          <Link href="/" className="btn primary sm">{t('notFound.cta')}</Link>
        </div>
      </div>
    </main>
  )
}
