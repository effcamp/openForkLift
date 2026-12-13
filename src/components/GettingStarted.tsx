'use client'
// A short checklist for a new account: each step ticks itself off from real data. Gone for good once
// everything is done or the person closes it.
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { toast, errorText } from './ui'
import { api, useApi } from '@/lib/client/api'
import type { User } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'

interface Progress {
  logged: boolean
  loggedDays: number
  weighedIn: boolean
  passkey: boolean
  reminder: boolean
  imported: boolean
  opengym?: 'linked' | 'available' | null
}

export function GettingStarted() {
  const { t, user, setUser } = useApp()
  const hidden = !!user.settings.gettingStartedDone
  const r = useApi<Progress>(hidden ? null : '/api/v1/me/progress')
  if (hidden || !r.data) return null
  const p = r.data
  const steps: { key: string; done: boolean; href: string; icon: string }[] = [
    { key: 'meal', done: p.logged, href: '/add', icon: 'magnifier' },
    // the sister app first among the setup steps: it fills weigh-ins, training days and the plan
    ...(p.opengym ? [{ key: 'opengym', done: p.opengym === 'linked', href: '/settings/data', icon: 'dumbbell' }] : []),
    { key: 'weight', done: p.weighedIn, href: '/stats', icon: 'scale' },
    { key: 'passkey', done: p.passkey, href: '/settings/account', icon: 'key' },
    { key: 'reminder', done: p.reminder, href: '/settings/notifications', icon: 'bell' },
    { key: 'import', done: p.imported || p.loggedDays >= 7, href: '/settings/import', icon: 'download' },
  ]
  const left = steps.filter((s) => !s.done).length
  async function close() {
    try {
      const res = await api<{ user: User }>('/api/v1/me', { method: 'PATCH', body: { settings: { gettingStartedDone: true } } })
      setUser(res.user)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  if (!left) return <MarkDone onDone={close} />
  return (
    <section className="card" aria-labelledby="gs-h">
      <div className="row-between">
        <h2 id="gs-h" className="h-ic !m-0"><Icon name="sparkles" />{t('start.title')}</h2>
        <button className="iconbtn" onClick={() => void close()} aria-label={t('common.close')}><Icon name="xmark" /></button>
      </div>
      <p className="small muted mt-1">{t('start.sub', { n: steps.length - left, of: steps.length })}</p>
      <div className="sect-b !bg-surface-2 mt-2">
        {steps.map((s) => (
          <Link key={s.key} href={s.href} className={'lrow tap' + (s.done ? ' opacity-60' : '')}>
            <span className={'pick-box' + (s.done ? ' on' : '')} aria-hidden="true">{s.done && <Icon name="check" />}</span>
            <span className="lrow-m"><span className={'lrow-t' + (s.done ? ' line-through' : '')}>{t(`start.${s.key}` as MessageKey)}</span><span className="lrow-s">{t(`start.${s.key}.sub` as MessageKey)}</span></span>
            {!s.done && <span className="lrow-c"><Icon name="chevronRight" /></span>}
          </Link>
        ))}
      </div>
    </section>
  )
}

/** All steps done: remember it, so the card stays away and "What's new" can take its place. */
function MarkDone({ onDone }: { onDone: () => Promise<void> }) {
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    void onDone()
  }, [onDone])
  return null
}
