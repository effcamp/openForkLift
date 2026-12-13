'use client'
// Intermittent fasting, kept simple: start, see how long, end. A push says when the goal is reached.
import { useEffect, useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { Bar, toast, errorText } from './ui'
import { api } from '@/lib/client/api'
import type { User } from '@/lib/client/types'
import { intlLocale } from '@/i18n/locales'

export function FastingCard() {
  const { t, user, setUser } = useApp()
  const f = user.settings.fasting
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  if (!f?.enabled) return null
  const save = async (next: NonNullable<User['settings']['fasting']>) => {
    try {
      const r = await api<{ user: User }>('/api/v1/me', { method: 'PATCH', body: { settings: { fasting: next } } })
      setUser(r.user)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  const hours = f.startedAt ? (now - Date.parse(f.startedAt)) / 3_600_000 : 0
  const hm = (h: number) => `${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`
  const last = f.past[0]
  return (
    <section className="card" aria-labelledby="fast-h">
      <div className="row-between">
        <h2 id="fast-h" className="h-ic !m-0"><Icon name="moon" />{t('fast.title')}</h2>
        {f.startedAt ? (
          <button className="btn tinted xs" onClick={() => void save({ ...f, startedAt: null, past: [{ start: f.startedAt!, end: new Date().toISOString() }, ...f.past].slice(0, 14) })}>{t('fast.end')}</button>
        ) : (
          <button className="btn tinted xs" onClick={() => void save({ ...f, startedAt: new Date().toISOString() })}>{t('fast.start')}</button>
        )}
      </div>
      {f.startedAt ? (
        <>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="ov-big num">{hm(hours)}</span>
            <span className="muted">{t('fast.of', { h: f.goalHours })}</span>
          </div>
          <div className="mt-2"><Bar value={Math.min(hours, f.goalHours)} max={f.goalHours} color="var(--indigo)" label={t('fast.title')} /></div>
          <p className="small muted mt-1">{hours >= f.goalHours ? t('fast.done') : t('fast.until', { time: new Date(Date.parse(f.startedAt) + f.goalHours * 3_600_000).toLocaleTimeString(intlLocale(user.locale), { hour: '2-digit', minute: '2-digit' }) })}</p>
        </>
      ) : (
        <p className="small muted mt-1">{last ? t('fast.last', { h: hm((Date.parse(last.end) - Date.parse(last.start)) / 3_600_000) }) : t('fast.idle')}</p>
      )}
    </section>
  )
}
