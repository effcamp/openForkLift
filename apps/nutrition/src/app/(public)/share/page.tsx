'use client'
// A coach's view, opened from a share link. The token travels in the #fragment, so it never shows
// up in server logs or referrers; the page sends it as a bearer token to a read-only endpoint.
import { useEffect, useState, useSyncExternalStore } from 'react'
import Icon from '@/components/Icon'
import { LineChart } from '@/components/LineChart'
import { PublicShell, useBrowserT } from '../PublicShell'
import { browserLocale, intlLocale } from '@/i18n/locales'
import { MEASURE_KINDS } from '@/lib/measurements'

interface CoachView {
  name: string
  days: { date: string; logged: boolean; note?: string | null; energy: number | null; protein: number | null; carbohydrate: number | null; fat: number | null; targets: { energy: number | null; protein: number | null } | null; foods: { meal: string; name: string; energy: number | null; protein: number | null }[]; training?: { name: string; minutes: number | null; sets: number; volumeKg: number | null }[] }[]
  lifts?: { key: string | null; name: string | null; before: number; now: number; pct: number }[]
  weights: { date: string; kg: number }[]
  measurements?: { date: string; kind: string; value: number }[]
  checkIns: { date: string; tdee: number; status: string; energy: number | null }[]
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export default function SharePage() {
  const t = useBrowserT()
  const token = useSyncExternalStore(() => () => {}, () => window.location.hash.slice(1), () => '')
  const [data, setData] = useState<CoachView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  // one load per link; `t` is stable per language (useBrowserT memoises it)
  useEffect(() => {
    if (!token) return
    const to = iso(new Date())
    const from = iso(new Date(Date.now() - 27 * 86400_000))
    fetch(`/api/v1/share?from=${from}&to=${to}`, { headers: { authorization: `Bearer ${token}` } })
      .then(async (r) => (r.ok ? setData(await r.json()) : setError(r.status === 401 || r.status === 403 ? t('share.revoked') : t('share.failed'))))
      .catch(() => setError(t('share.failed')))
  }, [token, t])
  const lang = intlLocale(browserLocale())
  const n = (v: number | null) => (v === null ? '–' : Math.round(v).toLocaleString(lang))
  const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  const logged = data?.days.filter((d) => d.logged) ?? []
  const avg = (k: 'energy' | 'protein') => (logged.length ? logged.reduce((a, d) => a + (d[k] ?? 0), 0) / logged.length : null)

  return (
    <PublicShell title={data ? t('share.title', { name: data.name }) : t('share.titlePlain')}>
      {!token && <p className="muted">{t('share.noToken')}</p>}
      {error && <div className="banner bad"><Icon name="warning" /><span>{error}</span></div>}
      {data && (
        <>
          <div className="tiles mb-4">
            <div className="tile"><div className="l">{t('share.logged')}</div><div className="v">{logged.length}<small> / {data.days.length}</small></div></div>
            <div className="tile"><div className="l">{t('share.avgKcal')}</div><div className="v">{n(avg('energy'))}</div></div>
            <div className="tile"><div className="l">{t('share.avgProtein')}</div><div className="v">{n(avg('protein'))}<small> g</small></div></div>
          </div>
          {data.weights.length > 1 && (
            <section className="card">
              <h2 className="h-ic"><Icon name="scale" />{t('insights.weight')}</h2>
              <LineChart points={data.weights.map((w) => ({ t: Date.parse(w.date + 'T12:00:00Z'), y: w.kg, d: w.date }))} h={140} unit="kg" formatValue={(v) => v.toFixed(1)} formatDate={day} monthName={(m) => new Date(Date.UTC(2026, m, 15)).toLocaleDateString(lang, { month: 'short', timeZone: 'UTC' })} empty="" label={t('insights.weight')} />
            </section>
          )}
          {!!data.measurements?.length && (
            <section className="sect">
              <span className="sect-t">{t('measure.title')}</span>
              <div className="sect-b">
                {MEASURE_KINDS.filter((k) => data.measurements!.some((m) => m.kind === k)).map((k) => {
                  const rows = data.measurements!.filter((m) => m.kind === k)
                  const unit = k === 'bodyFat' ? '%' : 'cm'
                  return (
                    <div key={k} className="lrow">
                      <span className="lrow-m"><span className="lrow-t">{t(`measure.${k}` as 'measure.waist')}</span><span className="lrow-s">{day(rows[0].date)}{rows.length > 1 ? ` → ${day(rows[rows.length - 1].date)}` : ''}</span></span>
                      <span className="lrow-v num">{rows.length > 1 ? `${rows[0].value} → ` : ''}{rows[rows.length - 1].value} {unit}</span>
                    </div>
                  )
                })}
              </div>
            </section>
          )}
          {data.lifts && data.lifts.length > 0 && (
            <section className="sect">
              <span className="sect-t">{t('str.title')}</span>
              <div className="sect-b">
                {data.lifts.map((l, i) => (
                  <div key={i} className="lrow"><span className="lrow-m"><span className="lrow-t">{l.key ? t(`lift.${l.key}` as 'lift.bench') : l.name}</span><span className="lrow-s">{t('str.row', { before: `${n(l.before)} kg`, now: `${n(l.now)} kg` })}</span></span><span className={'lrow-v num ' + (l.pct <= -1 ? 'str-down' : l.pct >= 1 ? 'str-up' : '')}>{l.pct > 0 ? '+' : l.pct < 0 ? '−' : '±'}{Math.abs(l.pct).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %</span></div>
                ))}
              </div>
              <span className="sect-f">{t('str.how')}</span>
            </section>
          )}
          {data.checkIns.length > 0 && (
            <section className="sect">
              <span className="sect-t">{t('checkin.history')}</span>
              <div className="sect-b">
                {data.checkIns.map((c) => (
                  <div key={c.date} className="lrow"><span className="lrow-m"><span className="lrow-t">{day(c.date)}</span><span className="lrow-s">{t('checkin.burnShort', { kcal: `${n(c.tdee)} kcal` })} · {t(`checkin.status.${c.status}` as 'checkin.status.accepted')}</span></span><span className="lrow-v num">{c.energy ? `${n(c.energy)} kcal` : '–'}</span></div>
                ))}
              </div>
            </section>
          )}
          <section className="sect">
            <span className="sect-t">{t('share.days')}</span>
            <div className="sect-b">
              {[...data.days].reverse().map((d) => (
                <div key={d.date}>
                  <button className="lrow tap w-full" disabled={!d.foods.length} aria-expanded={open === d.date} onClick={() => setOpen(open === d.date ? null : d.date)}>
                    <span className="lrow-m"><span className="lrow-t">{day(d.date)}</span><span className="lrow-s">{d.logged ? `${n(d.protein)} g ${t('nutrient.protein')}${d.targets?.protein ? ` / ${n(d.targets.protein)}` : ''}` : t('share.notLogged')}</span>{d.training?.map((w, i) => <span key={i} className="lrow-s"><Icon name="dumbbell" /> {w.name}{w.minutes ? ` · ${w.minutes} min` : ''} · {t('share.sets', { n: w.sets })}</span>)}{d.note && <span className="lrow-s italic">“{d.note}”</span>}</span>
                    <span className="lrow-v num">{d.logged ? `${n(d.energy)}${d.targets?.energy ? ` / ${n(d.targets.energy)}` : ''}` : ''}</span>
                  </button>
                  {d.foods.length > 0 && (
                    // closed days still print: a printed report has no taps
                    <div className={'px-4 pb-3 small' + (open === d.date ? '' : ' print-only')}>
                      {d.foods.map((f, i) => <div key={i} className="flex justify-between gap-3 py-0.5"><span className="truncate"><span className="dim">{f.meal} · </span>{f.name}</span><span className="num muted whitespace-nowrap">{n(f.energy)} kcal{f.protein !== null ? ` · ${n(f.protein)} g` : ''}</span></div>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
          <p className="small dim">{t('share.readOnly')}</p>
          <button className="btn tinted sm mt-3 no-print" onClick={() => window.print()}><Icon name="download" /> {t('share.print')}</button>
        </>
      )}
    </PublicShell>
  )
}
